import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  createShoppingItemSchema,
  purchaseShoppingItemSchema,
  PurchaseResultDto,
  ShoppingItemDto,
  todayIn,
  updateShoppingItemSchema,
} from '@life-os/contracts';
import type { ShoppingItem } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { money } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { FinanceService } from '../finance/finance.service';
import { FoodService } from '../food/food.service';
import { InventoryService } from '../inventory/inventory.service';

const SOURCE = 'shopping_item';

/**
 * 장보기. shopping_items 테이블 소유. Workspace당 하나의 공동 목록.
 * 구매 완료: OPEN → PURCHASED 조건부 갱신이 한 번만 성공하므로 중복 요청(더블 클릭·재시도·동시 구매)에도
 * 재고 입고·지출 기록이 한 번만 일어난다. 연동은 같은 DB 트랜잭션 안에서 각 모듈 서비스를 호출한다
 * (Phase 3에서 Outbox 이벤트 + 멱등 Consumer로 전환 — docs/EVENT_SPEC.md §4).
 */
@Injectable()
export class ShoppingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly modules: ModuleRegistryService,
    private readonly workspaces: WorkspacesService,
    private readonly inventory: InventoryService,
    private readonly food: FoodService,
    private readonly finance: FinanceService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      shopping_items: await db.shoppingItem.findMany({ where: { workspaceId } }),
    };
  }

  private async toDtos(workspaceId: string, rows: ShoppingItem[]): Promise<ShoppingItemDto[]> {
    const itemIds = [...new Set(rows.map((r) => r.itemId).filter((id): id is string => Boolean(id)))];
    const buyerIds = [...new Set(rows.map((r) => r.purchasedById).filter((id): id is string => Boolean(id)))];
    const [items, buyers] = await Promise.all([
      this.inventory.summariesByIds(workspaceId, itemIds),
      buyerIds.length ? this.prisma.user.findMany({ where: { id: { in: buyerIds } }, select: { id: true, displayName: true } }) : [],
    ]);
    const buyerName = new Map(buyers.map((b) => [b.id, b.displayName]));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      quantity: r.quantity,
      unit: r.unit,
      itemId: r.itemId,
      itemKind: r.itemId ? (items.get(r.itemId)?.kind ?? null) : null,
      note: r.note,
      status: r.status,
      purchasedAt: r.purchasedAt?.toISOString() ?? null,
      purchasedByName: r.purchasedById ? (buyerName.get(r.purchasedById) ?? null) : null,
      purchaseAmount: money(r.purchaseAmount),
      currency: r.currency,
      transactionId: r.transactionId,
      foodBatchId: r.foodBatchId,
      stockedQuantity: r.stockedQuantity,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private async one(workspaceId: string, id: string): Promise<ShoppingItemDto> {
    const row = await this.prisma.shoppingItem.findFirst({ where: { id, workspaceId } });
    if (!row) throw Errors.notFound('장보기 항목');
    const [dto] = await this.toDtos(workspaceId, [row]);
    return dto!;
  }

  /** 살 것(오래된 순) + 최근 구매 30개 */
  async list(workspaceId: string): Promise<ShoppingItemDto[]> {
    const [open, purchased] = await Promise.all([
      this.prisma.shoppingItem.findMany({ where: { workspaceId, status: 'OPEN' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.shoppingItem.findMany({ where: { workspaceId, status: 'PURCHASED' }, orderBy: [{ purchasedAt: 'desc' }], take: 30 }),
    ]);
    return this.toDtos(workspaceId, [...open, ...purchased]);
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createShoppingItemSchema>): Promise<ShoppingItemDto> {
    const id = await this.prisma.$transaction(async (tx) => {
      const linked = input.itemId ? await this.inventory.findForModule(tx, member.workspaceId, input.itemId) : null;
      const created = await tx.shoppingItem.create({
        data: {
          workspaceId: member.workspaceId,
          name: input.name ?? linked!.name,
          quantity: input.quantity,
          unit: input.unit ?? linked?.unit ?? '개',
          itemId: linked?.id ?? null,
          note: input.note ?? null,
          createdById: member.userId,
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.SHOPPING_ADDED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'shopping_item',
        entityId: created.id,
        metadata: { name: created.name },
      });
      return created.id;
    });
    return this.one(member.workspaceId, id);
  }

  /**
   * 자동화 액션: 장보기 목록에 추가 (호출자 트랜잭션 안). 같은 물건(또는 같은 이름)이 이미 살 것 목록에 있으면 새로 만들지 않는다
   * → 재고가 여러 번 줄어도 목록에 한 줄만 남는다. 연결할 물건이 지워졌으면 이름만으로 추가한다.
   */
  async addFromAutomation(
    tx: Tx,
    input: { workspaceId: string; name: string; quantity: number; itemId: string | null; ownerId: string | null; ruleName: string },
  ): Promise<{ entityType: 'shopping_item'; entityId: string; skipped?: 'already_on_list' }> {
    const linked = input.itemId
      ? await tx.item.findFirst({ where: { id: input.itemId, workspaceId: input.workspaceId }, select: { id: true, name: true, unit: true } })
      : null;
    const name = linked?.name ?? input.name;
    const existing = await tx.shoppingItem.findFirst({
      where: { workspaceId: input.workspaceId, status: 'OPEN', OR: [...(linked ? [{ itemId: linked.id }] : []), { name }] },
      select: { id: true },
    });
    if (existing) return { entityType: 'shopping_item', entityId: existing.id, skipped: 'already_on_list' };
    const created = await tx.shoppingItem.create({
      data: { workspaceId: input.workspaceId, name, quantity: input.quantity, unit: linked?.unit ?? '개', itemId: linked?.id ?? null, createdById: input.ownerId },
    });
    await this.audit.record(tx, {
      action: AuditActions.SHOPPING_ADDED,
      workspaceId: input.workspaceId,
      actorId: null,
      entityType: 'shopping_item',
      entityId: created.id,
      metadata: { name: created.name, automatic: true, rule: input.ruleName },
    });
    return { entityType: 'shopping_item', entityId: created.id };
  }

  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateShoppingItemSchema>): Promise<ShoppingItemDto> {
    await this.prisma.$transaction(async (tx) => {
      if (input.itemId) await this.inventory.findForModule(tx, member.workspaceId, input.itemId);
      const { count } = await tx.shoppingItem.updateMany({
        where: { id, workspaceId: member.workspaceId, status: 'OPEN' },
        data: { name: input.name, quantity: input.quantity, unit: input.unit, itemId: input.itemId, note: input.note },
      });
      if (count === 0) await this.throwNotOpen(tx, member.workspaceId, id);
    });
    return this.one(member.workspaceId, id);
  }

  /** 구매 전 항목만 삭제할 수 있다 (구매한 항목은 먼저 구매 취소 — 재고·지출 보정 후) */
  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.shoppingItem.deleteMany({ where: { id, workspaceId: member.workspaceId, status: 'OPEN' } });
      if (count === 0) await this.throwNotOpen(tx, member.workspaceId, id);
    });
  }

  private async throwNotOpen(tx: Tx, workspaceId: string, id: string): Promise<never> {
    const exists = await tx.shoppingItem.findFirst({ where: { id, workspaceId }, select: { id: true } });
    if (!exists) throw Errors.notFound('장보기 항목');
    throw new AppError('SHOPPING_ITEM_PURCHASED', 409, '이미 구매한 항목입니다. 먼저 구매를 취소하세요');
  }

  async purchase(member: WorkspaceMemberContext, id: string, input: z.output<typeof purchaseShoppingItemSchema>): Promise<PurchaseResultDto> {
    const { timezone, currency } = await this.workspaces.getSettings(member.workspaceId);
    const processed = await this.prisma.$transaction(async (tx) => {
      const exists = await tx.shoppingItem.findFirst({ where: { id, workspaceId: member.workspaceId }, select: { id: true } });
      if (!exists) throw Errors.notFound('장보기 항목');

      // 지출 기록 조건을 먼저 검사 (실패 시 상태가 바뀌지 않도록)
      const amount = input.amount ?? null;
      if (amount !== null && !(await this.modules.isEnabled(member.workspaceId, 'finance', tx))) {
        throw new AppError('MODULE_DISABLED', 409, '재정 모듈을 켜야 결제 금액을 지출로 기록할 수 있습니다', { module: 'finance' });
      }

      const purchasedAt = new Date();
      // 핵심: OPEN일 때만 PURCHASED로 바뀐다. 0행이면 이미 처리된 요청 → 부작용 없이 현재 상태 반환
      const { count } = await tx.shoppingItem.updateMany({
        where: { id, workspaceId: member.workspaceId, status: 'OPEN' },
        data: {
          status: 'PURCHASED',
          purchasedAt,
          purchasedById: member.userId,
          purchaseAmount: amount === null ? null : BigInt(amount),
          currency: amount === null ? null : currency,
        },
      });
      if (count === 0) return false;
      // 갱신으로 행 잠금을 잡은 뒤 다시 읽는다 → 수량·연결 물건이 구매 시점 값으로 고정된다
      const row = await tx.shoppingItem.findUniqueOrThrow({ where: { id } });

      let foodBatchId: string | null = null;
      let stockedQuantity: number | null = null;
      if (input.addToInventory && row.itemId) {
        const linked = await this.inventory.findForModule(tx, member.workspaceId, row.itemId);
        if (linked.kind === 'FOOD') {
          foodBatchId = await this.food.createFromSource(tx, {
            workspaceId: member.workspaceId,
            actorId: member.userId,
            itemId: linked.id,
            quantity: row.quantity,
            storage: input.storage ?? 'FRIDGE',
            expiresOn: input.expiresOn ?? null,
            sourceType: SOURCE,
            sourceId: id,
          });
        } else {
          await this.inventory.applyMovement(tx, {
            workspaceId: member.workspaceId,
            itemId: linked.id,
            delta: row.quantity,
            reason: 'PURCHASE',
            actorId: member.userId,
            sourceType: SOURCE,
            sourceId: id,
          });
        }
        stockedQuantity = row.quantity;
      }

      let transactionId: string | null = null;
      if (amount !== null) {
        transactionId = await this.finance.createFromSource(tx, {
          workspaceId: member.workspaceId,
          actorId: member.userId,
          kind: 'EXPENSE',
          amount,
          occurredOn: todayIn(timezone, purchasedAt),
          accountId: input.accountId ?? null,
          categoryId: input.categoryId ?? null,
          memo: `장보기: ${row.name}`,
          sourceType: SOURCE,
          sourceId: id,
        });
      }

      await tx.shoppingItem.update({ where: { id }, data: { foodBatchId, stockedQuantity, transactionId } });
      await this.audit.record(tx, {
        action: AuditActions.SHOPPING_PURCHASED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'shopping_item',
        entityId: id,
        metadata: { name: row.name, stocked: stockedQuantity !== null, expense: amount !== null },
      });
      return true;
    });
    return { item: await this.one(member.workspaceId, id), alreadyProcessed: !processed };
  }

  /**
   * 구매 취소 = 보정. 재고에는 반대 movement, 지출은 voided 표시 (원본 삭제 없음).
   * 구매로 들어온 재고를 이미 써서 되돌릴 수 없으면 409 INVENTORY_INSUFFICIENT로 전체를 되돌린다.
   */
  async revert(member: WorkspaceMemberContext, id: string): Promise<PurchaseResultDto> {
    const processed = await this.prisma.$transaction(async (tx) => {
      const row = await tx.shoppingItem.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!row) throw Errors.notFound('장보기 항목');
      if (row.status !== 'PURCHASED' || !row.purchasedAt) return false;

      // 읽은 구매(purchasedAt)와 같은 구매일 때만 되돌린다 → 동시 취소·재구매 경쟁에서 한 번만 성공
      const { count } = await tx.shoppingItem.updateMany({
        where: { id, workspaceId: member.workspaceId, status: 'PURCHASED', purchasedAt: row.purchasedAt },
        data: {
          status: 'OPEN',
          purchasedAt: null,
          purchasedById: null,
          purchaseAmount: null,
          currency: null,
          transactionId: null,
          foodBatchId: null,
          stockedQuantity: null,
        },
      });
      if (count === 0) return false;

      if (row.foodBatchId && row.stockedQuantity) {
        await this.food.revertFromSource(tx, {
          workspaceId: member.workspaceId,
          actorId: member.userId,
          batchId: row.foodBatchId,
          quantity: row.stockedQuantity,
          sourceId: id,
        });
      } else if (row.stockedQuantity && row.itemId) {
        await this.inventory.applyMovement(tx, {
          workspaceId: member.workspaceId,
          itemId: row.itemId,
          delta: -row.stockedQuantity,
          reason: 'PURCHASE_REVERT',
          actorId: member.userId,
          sourceType: SOURCE,
          sourceId: id,
        });
      }
      if (row.transactionId) await this.finance.voidFromSource(tx, member.workspaceId, row.transactionId);

      await this.audit.record(tx, {
        action: AuditActions.SHOPPING_REVERTED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'shopping_item',
        entityId: id,
        metadata: { name: row.name },
      });
      return true;
    });
    return { item: await this.one(member.workspaceId, id), alreadyProcessed: !processed };
  }
}
