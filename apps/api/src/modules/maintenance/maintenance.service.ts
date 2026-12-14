import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  addDays,
  daysBetween,
  addInterval,
  AgendaEntryDto,
  AuditActions,
  completeMaintenanceSchema,
  createMaintenanceRuleSchema,
  EntitySummary,
  INTERVAL_UNIT_LABEL,
  MaintenanceHistoryDto,
  MaintenanceRuleDto,
  nextMaintenanceDue,
  todayIn,
  updateMaintenanceRuleSchema,
} from '@life-os/contracts';
import type { MaintenanceRule } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { assertWorkspaceMember, memberNames } from '../../common/members';
import { WorkspaceMemberContext } from '../../common/request-context';
import { fromDbDate, money, toDbDate } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { SchedulerService } from '../../core/scheduler/scheduler.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { isUniqueViolation, PrismaService, Tx } from '../../infrastructure/prisma.service';
import { FinanceService } from '../finance/finance.service';


/**
 * 유지보수 (maintenance_rules, maintenance_histories 소유).
 * 완료: version 조건부 갱신 → 두 사람이 동시에 완료해도 기록·다음 예정일은 한 번만 반영되고 나중 요청은 409.
 * 비용을 넣으면 재정 지출(출처 maintenance)을 같은 트랜잭션에서 만든다 (재정 모듈이 켜져 있을 때).
 */
