import { Injectable } from '@nestjs/common';
import {
  canViewModule,
  WorkspaceRole,
  AUTOMATION_ACTIONS,
  AuditActions,
  AutomationDefinition,
  AutomationDryRunDto,
  AutomationRuleDto,
  AutomationRunDetailDto,
  AutomationRunDto,
  AutomationRunStepDto,
  createAutomationSchema,
  evaluateCondition,
  MODULES_BY_KEY,
  ModuleKey,
  nextScheduleSlot,
  resolveActions,
  SkipReason,
  triggerEventMeta,
  updateAutomationSchema,
  zonedDateTime,
} from '@life-os/contracts';
import type { AutomationRule, AutomationRun, AutomationRunStep, Prisma } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { memberNames } from '../../common/members';
import { WorkspaceMemberContext } from '../../common/request-context';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { isUniqueViolation, PrismaService, Tx } from '../../infrastructure/prisma.service';
import { AutomationEngine, parseDefinition } from './automation.engine';

const TRIGGER_LABEL: Record<AutomationRun['triggerType'], string> = { EVENT: '이벤트', SCHEDULE: '정해진 시간', MANUAL: '직접 실행' };

/**
 * 자동화 규칙 관리 (automation_rules 소유) + Dry Run + 실행 이력 조회·재시도.
 * 규칙은 마지막으로 저장한 사람(owner)의 권한으로 실행된다 — 저장할 때 owner를 저장한 사람으로 바꾼다.
 */
