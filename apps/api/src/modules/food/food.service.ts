import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  addDays,
  daysBetween,
  AuditActions,
  createFoodBatchSchema,
  FoodBatchDto,
  FoodBatchQuery,
  FoodStorage,
  UpdateFoodBatchInput,
  useFoodBatchSchema,
} from '@life-os/contracts';
import { Prisma, type FoodBatch } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { fromDbDate, toDbDate, toDbDateOrNull } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { SchedulerService } from '../../core/scheduler/scheduler.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { InventoryService } from '../inventory/inventory.service';

/** 장보기 구매로 들어오는 배치 */
export interface SourceBatchInput {
  workspaceId: string;
  actorId: string;
  itemId: string;
  quantity: number;
  storage: FoodStorage;
  expiresOn: string | null;
  sourceType: string;
  sourceId: string;
}

/**
 * 냉장고(식재료). food_batches 테이블 소유.
 * 불변식: 한 FOOD 물건의 활성 배치 수량 합계 = 그 물건의 재고 수량.
 * 배치 수량과 재고(InventoryService.applyMovement)는 항상 같은 트랜잭션에서 함께 바뀐다.
 */
@Injectable()
export class FoodService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly events: EventsService,
    private readonly scheduler: SchedulerService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      food_batches: await db.foodBatch.findMany({ where: { workspaceId } }),
    };
  }

  onModuleInit(): void {
    // 매일 아침: 소비기한이 오늘~7일 뒤인 남은 배치마다 food.expiring → 자동화 트리거 (조건으로 '3일 남음' 등을 고른다)
    this.scheduler.registerDaily({
      name: 'food.expiring-scan',
      requires: ['food', 'automation'],
      run: async (tx, workspaceId, today) => {
        const batches = await tx.foodBatch.findMany({
          where: { workspaceId, status: 'ACTIVE', quantity: { gt: 0 }, expiresOn: { gte: toDbDate(today), lte: toDbDate(addDays(today, 7)) } },
          select: { id: true, itemId: true, expiresOn: true, storage: true, item: { select: { name: true } } },
        });
        for (const b of batches) {
          const expiresOn = fromDbDate(b.expiresOn!);
          await this.events.publish(
            tx,
            workspaceId,
            'food.expiring',
            { type: 'food_batch', id: b.id },
            { batchId: b.id, itemId: b.itemId, itemName: b.item.name, expiresOn, daysLeft: daysBetween(today, expiresOn), storage: b.storage },
            { actor: { type: 'system', id: null } },
          );
        }
      },
    });
  }

  private async toDtos(workspaceId: string, batches: FoodBatch[]): Promise<FoodBatchDto[]> {
    const items = await this.inventory.summariesByIds(workspaceId, [...new Set(batches.map((b) => b.itemId))]);
    return batches.map((b) => {
      const item = items.get(b.itemId);
      return {
        id: b.id,
        itemId: b.itemId,
        name: item?.name ?? '(삭제된 물건)',
        unit: item?.unit ?? '개',
        category: item?.category ?? null,
        initialQuantity: b.initialQuantity,
        quantity: b.quantity,
        discardedQuantity: b.discardedQuantity,
        storage: b.storage,
        expiresOn: fromDbDate(b.expiresOn),
        openedOn: fromDbDate(b.openedOn),
        status: b.status,
        fromShopping: b.sourceType === 'shopping_item',
        createdAt: b.createdAt.toISOString(),
      };
    });
  }

  async list(workspaceId: string, query: FoodBatchQuery): Promise<FoodBatchDto[]> {
    const rows =
      query.status === 'ACTIVE'
        ? await this.prisma.foodBatch.findMany({
            where: { workspaceId, status: 'ACTIVE', storage: query.storage },
            orderBy: [{ expiresOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
          })
        : await this.prisma.foodBatch.findMany({
            where: { workspaceId, status: { in: ['CONSUMED', 'DISCARDED'] }, storage: query.storage },
            orderBy: [{ updatedAt: 'desc' }],
            take: 50,
          });
    return this.toDtos(workspaceId, rows);
  }

  private async getDto(workspaceId: string, id: string): Promise<FoodBatchDto> {
    const batch = await this.prisma.foodBatch.findFirst({ where: { id, workspaceId } });
    if (!batch) throw Errors.notFound('식재료');
    const [dto] = await this.toDtos(workspaceId, [batch]);
    return dto!;
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createFoodBatchSchema>): Promise<FoodBatchDto> {
    const id = await this.prisma.$transaction(async (tx) => {
      let itemId: string;
      let name: string;
      if (input.itemId) {
        const item = await this.inventory.findForModule(tx, member.workspaceId, input.itemId);
        if (item.kind !== 'FOOD') throw new AppError('VALIDATION_FAILED', 400, '식재료로 등록된 물건만 냉장고에 넣을 수 있습니다');
        itemId = item.id;
        name = item.name;
      } else {
        name = input.name!;
        itemId = await this.inventory.createFoodItem(tx, {
          workspaceId: member.workspaceId,
          actorId: member.userId,
          name,
          unit: input.unit,
          category: input.category ?? null,
        });
      }
      const batch = await tx.foodBatch.create({
        data: {
          workspaceId: member.workspaceId,
          itemId,
          initialQuantity: input.quantity,
          quantity: input.quantity,
          storage: input.storage,
          expiresOn: toDbDateOrNull(input.expiresOn) ?? null,
          openedOn: toDbDateOrNull(input.openedOn) ?? null,
          createdById: member.userId,
        },
      });
      await this.inventory.applyMovement(tx, {
        workspaceId: member.workspaceId,
        itemId,
        delta: input.quantity,
        reason: 'STOCK_IN',
        actorId: member.userId,
        sourceType: 'food_batch',
        sourceId: batch.id,
      });
      await this.audit.record(tx, {
        action: AuditActions.FOOD_ADDED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'food_batch',
        entityId: batch.id,
        metadata: { name, quantity: input.quantity },
      });
      return batch.id;
    });
    return this.getDto(member.workspaceId, id);
  }

  async update(member: WorkspaceMemberContext, id: string, input: UpdateFoodBatchInput): Promise<FoodBatchDto> {
    const { count } = await this.prisma.foodBatch.updateMany({
      where: { id, workspaceId: member.workspaceId },
      data: { storage: input.storage, expiresOn: toDbDateOrNull(input.expiresOn), openedOn: toDbDateOrNull(input.openedOn) },
    });
    if (count === 0) throw Errors.notFound('식재료');
    return this.getDto(member.workspaceId, id);
  }

  /**
   * 소비·폐기. 배치 감소는 `status = ACTIVE AND quantity >= n` 조건부 갱신 → 동시 요청에도 음수·이중 차감이 없다.
   * 남은 수량이 0이 되면 마지막 처리 방식에 따라 CONSUMED/DISCARDED로 닫는다.
   */
  async use(member: WorkspaceMemberContext, id: string, input: z.output<typeof useFoodBatchSchema>): Promise<FoodBatchDto> {
    await this.prisma.$transaction(async (tx) => {
      let batch: FoodBatch;
      try {
        batch = await tx.foodBatch.update({
          where: { id, workspaceId: member.workspaceId, status: 'ACTIVE', quantity: { gte: input.quantity } },
          data: {
            quantity: { decrement: input.quantity },
            discardedQuantity: input.discard ? { increment: input.quantity } : undefined,
          },
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')) throw error;
        const existing = await tx.foodBatch.findFirst({ where: { id, workspaceId: member.workspaceId } });
        if (!existing) throw Errors.notFound('식재료');
        if (existing.status !== 'ACTIVE') throw new AppError('FOOD_BATCH_CLOSED', 409, '이미 다 쓰거나 폐기한 식재료입니다');
        throw new AppError('INVENTORY_INSUFFICIENT', 409, `남은 수량이 부족합니다 (현재 ${existing.quantity})`, {
          available: existing.quantity,
          requested: input.quantity,
        });
      }
      if (batch.quantity === 0) {
        await tx.foodBatch.update({ where: { id }, data: { status: input.discard ? 'DISCARDED' : 'CONSUMED' } });
      }
      await this.inventory.applyMovement(tx, {
        workspaceId: member.workspaceId,
        itemId: batch.itemId,
        delta: -input.quantity,
        reason: input.discard ? 'DISCARD' : 'CONSUME',
        actorId: member.userId,
        sourceType: 'food_batch',
        sourceId: id,
      });
      const item = await this.inventory.findForModule(tx, member.workspaceId, batch.itemId);
      await this.audit.record(tx, {
        action: input.discard ? AuditActions.FOOD_DISCARDED : AuditActions.FOOD_CONSUMED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'food_batch',
        entityId: id,
        metadata: { name: item.name, quantity: input.quantity },
      });
    });
    return this.getDto(member.workspaceId, id);
  }

  /** 장보기 구매 → 식재료 배치 입고 (호출자 트랜잭션 안) */
  async createFromSource(tx: Tx, input: SourceBatchInput): Promise<string> {
    const batch = await tx.foodBatch.create({
      data: {
        workspaceId: input.workspaceId,
        itemId: input.itemId,
        initialQuantity: input.quantity,
        quantity: input.quantity,
        storage: input.storage,
        expiresOn: toDbDateOrNull(input.expiresOn) ?? null,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        createdById: input.actorId,
      },
    });
    await this.inventory.applyMovement(tx, {
      workspaceId: input.workspaceId,
      itemId: input.itemId,
      delta: input.quantity,
      reason: 'PURCHASE',
      actorId: input.actorId,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
    });
    return batch.id;
  }

  /**
   * 장보기 구매 취소의 보정. 구매로 들어온 수량이 배치에 그대로 남아 있어야 한다.
   * 손대지 않은 배치는 행을 지우고, 일부만 남았으면 처음 수량을 줄인다. 재고에는 반대 movement를 남긴다.
   */
  async revertFromSource(tx: Tx, input: { workspaceId: string; actorId: string; batchId: string; quantity: number; sourceId: string }): Promise<void> {
    const batch = await tx.foodBatch.findFirst({ where: { id: input.batchId, workspaceId: input.workspaceId } });
    if (!batch) return; // 물건 삭제로 배치가 이미 사라짐 → 보정할 재고도 없음
    const { count } = await tx.foodBatch.updateMany({
      where: { id: batch.id, status: 'ACTIVE', quantity: { gte: input.quantity } },
      data: { quantity: { decrement: input.quantity }, initialQuantity: { decrement: input.quantity } },
    });
    if (count === 0) {
      throw new AppError('INVENTORY_INSUFFICIENT', 409, '구매한 식재료를 이미 사용하거나 폐기해서 취소할 수 없습니다', {
        available: batch.status === 'ACTIVE' ? batch.quantity : 0,
        requested: input.quantity,
      });
    }
    if (batch.initialQuantity === input.quantity) await tx.foodBatch.delete({ where: { id: batch.id } });
    await this.inventory.applyMovement(tx, {
      workspaceId: input.workspaceId,
      itemId: batch.itemId,
      delta: -input.quantity,
      reason: 'PURCHASE_REVERT',
      actorId: input.actorId,
      sourceType: 'shopping_item',
      sourceId: input.sourceId,
    });
  }
}
