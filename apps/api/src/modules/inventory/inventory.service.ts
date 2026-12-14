import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  createItemSchema,
  createMovementSchema,
  isLowStock,
  ItemDto,
  ItemKind,
  ItemPageDto,
  ItemQuery,
  MovementDto,
  MovementReason,
  updateItemSchema,
} from '@life-os/contracts';
import { Prisma, type Item } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { decodeCursor, encodeCursor, fromDbDate, money, toDbDateOrNull } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { FilesService } from '../files/files.service';
import { SpaceService } from '../space/space.service';

/** 재고 변동 입력. 다른 모듈(냉장고·장보기)도 자신의 트랜잭션에서 이 형태로 호출한다 */
export interface MovementInput {
  workspaceId: string;
  itemId: string;
  delta: number;
  reason: MovementReason;
  actorId: string | null;
  note?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
}

/** 새 식재료 물건 (냉장고 모듈 전용) */
export interface FoodItemInput {
  workspaceId: string;
  actorId: string;
  name: string;
  unit?: string;
  category?: string | null;
}

function isRecordNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

/**
 * 물건·재고. items, inventory_movements 테이블 소유.
 * 불변식: items.quantity = Σ inventory_movements.delta, quantity >= 0.
 * 수량은 applyMovement()로만 바꾸며, 감소는 `quantity >= n` 조건부 원자적 갱신으로 음수 재고를 막는다.
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly workspaces: WorkspacesService,
    private readonly spaces: SpaceService,
    private readonly files: FilesService,
    private readonly events: EventsService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      items: await db.item.findMany({ where: { workspaceId } }),
      inventory_movements: await db.inventoryMovement.findMany({ where: { workspaceId } }),
    };
  }

  private async toDtos(workspaceId: string, items: Item[]): Promise<ItemDto[]> {
    const spaceIds = [...new Set(items.map((i) => i.spaceId).filter((id): id is string => Boolean(id)))];
    const names = await this.spaces.namesByIds(workspaceId, spaceIds);
    return items.map((i) => ({
      id: i.id,
      name: i.name,
      kind: i.kind,
      category: i.category,
      spaceId: i.spaceId,
      spaceName: i.spaceId ? (names.get(i.spaceId) ?? null) : null,
      quantity: i.quantity,
      unit: i.unit,
      minQuantity: i.minQuantity,
      lowStock: isLowStock(i.quantity, i.minQuantity),
      purchasedOn: fromDbDate(i.purchasedOn),
      purchasePrice: money(i.purchasePrice),
      currency: i.currency,
      warrantyUntil: fromDbDate(i.warrantyUntil),
      memo: i.memo,
      imageFileId: i.imageFileId,
      version: i.version,
      createdAt: i.createdAt.toISOString(),
      updatedAt: i.updatedAt.toISOString(),
    }));
  }

  /* ───────── 조회 ───────── */

  async list(workspaceId: string, query: ItemQuery): Promise<ItemPageDto> {
    const where: Prisma.ItemWhereInput = { workspaceId };
    if (query.q) where.name = { contains: query.q, mode: 'insensitive' };
    if (query.kind) where.kind = query.kind;
    if (query.spaceId) where.spaceId = query.spaceId;
    // 열끼리 비교: quantity <= min_quantity (Prisma field reference)
    if (query.lowStock) where.quantity = { lte: this.prisma.item.fields.minQuantity };
    const cursor = decodeCursor(query.cursor);
    if (cursor) where.AND = [{ OR: [{ name: { gt: cursor.key } }, { name: cursor.key, id: { gt: cursor.id } }] }];

    const rows = await this.prisma.item.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: query.limit + 1 });
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: await this.toDtos(workspaceId, page),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last.name, last.id) : null,
    };
  }

  async get(workspaceId: string, id: string): Promise<ItemDto> {
    const item = await this.prisma.item.findFirst({ where: { id, workspaceId } });
    if (!item) throw Errors.notFound('물건');
    const [dto] = await this.toDtos(workspaceId, [item]);
    return dto!;
  }

  async listMovements(workspaceId: string, itemId: string, limit = 30): Promise<MovementDto[]> {
    const item = await this.prisma.item.findFirst({ where: { id: itemId, workspaceId }, select: { id: true } });
    if (!item) throw Errors.notFound('물건');
    const rows = await this.prisma.inventoryMovement.findMany({
      where: { itemId, workspaceId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((id): id is string => Boolean(id)))];
    const actors = actorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, displayName: true } })
      : [];
    const names = new Map(actors.map((a) => [a.id, a.displayName]));
    return rows.map((r) => ({
      id: r.id,
      delta: r.delta,
      quantityAfter: r.quantityAfter,
      reason: r.reason,
      note: r.note,
      sourceType: r.sourceType,
      actorName: r.actorId ? (names.get(r.actorId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** 다른 모듈이 물건 종류·이름을 확인할 때 (같은 Workspace 검증 포함) */
  async findForModule(tx: Tx | PrismaService, workspaceId: string, itemId: string): Promise<{ id: string; kind: ItemKind; name: string; unit: string }> {
    const item = await tx.item.findFirst({ where: { id: itemId, workspaceId }, select: { id: true, kind: true, name: true, unit: true } });
    if (!item) throw Errors.notFound('물건');
    return item;
  }

  /** 다른 모듈이 여러 물건의 표시 정보를 한 번에 읽을 때 */
  async summariesByIds(workspaceId: string, ids: string[]): Promise<Map<string, { name: string; unit: string; category: string | null; kind: ItemKind }>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.item.findMany({
      where: { workspaceId, id: { in: ids } },
      select: { id: true, name: true, unit: true, category: true, kind: true },
    });
    return new Map(rows.map((r) => [r.id, { name: r.name, unit: r.unit, category: r.category, kind: r.kind }]));
  }

  /* ───────── 수량 변경 (유일한 경로) ───────── */

  /**
   * 재고 변동을 원자적으로 적용하고 이력을 남긴다. 반드시 호출자의 트랜잭션(tx) 안에서 실행된다.
   * 감소: UPDATE ... WHERE quantity >= n — 동시에 여러 요청이 와도 음수가 되지 않는다.
   * @returns 변동 후 수량
   */
  async applyMovement(tx: Tx, input: MovementInput): Promise<number> {
    if (input.delta === 0) throw new AppError('VALIDATION_FAILED', 400, '변동량은 0이 될 수 없습니다');
    let quantityAfter: number;
    let item: { name: string; minQuantity: number | null };
    try {
      const updated =
        input.delta < 0
          ? await tx.item.update({
              where: { id: input.itemId, workspaceId: input.workspaceId, quantity: { gte: -input.delta } },
              data: { quantity: { decrement: -input.delta } },
              select: { quantity: true, name: true, minQuantity: true },
            })
          : await tx.item.update({
              where: { id: input.itemId, workspaceId: input.workspaceId },
              data: { quantity: { increment: input.delta } },
              select: { quantity: true, name: true, minQuantity: true },
            });
      quantityAfter = updated.quantity;
      item = updated;
    } catch (error) {
      if (!isRecordNotFound(error)) throw error;
      const current = await tx.item.findFirst({ where: { id: input.itemId, workspaceId: input.workspaceId }, select: { quantity: true, unit: true } });
      if (!current) throw Errors.notFound('물건');
      throw new AppError('INVENTORY_INSUFFICIENT', 409, `재고가 부족합니다 (현재 ${current.quantity}${current.unit})`, {
        available: current.quantity,
        requested: -input.delta,
      });
    }
    await tx.inventoryMovement.create({
      data: {
        workspaceId: input.workspaceId,
        itemId: input.itemId,
        delta: input.delta,
        quantityAfter,
        reason: input.reason,
        note: input.note ?? null,
        sourceType: input.sourceType ?? null,
        sourceId: input.sourceId ?? null,
        actorId: input.actorId,
      },
    });
    const min = item.minQuantity;
    const before = quantityAfter - input.delta;
    await this.events.publish(
      tx,
      input.workspaceId,
      'inventory.changed',
      { type: 'item', id: input.itemId },
      {
        itemId: input.itemId,
        itemName: item.name,
        delta: input.delta,
        quantityAfter,
        minQuantity: min,
        reason: input.reason,
        belowMin: min !== null && quantityAfter <= min,
        crossedBelowMin: min !== null && quantityAfter <= min && before > min,
      },
      { actor: input.actorId ? { type: 'user', id: input.actorId } : { type: 'system', id: null } },
    );
    return quantityAfter;
  }

  /* ───────── 물건 CRUD ───────── */

  private async validateRefs(tx: Tx, workspaceId: string, spaceId?: string | null, imageFileId?: string | null): Promise<void> {
    if (spaceId) await this.spaces.assertInWorkspace(tx, workspaceId, spaceId);
    if (imageFileId) await this.files.assertImage(tx, workspaceId, imageFileId);
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createItemSchema>): Promise<ItemDto> {
    const { currency } = await this.workspaces.getSettings(member.workspaceId);
    const item = await this.prisma.$transaction(async (tx) => {
      await this.validateRefs(tx, member.workspaceId, input.spaceId, input.imageFileId);
      const created = await tx.item.create({
        data: {
          workspaceId: member.workspaceId,
          name: input.name,
          kind: input.kind,
          category: input.category ?? null,
          spaceId: input.spaceId ?? null,
          unit: input.unit ?? '개',
          minQuantity: input.minQuantity ?? null,
          purchasedOn: toDbDateOrNull(input.purchasedOn) ?? null,
          purchasePrice: input.purchasePrice ? BigInt(input.purchasePrice) : null,
          currency: input.purchasePrice ? currency : null,
          warrantyUntil: toDbDateOrNull(input.warrantyUntil) ?? null,
          memo: input.memo ?? null,
          imageFileId: input.imageFileId ?? null,
          createdById: member.userId,
        },
      });
      if (input.quantity > 0) {
        await this.applyMovement(tx, {
          workspaceId: member.workspaceId,
          itemId: created.id,
          delta: input.quantity,
          reason: 'STOCK_IN',
          actorId: member.userId,
          note: '처음 등록',
        });
      }
      await this.audit.record(tx, {
        action: AuditActions.ITEM_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'item',
        entityId: created.id,
        metadata: { name: created.name },
      });
      return tx.item.findUniqueOrThrow({ where: { id: created.id } });
    });
    const [dto] = await this.toDtos(member.workspaceId, [item]);
    return dto!;
  }

  /** 냉장고 모듈이 새 식재료 물건을 만들 때 (수량 0으로 시작, 배치 입고로 증가) */
  async createFoodItem(tx: Tx, input: FoodItemInput): Promise<string> {
    const created = await tx.item.create({
      data: {
        workspaceId: input.workspaceId,
        name: input.name,
        kind: 'FOOD',
        unit: input.unit ?? '개',
        category: input.category ?? null,
        createdById: input.actorId,
      },
    });
    await this.audit.record(tx, {
      action: AuditActions.ITEM_CREATED,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      entityType: 'item',
      entityId: created.id,
      metadata: { name: created.name },
    });
    return created.id;
  }

  /** 속성 수정 (낙관적 잠금). 수량은 여기서 바꾸지 않는다 → movement API 사용 */
  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateItemSchema>): Promise<ItemDto> {
    const { currency } = await this.workspaces.getSettings(member.workspaceId);
    const { item, removedKeys } = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.item.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('물건');
      await this.validateRefs(tx, member.workspaceId, input.spaceId, input.imageFileId);

      const { count } = await tx.item.updateMany({
        where: { id, workspaceId: member.workspaceId, version: input.version },
        data: {
          name: input.name,
          category: input.category,
          spaceId: input.spaceId,
          unit: input.unit,
          minQuantity: input.minQuantity,
          purchasedOn: toDbDateOrNull(input.purchasedOn),
          purchasePrice: input.purchasePrice === undefined ? undefined : input.purchasePrice === null ? null : BigInt(input.purchasePrice),
          currency: input.purchasePrice === undefined ? undefined : input.purchasePrice === null ? null : currency,
          warrantyUntil: toDbDateOrNull(input.warrantyUntil),
          memo: input.memo,
          imageFileId: input.imageFileId,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new AppError('VERSION_CONFLICT', 409, '다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도하세요');

      // 사진을 바꾸거나 지웠으면 이전 파일 정리
      const replacedImage = input.imageFileId !== undefined && existing.imageFileId && existing.imageFileId !== input.imageFileId;
      const removedKeys = replacedImage ? await this.files.deleteRecords(tx, member.workspaceId, [existing.imageFileId!]) : [];

      await this.audit.record(tx, {
        action: AuditActions.ITEM_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'item',
        entityId: id,
        metadata: { name: input.name ?? existing.name },
      });
      return { item: await tx.item.findUniqueOrThrow({ where: { id } }), removedKeys };
    });
    await this.files.removeObjects(removedKeys);
    const [dto] = await this.toDtos(member.workspaceId, [item]);
    return dto!;
  }

  /** 삭제: 이력·식재료 배치는 함께 삭제되고, 장보기 항목의 연결은 해제된다 */
  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    const removedKeys = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.item.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('물건');
      await tx.item.delete({ where: { id } });
      const keys = existing.imageFileId ? await this.files.deleteRecords(tx, member.workspaceId, [existing.imageFileId]) : [];
      await this.audit.record(tx, {
        action: AuditActions.ITEM_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'item',
        entityId: id,
        metadata: { name: existing.name },
      });
      await this.events.publish(tx, member.workspaceId, 'item.deleted', { type: 'item', id }, { itemId: id }, { actor: { type: 'user', id: member.userId } });
      return keys;
    });
    await this.files.removeObjects(removedKeys);
  }

  /** 사용자가 직접 기록하는 재고 변동. 식재료는 배치 단위로 관리하므로 냉장고 화면에서만 바꾼다 */
  async addMovement(member: WorkspaceMemberContext, itemId: string, input: z.output<typeof createMovementSchema>): Promise<ItemDto> {
    const item = await this.prisma.$transaction(async (tx) => {
      const existing = await this.findForModule(tx, member.workspaceId, itemId);
      if (existing.kind === 'FOOD') {
        throw new AppError('ITEM_MANAGED_BY_FOOD', 409, '식재료 수량은 냉장고에서 배치 단위로 사용·폐기하세요');
      }
      const quantityAfter = await this.applyMovement(tx, {
        workspaceId: member.workspaceId,
        itemId,
        delta: input.delta,
        reason: input.reason,
        actorId: member.userId,
        note: input.note ?? null,
      });
      await this.audit.record(tx, {
        action: AuditActions.INVENTORY_CHANGED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'item',
        entityId: itemId,
        metadata: { name: existing.name, delta: input.delta, quantityAfter, reason: input.reason },
      });
      return tx.item.findUniqueOrThrow({ where: { id: itemId } });
    });
    const [dto] = await this.toDtos(member.workspaceId, [item]);
    return dto!;
  }


  /* ───────── Life Graph·통합 검색용 공개 메서드 ───────── */

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, { id: string; title: string; subtitle: string | null }>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.item.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, name: true, quantity: true, unit: true } });
    return new Map(rows.map((r) => [r.id, { id: r.id, title: r.name, subtitle: `${r.quantity}${r.unit}` }]));
  }

  async search(workspaceId: string, q: string, limit: number): Promise<{ id: string; title: string; subtitle: string | null }[]> {
    const rows = await this.prisma.item.findMany({
      where: { workspaceId, OR: [{ name: { contains: q, mode: 'insensitive' } }, { category: { contains: q, mode: 'insensitive' } }, { memo: { contains: q, mode: 'insensitive' } }] },
      orderBy: { updatedAt: 'desc' },
      take: limit,
      select: { id: true, name: true, quantity: true, unit: true, space: { select: { name: true } } },
    });
    return rows.map((r) => ({ id: r.id, title: r.name, subtitle: [`${r.quantity}${r.unit}`, r.space?.name].filter(Boolean).join(' · ') }));
  }
}