@Injectable()
export class AutomationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly modules: ModuleRegistryService,
    private readonly workspaces: WorkspacesService,
    private readonly engine: AutomationEngine,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      automation_rules: await db.automationRule.findMany({ where: { workspaceId } }),
    };
  }

  /** 지표용 (Phase 7): 최근 24시간 실행 수 (상태별, 전체 공간) */
  async runCountsLastDay(now = new Date()): Promise<Record<string, number>> {
    const rows = await this.prisma.automationRun.groupBy({ by: ['status'], where: { createdAt: { gte: new Date(now.getTime() - 86_400_000) } }, _count: { _all: true } });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  }

  /* ───────────── 규칙 ───────────── */

  private async toDtos(workspaceId: string, rules: AutomationRule[]): Promise<AutomationRuleDto[]> {
    const [names, lastRuns] = await Promise.all([
      memberNames(this.prisma, workspaceId, rules.map((r) => r.ownerId)),
      rules.length
        ? this.prisma.automationRun.findMany({
            where: { ruleId: { in: rules.map((r) => r.id) } },
            orderBy: { createdAt: 'desc' },
            distinct: ['ruleId'],
            select: { id: true, ruleId: true, status: true, createdAt: true },
          })
        : [],
    ]);
    const last = new Map(lastRuns.map((r) => [r.ruleId, r]));
    return rules.flatMap((r) => {
      const definition = parseDefinition(r);
      if (!definition) return [];
      const run = last.get(r.id);
      return [
        {
          id: r.id,
          name: r.name,
          enabled: r.enabled,
          definition,
          nextRunAt: r.enabled ? (r.nextRunAt?.toISOString() ?? null) : null,
          ownerId: r.ownerId,
          ownerName: r.ownerId ? (names.get(r.ownerId) ?? null) : null,
          version: r.version,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
          lastRun: run ? { id: run.id, status: run.status, createdAt: run.createdAt.toISOString() } : null,
        },
      ];
    });
  }

  async list(workspaceId: string): Promise<AutomationRuleDto[]> {
    const rules = await this.prisma.automationRule.findMany({ where: { workspaceId }, orderBy: [{ createdAt: 'asc' }] });
    return this.toDtos(workspaceId, rules);
  }

  private async one(workspaceId: string, id: string): Promise<AutomationRuleDto> {
    const rule = await this.prisma.automationRule.findFirst({ where: { id, workspaceId } });
    if (!rule) throw Errors.notFound('자동화 규칙');
    return (await this.toDtos(workspaceId, [rule]))[0]!;
  }

  /**
   * 트리거 이벤트를 내는 모듈과 액션 대상 모듈이 켜져 있어야 저장할 수 있다.
   * 저장하는 사람이 볼 수 없는 모듈(공개 범위, Phase 5)은 규칙에 쓸 수 없다 (알림으로 내용이 새는 것을 막는다)
   */
  private async assertModulesEnabled(db: Tx | PrismaService, workspaceId: string, def: AutomationDefinition, role: WorkspaceRole): Promise<void> {
    const needed = new Set<ModuleKey>();
    if (def.trigger.type === 'event') needed.add(triggerEventMeta(def.trigger.event)!.module);
    for (const a of def.actions) needed.add(AUTOMATION_ACTIONS[a.type].module);
    for (const key of needed) {
      const access = await this.modules.access(workspaceId, key, db);
      if (!access.enabled) {
        throw new AppError('MODULE_DISABLED', 409, `이 규칙을 쓰려면 ${MODULES_BY_KEY[key].name} 모듈을 먼저 켜세요`, { moduleKey: key });
      }
      if (!canViewModule(role, access.minRole)) {
        throw new AppError('MODULE_RESTRICTED', 403, `${MODULES_BY_KEY[key].name} 모듈을 볼 수 없어 이 규칙을 저장할 수 없습니다`, { moduleKey: key });
      }
    }
  }

  private async scheduleFields(db: Tx | PrismaService, workspaceId: string, def: AutomationDefinition) {
    if (def.trigger.type !== 'schedule') return { triggerType: def.trigger.type === 'event' ? ('EVENT' as const) : ('MANUAL' as const), triggerEvent: def.trigger.type === 'event' ? def.trigger.event : null, nextRunAt: null };
    const { timezone } = await this.workspaces.getSettings(workspaceId, db);
    return { triggerType: 'SCHEDULE' as const, triggerEvent: null, nextRunAt: nextScheduleSlot(def.trigger.schedule, timezone, new Date()) };
  }

  private duplicateName(error: unknown): never {
    if (isUniqueViolation(error)) throw new AppError('DUPLICATE_NAME', 409, '같은 이름의 규칙이 있습니다');
    throw error;
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createAutomationSchema>): Promise<AutomationRuleDto> {
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        await this.assertModulesEnabled(tx, member.workspaceId, input.definition, member.role);
        const created = await tx.automationRule.create({
          data: {
            workspaceId: member.workspaceId,
            name: input.name,
            enabled: input.enabled,
            definition: input.definition as Prisma.InputJsonValue,
            ownerId: member.userId,
            ...(await this.scheduleFields(tx, member.workspaceId, input.definition)),
          },
        });
        await this.audit.record(tx, {
          action: AuditActions.AUTOMATION_CREATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'automation_rule',
          entityId: created.id,
          metadata: { name: created.name },
        });
        return created.id;
      });
    } catch (e) {
      this.duplicateName(e);
    }
    return this.one(member.workspaceId, id);
  }

  /** 수정: version 조건부 갱신 → 동시에 고치면 한쪽은 409. 저장한 사람이 새 owner가 된다 */
  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateAutomationSchema>): Promise<AutomationRuleDto> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const rule = await tx.automationRule.findFirst({ where: { id, workspaceId: member.workspaceId } });
        if (!rule) throw Errors.notFound('자동화 규칙');
        const def = input.definition ?? parseDefinition(rule);
        if (!def) throw new AppError('VALIDATION_FAILED', 400, '규칙 정의를 다시 저장하세요');
        const enabled = input.enabled ?? rule.enabled;
        if (input.definition || (enabled && !rule.enabled)) await this.assertModulesEnabled(tx, member.workspaceId, def, member.role);
        // 정의를 바꾸거나 다시 켜면 다음 실행 시각을 지금 기준으로 다시 계산 (꺼져 있던 동안 놓친 회차는 실행하지 않음)
        const reschedule = Boolean(input.definition) || (enabled && !rule.enabled);
        const changed = await tx.automationRule.updateMany({
          where: { id, version: input.version },
          data: {
            name: input.name,
            enabled,
            ownerId: member.userId,
            version: { increment: 1 },
            ...(input.definition ? { definition: input.definition as Prisma.InputJsonValue } : {}),
            ...(reschedule ? await this.scheduleFields(tx, member.workspaceId, def) : {}),
          },
        });
        if (changed.count === 0) throw new AppError('VERSION_CONFLICT', 409, '다른 사람이 먼저 수정했습니다. 새로고침 후 다시 저장하세요');
        await this.audit.record(tx, {
          action: AuditActions.AUTOMATION_UPDATED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'automation_rule',
          entityId: id,
          metadata: { name: input.name ?? rule.name, ...(input.enabled !== undefined && input.enabled !== rule.enabled ? { enabled: input.enabled } : {}) },
        });
      });
    } catch (e) {
      this.duplicateName(e);
    }
    return this.one(member.workspaceId, id);
  }

  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const rule = await tx.automationRule.findFirst({ where: { id, workspaceId: member.workspaceId }, select: { name: true } });
      if (!rule) throw Errors.notFound('자동화 규칙');
      await tx.automationRule.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.AUTOMATION_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'automation_rule',
        entityId: id,
        metadata: { name: rule.name },
      });
    });
  }

  /** 직접 실행 (직접 실행·정해진 시간 규칙만). 워커가 곧 실행한다 */
  async runNow(member: WorkspaceMemberContext, id: string): Promise<AutomationRunDto> {
    const runId = await this.prisma.$transaction(async (tx) => {
      const rule = await tx.automationRule.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!rule) throw Errors.notFound('자동화 규칙');
      const def = parseDefinition(rule);
      if (!def || def.trigger.type === 'event') throw new AppError('AUTOMATION_NOT_MANUAL', 400, '이벤트 규칙은 직접 실행할 수 없습니다. 미리 실행(Dry Run)으로 확인하세요');
      if (!rule.enabled) throw new AppError('VALIDATION_FAILED', 400, '규칙을 켠 뒤 실행하세요');
      const created = await this.engine.createManualRun(tx, rule, def);
      await this.audit.record(tx, {
        action: AuditActions.AUTOMATION_RUN_MANUAL,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'automation_rule',
        entityId: id,
        metadata: { name: rule.name },
      });
      return created;
    });
    return this.run(member.workspaceId, runId);
  }

  /* ───────────── Dry Run (쓰기 없음) ───────────── */

  async dryRun(workspaceId: string, def: AutomationDefinition, eventId?: string): Promise<AutomationDryRunDto> {
    const { timezone } = await this.workspaces.getSettings(workspaceId);
    const today = zonedDateTime(timezone, new Date()).date;
    let source: AutomationDryRunDto['source'] = 'none';
    let usedEventId: string | null = null;
    let payload: Record<string, unknown> = {};
    if (def.trigger.type === 'event') {
      const found = await this.events.findPayload(this.prisma, workspaceId, def.trigger.event, eventId);
      if (eventId && !found) throw Errors.notFound('이벤트');
      if (found) {
        source = 'event';
        usedEventId = found.id;
        payload = found.payload;
      } else {
        source = 'sample';
        payload = { ...triggerEventMeta(def.trigger.event)!.sample };
      }
    }
    const context = { ...payload, today };
    const matched = evaluateCondition(def.condition, context);
    const resolved = resolveActions(def, context);
    const actions = await Promise.all(
      resolved.map(async (a, position) => {
        const meta = AUTOMATION_ACTIONS[a.type];
        const available = await this.modules.isEnabled(workspaceId, meta.module);
        return {
          position,
          type: a.type,
          label: meta.label,
          params: a.params as Record<string, unknown>,
          available,
          unavailableReason: available ? null : `${MODULES_BY_KEY[meta.module].name} 모듈이 꺼져 있음`,
        };
      }),
    );
    return { matched, source, eventId: usedEventId, context, actions };
  }

  /* ───────────── 실행 이력 ───────────── */

  private runDto(r: AutomationRun): AutomationRunDto {
    return {
      id: r.id,
      ruleId: r.ruleId,
      ruleName: r.ruleName,
      triggerType: r.triggerType,
      triggerLabel: TRIGGER_LABEL[r.triggerType],
      status: r.status,
      skipReason: (r.skipReason as SkipReason | null) ?? null,
      attempts: r.attempts,
      lastError: r.lastError,
      createdAt: r.createdAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
    };
  }

  private stepDto(s: AutomationRunStep): AutomationRunStepDto {
    return {
      position: s.position,
      actionType: s.actionType as AutomationRunStepDto['actionType'],
      params: (s.params ?? {}) as Record<string, unknown>,
      status: s.status,
      result: (s.result ?? null) as Record<string, unknown> | null,
      error: s.error,
      attempts: s.attempts,
      finishedAt: s.finishedAt?.toISOString() ?? null,
    };
  }

  async runs(workspaceId: string, query: { ruleId?: string; status?: AutomationRun['status']; limit: number }): Promise<AutomationRunDto[]> {
    const rows = await this.prisma.automationRun.findMany({
      where: { workspaceId, ...(query.ruleId ? { ruleId: query.ruleId } : {}), ...(query.status ? { status: query.status } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return rows.map((r) => this.runDto(r));
  }

  async run(workspaceId: string, runId: string): Promise<AutomationRunDetailDto> {
    const r = await this.prisma.automationRun.findFirst({ where: { id: runId, workspaceId }, include: { steps: { orderBy: { position: 'asc' } } } });
    if (!r) throw Errors.notFound('자동화 실행');
    return { ...this.runDto(r), context: (r.context ?? {}) as Record<string, unknown>, steps: r.steps.map((s) => this.stepDto(s)) };
  }

  /** 실패한 실행 다시 시도: 실패한 단계부터 이어서 (성공한 단계는 다시 실행하지 않음) */
  async retry(member: WorkspaceMemberContext, runId: string): Promise<AutomationRunDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const run = await tx.automationRun.findFirst({ where: { id: runId, workspaceId: member.workspaceId }, select: { id: true, ruleId: true, ruleName: true } });
      if (!run) throw Errors.notFound('자동화 실행');
      const reset = await tx.automationRun.updateMany({
        where: { id: runId, status: 'FAILED' },
        data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), lastError: null, finishedAt: null, lockedAt: null },
      });
      if (reset.count === 0) throw new AppError('AUTOMATION_RUN_NOT_RETRYABLE', 409, '실패한 실행만 다시 시도할 수 있습니다');
      await tx.automationRunStep.updateMany({ where: { runId, status: 'FAILED' }, data: { status: 'PENDING', error: null } });
      await this.audit.record(tx, {
        action: AuditActions.AUTOMATION_RUN_RETRIED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'automation_rule',
        entityId: run.ruleId,
        metadata: { name: run.ruleName },
      });
    });
    return this.run(member.workspaceId, runId);
  }
}
