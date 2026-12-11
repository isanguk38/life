import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import {
  AUTOMATION_ACTION_TIMEOUT_MS,
  AUTOMATION_MAX_ATTEMPTS,
  AUTOMATION_MAX_CHAIN_DEPTH,
  AUTOMATION_RUNS_PER_HOUR,
  AutomationAction,
  automationBackoffMs,
  AutomationDefinition,
  automationDefinitionSchema,
  AutomationTriggerEvents,
  evaluateCondition,
  hasRole,
  nextScheduleSlot,
  resolveActions,
  SkipReason,
  triggerEventMeta,
  zonedDateTime,
} from '@life-os/contracts';
import type { AutomationRule, Prisma } from '@life-os/database';
import { AppError } from '../../common/app-error';
import { DomainEvent, EventsService } from '../../core/events/events.service';
import { OutboxProcessor } from '../../core/events/outbox.processor';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { SchedulerService } from '../../core/scheduler/scheduler.service';
import { PollingLoop } from '../../core/worker/polling-loop';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { env } from '../../infrastructure/env';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { AutomationActions } from './automation.actions';

interface RunTrigger {
  triggerType: 'EVENT' | 'SCHEDULE' | 'MANUAL';
  triggerKey: string;
  eventId?: string;
  correlationId?: string;
  context: Record<string, unknown>;
  forceSkip?: SkipReason;
}

interface ClaimedRun {
  id: string;
  workspace_id: string;
  rule_id: string;
  attempts: number;
}

/** 실행 중(RUNNING)으로 이 시간 넘게 멈춘 실행은 프로세스가 죽은 것으로 보고 다시 가져간다 */
const STALE_RUN_SECONDS = 300;

export function parseDefinition(rule: Pick<AutomationRule, 'definition'>): AutomationDefinition | null {
  const parsed = automationDefinitionSchema.safeParse(rule.definition);
  return parsed.success ? parsed.data : null;
}

/**
 * 자동화 엔진 (automation_runs, automation_run_steps 소유).
 * - Trigger Matcher: 이벤트 Consumer(`automation.trigger`) + 스케줄러 주기 작업(`automation.schedule`)이 조건을 평가해 실행(run)을 만든다.
 *   (rule_id, trigger_key) unique → 같은 이벤트·같은 회차로는 한 번만 만든다.
 * - Runner: PENDING 실행을 SKIP LOCKED로 가져와 단계(액션)를 차례로 실행한다. 단계마다 별도 트랜잭션에서 액션 + 성공 기록을 함께 커밋하므로
 *   실패 후 재시도해도 성공한 단계는 다시 실행하지 않는다. 일시적 오류는 백오프 재시도, 4xx 오류(모듈 꺼짐 등)는 바로 실패.
 * - 안전장치: 실행 직전 작성자의 현재 역할 확인, 규칙당 시간당 실행 한도, 자동화 연쇄 깊이·같은 correlation 재실행 차단, 액션당 DB 시간 제한.
 */
