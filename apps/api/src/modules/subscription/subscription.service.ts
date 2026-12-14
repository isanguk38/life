import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  daysBetween,
  addDays,
  addMonths,
  AgendaEntryDto,
  AuditActions,
  createSubscriptionSchema,
  EntitySummary,
  findRecurringCandidates,
  matchSubscription,
  monthlyEquivalent,
  nextBillingOn,
  SubscriptionDto,
  SubscriptionPaymentDto,
  SubscriptionSuggestionDto,
  SubscriptionSummaryDto,
  todayIn,
  updateSubscriptionSchema,
} from '@life-os/contracts';
import type { Subscription } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { fromDbDate, money, toDbDate } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import type { DomainEvent } from '../../core/events/events.service';
import { EventsService } from '../../core/events/events.service';
import { OutboxProcessor } from '../../core/events/outbox.processor';
import { LinksService } from '../../core/graph/links.service';
import { SchedulerService } from '../../core/scheduler/scheduler.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { isUniqueViolation, PrismaService, Tx } from '../../infrastructure/prisma.service';
import { FinanceService } from '../finance/finance.service';

type SubscriptionRow = Subscription & { category: { name: string } | null; payments: { paidOn: Date; amount: bigint }[] };

const withRefs = {
  category: { select: { name: true } },
  payments: { orderBy: { paidOn: 'desc' as const }, take: 1, select: { paidOn: true, amount: true } },
};

/**
 * 구독 (subscriptions, subscription_payments 소유).
 * 결제 연결은 재정 거래 이벤트(transaction.created/updated/deleted)를 받는 Consumer가 한다:
 * 지출 거래의 결제한 곳이 구독과 같고 금액이 ±20% 안이면 결제 기록 + Life Graph 연결(거래 → 구독, pays).
 * Consumer는 이벤트 payload 대신 거래의 **현재 상태**를 다시 읽어 판단하므로 이벤트 순서·중복에 영향받지 않는다.
 */