@Injectable()
export class MaintenanceService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly workspaces: WorkspacesService,
    private readonly modules: ModuleRegistryService,
    private readonly finance: FinanceService,
    private readonly scheduler: SchedulerService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      maintenance_rules: await db.maintenanceRule.findMany({ where: { workspaceId } }),
      maintenance_histories: await db.maintenanceHistory.findMany({ where: { workspaceId } }),
    };
  }

  onModuleInit(): void {
    // 매일 아침: 예정일이 7일 이내(지난 지 30일까지)인 항목마다 maintenance.due → 자동화 트리거
    this.scheduler.registerDaily({
      name: 'maintenance.due-scan',
      requires: ['maintenance', 'automation'],
      run: async (tx, workspaceId, today) => {
        const rules = await tx.maintenanceRule.findMany({
          where: { workspaceId, archivedAt: null, nextDueOn: { gte: toDbDate(addDays(today, -30)), lte: toDbDate(addDays(today, 7)) } },
          select: { id: true, name: true, nextDueOn: true },
        });
        for (const r of rules) {
          const dueOn = fromDbDate(r.nextDueOn);
          await this.events.publish(tx, workspaceId, 'maintenance.due', { type: 'maintenance_rule', id: r.id }, { ruleId: r.id, name: r.name, dueOn, daysLeft: daysBetween(today, dueOn) }, {
            actor: { type: 'system', id: null },
          });
        }
      },
    });
  }

  private async toDtos(db: Tx | PrismaService, workspaceId: string, rows: MaintenanceRule[], today: string): Promise<MaintenanceRuleDto[]> {
    const names = await memberNames(db, workspaceId, rows.map((r) => r.assigneeId));
    return rows.map((r) => {
      const nextDueOn = fromDbDate(r.nextDueOn);
      return {
        id: r.id,
        name: r.name,
        notes: r.notes,
        intervalUnit: r.intervalUnit,
        intervalCount: r.intervalCount,
        basis: r.basis,
        nextDueOn,
        lastDoneOn: fromDbDate(r.lastDoneOn),
        assigneeId: r.assigneeId,
        assigneeName: r.assigneeId ? (names.get(r.assigneeId) ?? null) : null,
        archived: r.archivedAt !== null,
        version: r.version,
        daysLeft: daysBetween(today, nextDueOn),
      };
    });
  }

  private async today(workspaceId: string): Promise<string> {
    const { timezone } = await this.workspaces.getSettings(workspaceId);
    return todayIn(timezone);
  }

  async list(workspaceId: string, includeArchived: boolean): Promise<MaintenanceRuleDto[]> {
    const today = await this.today(workspaceId);
    const rows = await this.prisma.maintenanceRule.findMany({
      where: { workspaceId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { nextDueOn: 'asc' }, { name: 'asc' }],
    });
    return this.toDtos(this.prisma, workspaceId, rows, today);
  }

  async history(workspaceId: string, ruleId: string): Promise<MaintenanceHistoryDto[]> {
    const rule = await this.prisma.maintenanceRule.findFirst({ where: { id: ruleId, workspaceId }, select: { id: true } });
    if (!rule) throw Errors.notFound('유지보수 항목');
    const rows = await this.prisma.maintenanceHistory.findMany({ where: { ruleId }, orderBy: [{ doneOn: 'desc' }, { createdAt: 'desc' }], take: 50 });
    const names = await memberNames(this.prisma, workspaceId, rows.map((h) => h.doneById));
    return rows.map((h) => ({
      id: h.id,
      doneOn: fromDbDate(h.doneOn),
      note: h.note,
      cost: money(h.cost),
      doneByName: h.doneById ? (names.get(h.doneById) ?? null) : null,
      transactionId: h.transactionId,
    }));
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createMaintenanceRuleSchema>): Promise<MaintenanceRuleDto> {
    try {
      return await this.prisma.$transaction((tx) => this.createInTx(tx, member, input));
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 유지보수 항목이 있습니다');
      throw e;
    }
  }

  /** 다른 모듈용 (자동차 소모품 교체 주기): 호출한 쪽 트랜잭션 안에서 만든다. 이름 중복은 unique 위반 그대로 던진다 */
  async createInTx(tx: Tx, member: WorkspaceMemberContext, input: z.output<typeof createMaintenanceRuleSchema>): Promise<MaintenanceRuleDto> {
    const today = await this.today(member.workspaceId);
    if (input.assigneeId) await assertWorkspaceMember(tx, member.workspaceId, input.assigneeId);
    const created = await tx.maintenanceRule.create({
      data: {
        workspaceId: member.workspaceId,
        name: input.name,
        notes: input.notes ?? null,
        intervalUnit: input.intervalUnit,
        intervalCount: input.intervalCount,
        basis: input.basis,
        nextDueOn: toDbDate(input.nextDueOn ?? addInterval(today, input.intervalUnit, input.intervalCount)),
        assigneeId: input.assigneeId ?? null,
        createdById: member.userId,
      },
    });
    await this.audit.record(tx, {
      action: AuditActions.MAINTENANCE_RULE_CREATED,
      workspaceId: member.workspaceId,
      actorId: member.userId,
      entityType: 'maintenance_rule',
      entityId: created.id,
      metadata: { name: created.name },
    });
    return (await this.toDtos(tx, member.workspaceId, [created], today))[0]!;
  }

  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateMaintenanceRuleSchema>): Promise<MaintenanceRuleDto> {
    const today = await this.today(member.workspaceId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.maintenanceRule.findFirst({ where: { id, workspaceId: member.workspaceId } });
        if (!existing) throw Errors.notFound('유지보수 항목');
        if (input.assigneeId) await assertWorkspaceMember(tx, member.workspaceId, input.assigneeId);
        const updated = await tx.maintenanceRule.update({
          where: { id },
          data: {
            name: input.name,
            notes: input.notes === undefined ? undefined : input.notes,
            intervalUnit: input.intervalUnit,
            intervalCount: input.intervalCount,
            basis: input.basis,
            nextDueOn: input.nextDueOn ? toDbDate(input.nextDueOn) : undefined,
            assigneeId: input.assigneeId === undefined ? undefined : input.assigneeId,
            archivedAt: input.archived === undefined ? undefined : input.archived ? (existing.archivedAt ?? new Date()) : null,
            version: { increment: 1 },
          },
        });
        await this.audit.record(tx, {
          action: AuditActions.MAINTENANCE_RULE_UPDATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'maintenance_rule',
          entityId: id,
          metadata: { name: updated.name },
        });
        return (await this.toDtos(tx, member.workspaceId, [updated], today))[0]!;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 유지보수 항목이 있습니다');
      throw e;
    }
  }

  async complete(member: WorkspaceMemberContext, id: string, input: z.output<typeof completeMaintenanceSchema>): Promise<MaintenanceRuleDto> {
    const today = await this.today(member.workspaceId);
    const doneOn = input.doneOn ?? today;
    if (doneOn > today) throw new AppError('VALIDATION_FAILED', 400, '완료한 날은 오늘 이후일 수 없습니다');
    const financeOn = input.cost ? await this.modules.isEnabled(member.workspaceId, 'finance') : false;
    if (input.cost && !financeOn) throw new AppError('MODULE_DISABLED', 409, '비용을 기록하려면 재정 모듈을 켜세요');

    return this.prisma.$transaction(async (tx) => {
      const rule = await tx.maintenanceRule.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!rule) throw Errors.notFound('유지보수 항목');
      if (rule.archivedAt) throw new AppError('VALIDATION_FAILED', 400, '보관된 항목은 완료할 수 없습니다');
      const nextDueOn = nextMaintenanceDue(rule.basis, rule.intervalUnit, rule.intervalCount, fromDbDate(rule.nextDueOn), doneOn);
      const lastDoneOn = rule.lastDoneOn && fromDbDate(rule.lastDoneOn) > doneOn ? fromDbDate(rule.lastDoneOn) : doneOn;
      const changed = await tx.maintenanceRule.updateMany({
        where: { id, version: input.version },
        data: { nextDueOn: toDbDate(nextDueOn), lastDoneOn: toDbDate(lastDoneOn), version: { increment: 1 } },
      });
      if (changed.count === 0) {
        throw new AppError('VERSION_CONFLICT', 409, '다른 사람이 먼저 완료했거나 수정했습니다. 새로고침 후 확인하세요');
      }
      const history = await tx.maintenanceHistory.create({
        data: { workspaceId: member.workspaceId, ruleId: id, doneOn: toDbDate(doneOn), note: input.note ?? null, doneById: member.userId },
      });
      let transactionId: string | null = null;
      if (input.cost) {
        const { currency } = await this.workspaces.getSettings(member.workspaceId, tx);
        transactionId = await this.finance.createFromSource(tx, {
          workspaceId: member.workspaceId,
          actorId: member.userId,
          kind: 'EXPENSE',
          amount: input.cost,
          occurredOn: doneOn,
          memo: rule.name,
          sourceType: 'maintenance',
          sourceId: history.id,
        });
        await tx.maintenanceHistory.update({ where: { id: history.id }, data: { cost: BigInt(input.cost), currency, transactionId } });
      }
      await this.audit.record(tx, {
        action: AuditActions.MAINTENANCE_COMPLETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'maintenance_rule',
        entityId: id,
        metadata: { name: rule.name, doneOn, nextDueOn },
      });
      await this.events.publish(
        tx,
        member.workspaceId,
        'maintenance.completed',
        { type: 'maintenance_rule', id },
        { ruleId: id, name: rule.name, historyId: history.id, doneOn, nextDueOn, cost: input.cost ?? null, transactionId },
        { actor: { type: 'user', id: member.userId } },
      );
      const updated = await tx.maintenanceRule.findUniqueOrThrow({ where: { id } });
      return (await this.toDtos(tx, member.workspaceId, [updated], today))[0]!;
    });
  }

  /** 삭제: 완료 기록도 함께 지운다. 비용으로 만든 재정 지출은 실제 지출이므로 남긴다 */
  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.maintenanceRule.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('유지보수 항목');
      await tx.maintenanceRule.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.MAINTENANCE_RULE_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'maintenance_rule',
        entityId: id,
        metadata: { name: existing.name },
      });
      await this.events.publish(tx, member.workspaceId, 'maintenance_rule.deleted', { type: 'maintenance_rule', id }, { ruleId: id }, {
        actor: { type: 'user', id: member.userId },
      });
    });
  }

  /* ───────── 다른 모듈용 공개 메서드 ───────── */

  /** 일정 화면: 구간 안 다음 예정일 (지난 예정일은 오늘 칸에 '지남'으로) */
  async agenda(workspaceId: string, from: string, to: string): Promise<AgendaEntryDto[]> {
    const today = await this.today(workspaceId);
    const rows = await this.prisma.maintenanceRule.findMany({ where: { workspaceId, archivedAt: null, nextDueOn: { lte: toDbDate(to) } }, take: 500 });
    const out: AgendaEntryDto[] = [];
    for (const r of rows) {
      const due = fromDbDate(r.nextDueOn);
      const overdue = due < today;
      const shownOn = overdue ? today : due;
      if (shownOn < from || shownOn > to) continue;
      out.push({
        key: `maintenance:${r.id}`,
        source: 'maintenance',
        id: r.id,
        title: r.name,
        startsOn: shownOn,
        endsOn: shownOn,
        startTime: null,
        endTime: null,
        detail: overdue ? `${daysBetween(due, today)}일 지남` : `${r.intervalCount}${INTERVAL_UNIT_LABEL[r.intervalUnit]}마다`,
        done: false,
      });
    }
    return out;
  }

  async upcoming(workspaceId: string, days: number): Promise<MaintenanceRuleDto[]> {
    const today = await this.today(workspaceId);
    const rows = await this.prisma.maintenanceRule.findMany({
      where: { workspaceId, archivedAt: null, nextDueOn: { lte: toDbDate(addInterval(today, 'DAY', days)) } },
      orderBy: { nextDueOn: 'asc' },
      take: 20,
    });
    return this.toDtos(this.prisma, workspaceId, rows, today);
  }

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, Omit<EntitySummary, 'type' | 'available'>>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.maintenanceRule.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, name: true, nextDueOn: true } });
    return new Map(rows.map((r) => [r.id, { id: r.id, title: r.name, subtitle: `다음 ${fromDbDate(r.nextDueOn)}` }]));
  }

  async search(workspaceId: string, q: string, limit: number): Promise<Omit<EntitySummary, 'type' | 'available'>[]> {
    const rows = await this.prisma.maintenanceRule.findMany({
      where: { workspaceId, OR: [{ name: { contains: q, mode: 'insensitive' } }, { notes: { contains: q, mode: 'insensitive' } }] },
      orderBy: { nextDueOn: 'asc' },
      take: limit,
      select: { id: true, name: true, nextDueOn: true },
    });
    return rows.map((r) => ({ id: r.id, title: r.name, subtitle: `다음 ${fromDbDate(r.nextDueOn)}` }));
  }
}