@Injectable()
export class AutomationEngine implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AutomationEngine.name);
  private readonly loop = new PollingLoop(this.logger, '자동화 실행', () => env().WORKER_POLL_MS, () => this.drain());

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxProcessor,
    private readonly events: EventsService,
    private readonly scheduler: SchedulerService,
    private readonly modules: ModuleRegistryService,
    private readonly workspaces: WorkspacesService,
    private readonly actions: AutomationActions,
  ) {}

  onModuleInit(): void {
    this.outbox.register({ name: 'automation.trigger', handles: AutomationTriggerEvents, handle: (tx, event) => this.onEvent(tx, event) });
    this.scheduler.registerPeriodic({ name: 'automation.schedule', run: (now) => this.runDueSchedules(now) });
  }

  onApplicationBootstrap(): void {
    if (env().BACKGROUND_WORKER === 'inline') this.loop.start();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.loop.stop();
  }

  private async today(db: Tx | PrismaService, workspaceId: string, now = new Date()): Promise<string> {
    const { timezone } = await this.workspaces.getSettings(workspaceId, db);
    return zonedDateTime(timezone, now).date;
  }

  /* ───────────── Trigger Matcher ───────────── */

  private async onEvent(tx: Tx, event: DomainEvent): Promise<void> {
    if (!(await this.modules.isEnabled(event.workspaceId, 'automation', tx))) return;
    const rules = await tx.automationRule.findMany({ where: { workspaceId: event.workspaceId, triggerType: 'EVENT', triggerEvent: event.type, enabled: true } });
    if (!rules.length) return;
    const context = { ...(event.payload as Record<string, unknown>), today: await this.today(tx, event.workspaceId) };
    const fromAutomation = event.actor.type === 'automation';
    const depth = fromAutomation ? await this.events.causationDepth(tx, event.causationId, AUTOMATION_MAX_CHAIN_DEPTH) : 0;
    for (const rule of rules) {
      const def = parseDefinition(rule);
      if (!def) {
        this.logger.warn(`규칙 정의를 읽을 수 없음 ${rule.id}`);
        continue;
      }
      if (!evaluateCondition(def.condition, context)) continue;
      // 자동화가 낸 이벤트: 같은 사용자 행동(correlation)에서 이 규칙이 이미 돌았거나 연쇄가 너무 깊으면 멈춘다
      const loop =
        fromAutomation &&
        (depth >= AUTOMATION_MAX_CHAIN_DEPTH || (await tx.automationRun.count({ where: { ruleId: rule.id, correlationId: event.correlationId } })) > 0);
      await this.createRun(tx, rule, def, {
        triggerType: 'EVENT',
        triggerKey: `event:${event.id}`,
        eventId: event.id,
        correlationId: event.correlationId,
        context,
        forceSkip: loop ? 'loop_detected' : undefined,
      });
    }
  }

  /** 정해진 시간 규칙: 실행 시각이 된 규칙을 SKIP LOCKED로 잡고 다음 시각으로 넘긴 뒤 실행을 만든다 (놓친 회차는 한 번만 실행) */
  async runDueSchedules(now: Date = new Date()): Promise<number> {
    let created = 0;
    for (let batch = 0; batch < 10; batch++) {
      const n = await this.prisma.$transaction(async (tx) => {
        const due = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM automation_rules
          WHERE trigger_type = 'SCHEDULE' AND enabled = true AND next_run_at <= ${now}
          ORDER BY next_run_at
          LIMIT 20
          FOR UPDATE SKIP LOCKED`;
        for (const { id } of due) {
          const rule = await tx.automationRule.findUniqueOrThrow({ where: { id } });
          const def = parseDefinition(rule);
          if (!def || def.trigger.type !== 'schedule') {
            await tx.automationRule.update({ where: { id }, data: { nextRunAt: null } });
            continue;
          }
          const { timezone } = await this.workspaces.getSettings(rule.workspaceId, tx);
          const slot = rule.nextRunAt!;
          await tx.automationRule.update({ where: { id }, data: { nextRunAt: nextScheduleSlot(def.trigger.schedule, timezone, now) } });
          if (!(await this.modules.isEnabled(rule.workspaceId, 'automation', tx))) continue;
          const runId = await this.createRun(tx, rule, def, {
            triggerType: 'SCHEDULE',
            triggerKey: `schedule:${slot.toISOString()}`,
            context: { today: zonedDateTime(timezone, slot).date },
          });
          if (runId) created++;
        }
        return due.length;
      });
      if (n < 20) break;
    }
    return created;
  }

  /** 직접 실행 (API) */
  async createManualRun(tx: Tx, rule: AutomationRule, def: AutomationDefinition): Promise<string> {
    const runId = await this.createRun(tx, rule, def, {
      triggerType: 'MANUAL',
      triggerKey: `manual:${randomUUID()}`,
      context: { today: await this.today(tx, rule.workspaceId) },
    });
    return runId!;
  }

  /**
   * 실행 + 단계 기록. 이미 같은 trigger_key로 만든 실행이 있으면 null.
   * 시간당 한도를 넘었거나 순환이면 단계 없이 SKIPPED로 남겨 이력에서 이유를 볼 수 있게 한다.
   */
  private async createRun(tx: Tx, rule: AutomationRule, def: AutomationDefinition, t: RunTrigger): Promise<string | null> {
    let skip = t.forceSkip ?? null;
    if (!skip) {
      const recent = await tx.automationRun.count({
        where: { ruleId: rule.id, status: { not: 'SKIPPED' }, createdAt: { gte: new Date(Date.now() - 3600_000) } },
      });
      if (recent >= AUTOMATION_RUNS_PER_HOUR) skip = 'rate_limited';
    }
    const id = randomUUID();
    const inserted = await tx.automationRun.createMany({
      data: [
        {
          id,
          workspaceId: rule.workspaceId,
          ruleId: rule.id,
          ruleName: rule.name,
          triggerType: t.triggerType,
          triggerKey: t.triggerKey,
          eventId: t.eventId ?? null,
          correlationId: t.correlationId ?? null,
          context: t.context as Prisma.InputJsonValue,
          status: skip ? 'SKIPPED' : 'PENDING',
          skipReason: skip,
          finishedAt: skip ? new Date() : null,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return null;
    if (!skip) {
      const steps = resolveActions(def, t.context);
      await tx.automationRunStep.createMany({
        data: steps.map((a, position) => ({ runId: id, position, actionType: a.type, params: a.params as Prisma.InputJsonValue })),
      });
    }
    return id;
  }

  /* ───────────── Runner ───────────── */

  /** 지금 실행할 수 있는 자동화를 모두 실행한다. 실행한 수를 돌려준다 (테스트에서 직접 호출) */
  async drain(maxBatches = 20): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const rows = await this.prisma.$queryRaw<ClaimedRun[]>`
        UPDATE automation_runs SET status = 'RUNNING', locked_at = now()
        WHERE id IN (
          SELECT id FROM automation_runs
          WHERE (status = 'PENDING' AND next_attempt_at <= now())
             OR (status = 'RUNNING' AND locked_at < now() - make_interval(secs => ${STALE_RUN_SECONDS}))
          ORDER BY created_at
          LIMIT 10
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, workspace_id, rule_id, attempts`;
      for (const row of rows) await this.execute(row);
      total += rows.length;
      if (rows.length < 10) break;
    }
    return total;
  }

  private async finish(runId: string, data: Prisma.AutomationRunUpdateManyMutationInput): Promise<void> {
    await this.prisma.automationRun.updateMany({ where: { id: runId, status: 'RUNNING' }, data: { lockedAt: null, ...data } });
  }

  private async skip(runId: string, reason: SkipReason): Promise<void> {
    await this.finish(runId, { status: 'SKIPPED', skipReason: reason, finishedAt: new Date() });
  }

  private async execute(row: ClaimedRun): Promise<void> {
    const run = await this.prisma.automationRun.findUnique({ where: { id: row.id }, include: { rule: true, steps: { orderBy: { position: 'asc' } } } });
    if (!run) return;
    const { rule } = run;
    // 실행 직전 다시 확인: 모듈·규칙 상태와 작성자의 현재 권한 (역할 변경 즉시 반영)
    if (!(await this.modules.isEnabled(run.workspaceId, 'automation'))) return this.skip(run.id, 'module_disabled');
    if (!rule.enabled) return this.skip(run.id, 'rule_disabled');
    const owner = rule.ownerId
      ? await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: run.workspaceId, userId: rule.ownerId } }, select: { role: true } })
      : null;
    if (!owner || !hasRole(owner.role, 'MEMBER')) return this.skip(run.id, 'owner_forbidden');

    const def = parseDefinition(rule);
    const meta = def?.trigger.type === 'event' ? triggerEventMeta(def.trigger.event) : undefined;
    const context = (run.context ?? {}) as Record<string, unknown>;
    const today = typeof context.today === 'string' ? context.today : await this.today(this.prisma, run.workspaceId);
    const causedBy = run.eventId && run.correlationId ? { id: run.eventId, correlationId: run.correlationId } : undefined;

    for (const step of run.steps) {
      if (step.status === 'SUCCEEDED') continue;
      try {
        await this.prisma.$transaction(
          async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${Number(AUTOMATION_ACTION_TIMEOUT_MS)}`);
            const result = await this.actions.execute(
              tx,
              { workspaceId: run.workspaceId, runId: run.id, stepId: step.id, ruleName: run.ruleName, ownerId: rule.ownerId!, context, today, link: meta?.link ?? null, causedBy },
              { type: step.actionType, params: step.params } as AutomationAction,
            );
            const done = await tx.automationRunStep.updateMany({
              where: { id: step.id, status: { not: 'SUCCEEDED' } },
              data: { status: 'SUCCEEDED', result: result as Prisma.InputJsonValue, error: null, attempts: { increment: 1 }, finishedAt: new Date() },
            });
            if (done.count === 0) throw new Error('이미 처리된 단계입니다');
          },
          { timeout: AUTOMATION_ACTION_TIMEOUT_MS * 2 },
        );
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
        const permanent = error instanceof AppError && error.status < 500;
        const attempts = row.attempts + 1;
        await this.prisma.automationRunStep.update({ where: { id: step.id }, data: { status: 'FAILED', error: message, attempts: { increment: 1 } } });
        if (!permanent && attempts < AUTOMATION_MAX_ATTEMPTS) {
          await this.finish(run.id, { status: 'PENDING', attempts, lastError: message, nextAttemptAt: new Date(Date.now() + automationBackoffMs(attempts)) });
        } else {
          await this.finish(run.id, { status: 'FAILED', attempts, lastError: message, finishedAt: new Date() });
        }
        this.logger.warn(`자동화 실행 실패 ${run.ruleName} (${run.id}) 단계 ${step.position}: ${message}`);
        return;
      }
    }
    await this.finish(run.id, { status: 'SUCCEEDED', lastError: null, finishedAt: new Date() });
  }
}