@Injectable()
export class SubscriptionService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly outbox: OutboxProcessor,
    private readonly links: LinksService,
    private readonly modules: ModuleRegistryService,
    private readonly workspaces: WorkspacesService,
    private readonly finance: FinanceService,
    private readonly scheduler: SchedulerService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      subscriptions: await db.subscription.findMany({ where: { workspaceId } }),
      subscription_payments: await db.subscriptionPayment.findMany({ where: { workspaceId } }),
    };
  }

  onModuleInit(): void {
    this.outbox.register({
      name: 'subscription.payment-matcher',
      handles: ['transaction.created', 'transaction.updated', 'transaction.deleted'],
      handle: (tx, event) => this.onTransactionEvent(tx, event),
    });
    // 매일 아침: 7일 안에 결제될 이용 중 구독마다 subscription.payment_due → 자동화 트리거
    this.scheduler.registerDaily({
      name: 'subscription.due-scan',
      requires: ['subscription', 'automation'],
      run: async (tx, workspaceId, today) => {
        const subs = await tx.subscription.findMany({ where: { workspaceId, status: 'ACTIVE' } });
        for (const s of subs) {
          const dueOn = nextBillingOn(s, today);
          const daysLeft = daysBetween(today, dueOn);
          if (daysLeft > 7) continue;
          await this.events.publish(
            tx,
            workspaceId,
            'subscription.payment_due',
            { type: 'subscription', id: s.id },
            { subscriptionId: s.id, name: s.name, amount: money(s.amount), dueOn, daysLeft },
            { actor: { type: 'system', id: null } },
          );
        }
      },
    });
  }

  private toDto(s: SubscriptionRow, today: string): SubscriptionDto {
    const amount = money(s.amount);
    const last = s.payments[0];
    return {
      id: s.id,
      name: s.name,
      merchant: s.merchant,
      amount,
      currency: s.currency,
      cycle: s.cycle,
      billingDay: s.billingDay,
      billingMonth: s.billingMonth,
      categoryId: s.categoryId,
      categoryName: s.category?.name ?? null,
      status: s.status,
      memo: s.memo,
      nextBillingOn: s.status === 'ACTIVE' ? nextBillingOn(s, today) : null,
      lastPaidOn: last ? fromDbDate(last.paidOn) : null,
      lastPaidAmount: last ? money(last.amount) : null,
      monthlyAmount: monthlyEquivalent(amount, s.cycle),
    };
  }

  private async today(workspaceId: string, db: Tx | PrismaService = this.prisma): Promise<string> {
    const { timezone } = await this.workspaces.getSettings(workspaceId, db);
    return todayIn(timezone);
  }

  async list(workspaceId: string): Promise<SubscriptionDto[]> {
    const today = await this.today(workspaceId);
    const rows = await this.prisma.subscription.findMany({ where: { workspaceId }, include: withRefs, orderBy: [{ status: 'asc' }, { name: 'asc' }] });
    return rows.map((s) => this.toDto(s, today)).sort((a, b) => {
      if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : b.status === 'ACTIVE' ? 1 : a.status.localeCompare(b.status);
      return (a.nextBillingOn ?? '9999').localeCompare(b.nextBillingOn ?? '9999');
    });
  }

  async summary(workspaceId: string): Promise<SubscriptionSummaryDto> {
    const { currency } = await this.workspaces.getSettings(workspaceId);
    const list = await this.list(workspaceId);
    const active = list.filter((s) => s.status === 'ACTIVE');
    const today = await this.today(workspaceId);
    const horizon = addDays(today, 14);
    return {
      currency,
      monthlyTotal: active.reduce((sum, s) => sum + s.monthlyAmount, 0),
      activeCount: active.length,
      upcoming: active
        .filter((s) => s.nextBillingOn && s.nextBillingOn <= horizon)
        .map((s) => ({ id: s.id, name: s.name, amount: s.amount, nextBillingOn: s.nextBillingOn! }))
        .sort((a, b) => a.nextBillingOn.localeCompare(b.nextBillingOn)),
    };
  }

  /** 최근 4개월 지출에서 반복 결제 후보 (재정 모듈이 켜져 있을 때) */
  async suggestions(workspaceId: string): Promise<SubscriptionSuggestionDto[]> {
    if (!(await this.modules.isEnabled(workspaceId, 'finance'))) return [];
    const today = await this.today(workspaceId);
    const txs = await this.finance.recentMerchantExpenses(workspaceId, addMonths(today.slice(0, 8) + '01', -3));
    const subs = await this.prisma.subscription.findMany({ where: { workspaceId }, select: { merchant: true, name: true } });
    return findRecurringCandidates(txs, subs.flatMap((s) => [s.merchant ?? s.name])).slice(0, 10);
  }

  async payments(workspaceId: string, id: string): Promise<SubscriptionPaymentDto[]> {
    const sub = await this.prisma.subscription.findFirst({ where: { id, workspaceId }, select: { id: true } });
    if (!sub) throw Errors.notFound('구독');
    const rows = await this.prisma.subscriptionPayment.findMany({ where: { subscriptionId: id }, orderBy: { paidOn: 'desc' }, take: 24 });
    return rows.map((p) => ({ id: p.id, transactionId: p.transactionId, paidOn: fromDbDate(p.paidOn), amount: money(p.amount) }));
  }

  private async validateCategory(tx: Tx, workspaceId: string, categoryId: string | null | undefined): Promise<void> {
    if (!categoryId) return;
    const c = await tx.transactionCategory.findFirst({ where: { id: categoryId, workspaceId, kind: 'EXPENSE' }, select: { id: true } });
    if (!c) throw Errors.notFound('지출 카테고리');
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createSubscriptionSchema>): Promise<SubscriptionDto> {
    const { currency } = await this.workspaces.getSettings(member.workspaceId);
    const today = await this.today(member.workspaceId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.validateCategory(tx, member.workspaceId, input.categoryId);
        const created = await tx.subscription.create({
          data: {
            workspaceId: member.workspaceId,
            name: input.name,
            merchant: input.merchant ?? null,
            amount: BigInt(input.amount),
            currency,
            cycle: input.cycle,
            billingDay: input.billingDay,
            billingMonth: input.cycle === 'YEARLY' ? (input.billingMonth ?? null) : null,
            categoryId: input.categoryId ?? null,
            memo: input.memo ?? null,
            createdById: member.userId,
          },
          include: withRefs,
        });
        await this.audit.record(tx, {
          action: AuditActions.SUBSCRIPTION_CREATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'subscription',
          entityId: created.id,
          metadata: { name: created.name },
        });
        return this.toDto(created, today);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 구독이 있습니다');
      throw e;
    }
  }

  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateSubscriptionSchema>): Promise<SubscriptionDto> {
    const today = await this.today(member.workspaceId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.subscription.findFirst({ where: { id, workspaceId: member.workspaceId } });
        if (!existing) throw Errors.notFound('구독');
        if (input.categoryId) await this.validateCategory(tx, member.workspaceId, input.categoryId);
        const cycle = input.cycle ?? existing.cycle;
        const billingMonth = cycle === 'YEARLY' ? (input.billingMonth === undefined ? existing.billingMonth : input.billingMonth) : null;
        if (cycle === 'YEARLY' && !billingMonth) throw new AppError('VALIDATION_FAILED', 400, '연간 결제는 결제 월을 입력하세요');
        const updated = await tx.subscription.update({
          where: { id },
          data: {
            name: input.name,
            merchant: input.merchant === undefined ? undefined : input.merchant,
            amount: input.amount === undefined ? undefined : BigInt(input.amount),
            cycle,
            billingDay: input.billingDay,
            billingMonth,
            categoryId: input.categoryId === undefined ? undefined : input.categoryId,
            status: input.status,
            memo: input.memo === undefined ? undefined : input.memo,
          },
          include: withRefs,
        });
        await this.audit.record(tx, {
          action: AuditActions.SUBSCRIPTION_UPDATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'subscription',
          entityId: id,
          metadata: { name: updated.name, ...(input.status ? { status: input.status } : {}) },
        });
        return this.toDto(updated, today);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 구독이 있습니다');
      throw e;
    }
  }

  /** 삭제: 결제 기록도 함께 지운다. 재정 거래는 실제 지출이므로 남고 연결만 해제된다 */
  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.subscription.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('구독');
      await tx.subscription.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.SUBSCRIPTION_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'subscription',
        entityId: id,
        metadata: { name: existing.name },
      });
      await this.events.publish(tx, member.workspaceId, 'subscription.deleted', { type: 'subscription', id }, { subscriptionId: id }, {
        actor: { type: 'user', id: member.userId },
      });
    });
  }

  /* ───────── 이벤트 Consumer: 거래 → 구독 결제 연결 ───────── */

  private async onTransactionEvent(tx: Tx, event: DomainEvent): Promise<void> {
    const transactionId = (event.payload as { transactionId: string }).transactionId;
    const existing = await tx.subscriptionPayment.findUnique({ where: { transactionId } });
    const enabled = await this.modules.isEnabled(event.workspaceId, 'subscription', tx);
    const current = event.type === 'transaction.deleted' || !enabled ? null : await this.finance.getForMatching(tx, event.workspaceId, transactionId);

    let target: { id: string; name: string } | null = null;
    if (current && current.kind === 'EXPENSE') {
      const subs = await tx.subscription.findMany({ where: { workspaceId: event.workspaceId, status: 'ACTIVE' }, select: { id: true, name: true, merchant: true, amount: true } });
      target = matchSubscription(current, subs.map((s) => ({ id: s.id, name: s.name, merchant: s.merchant, amount: money(s.amount) })));
    }
    // 거래가 삭제·수정되어 더 이상 그 구독 결제가 아니면 연결 해제. 모듈이 꺼져 있으면 기존 기록은 건드리지 않는다
    if (existing && (!enabled ? false : existing.subscriptionId !== target?.id)) {
      await tx.subscriptionPayment.delete({ where: { id: existing.id } });
      await this.links.unlink(tx, event.workspaceId, { type: 'transaction', id: transactionId }, { type: 'subscription', id: existing.subscriptionId }, 'pays');
    }
    if (!current || !target) return;
    if (existing && existing.subscriptionId === target.id) {
      await tx.subscriptionPayment.update({ where: { id: existing.id }, data: { amount: BigInt(current.amount), paidOn: toDbDate(current.occurredOn) } });
      return;
    }
    await tx.subscriptionPayment.create({
      data: { workspaceId: event.workspaceId, subscriptionId: target.id, transactionId, paidOn: toDbDate(current.occurredOn), amount: BigInt(current.amount) },
    });
    await this.links.link(tx, event.workspaceId, { type: 'transaction', id: transactionId }, { type: 'subscription', id: target.id }, 'pays', null);
    await this.audit.record(tx, {
      action: AuditActions.SUBSCRIPTION_PAID,
      workspaceId: event.workspaceId,
      actorId: null,
      entityType: 'subscription',
      entityId: target.id,
      metadata: { automatic: true, name: target.name, amount: current.amount },
    });
  }

  /* ───────── 다른 모듈용 공개 메서드 ───────── */

  async agenda(workspaceId: string, from: string, to: string): Promise<AgendaEntryDto[]> {
    const rows = await this.prisma.subscription.findMany({ where: { workspaceId, status: 'ACTIVE' } });
    const out: AgendaEntryDto[] = [];
    for (const s of rows) {
      // 구간 안 결제일을 모두 (최대 62일 → 매월 결제는 3회 이내)
      let day = nextBillingOn(s, from);
      for (let i = 0; i < 4 && day <= to; i++) {
        out.push({
          key: `subscription:${s.id}:${day}`,
          source: 'subscription',
          id: s.id,
          title: `${s.name} 결제`,
          startsOn: day,
          endsOn: day,
          startTime: null,
          endTime: null,
          detail: `${money(s.amount).toLocaleString('ko-KR')}원`,
          done: false,
        });
        day = nextBillingOn(s, addDays(day, 1));
      }
    }
    return out;
  }

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, Omit<EntitySummary, 'type' | 'available'>>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.subscription.findMany({ where: { workspaceId, id: { in: ids } } });
    return new Map(rows.map((s) => [s.id, { id: s.id, title: s.name, subtitle: `${money(s.amount).toLocaleString('ko-KR')}원 · ${s.cycle === 'YEARLY' ? '매년' : '매월'}` }]));
  }

  async search(workspaceId: string, q: string, limit: number): Promise<Omit<EntitySummary, 'type' | 'available'>[]> {
    const rows = await this.prisma.subscription.findMany({
      where: { workspaceId, OR: [{ name: { contains: q, mode: 'insensitive' } }, { merchant: { contains: q, mode: 'insensitive' } }] },
      orderBy: { name: 'asc' },
      take: limit,
    });
    return rows.map((s) => ({ id: s.id, title: s.name, subtitle: `${money(s.amount).toLocaleString('ko-KR')}원` }));
  }

}
