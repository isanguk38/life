import { Injectable } from '@nestjs/common';
import {
  AgendaEntryDto,
  AuditActions,
  CompleteTaskResultDto,
  createTaskSchema,
  EntitySummary,
  nextTaskDue,
  TaskDto,
  TaskQuery,
  todayIn,
  updateTaskSchema,
} from '@life-os/contracts';
import type { Prisma, Task } from '@life-os/database';
import { z } from 'zod';
import { Errors } from '../../common/app-error';
import { assertWorkspaceMember, memberNames } from '../../common/members';
import { WorkspaceMemberContext } from '../../common/request-context';
import { fromDbDate, toDbDate } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import type { DomainEvent } from '../../core/events/events.service';

/** 자동화 액션으로 할 일 만들기 (automation 모듈 전용) */
export interface AutomationTaskInput {
  workspaceId: string;
  title: string;
  dueOn: string | null;
  priority: 'LOW' | 'NORMAL' | 'HIGH';
  assigneeId: string | null;
  /** 규칙 실행 권한의 주인 (만든 사람으로 기록) */
  ownerId: string | null;
  ruleName: string;
  causedBy?: Pick<DomainEvent, 'id' | 'correlationId'>;
}

/**
 * 할 일 (tasks 테이블 소유).
 * 완료는 `UPDATE ... WHERE status = 'OPEN'` 조건부 갱신 → 동시에 두 번 눌러도 한 번만 완료되고,
 * 반복 할 일의 다음 할 일도 같은 트랜잭션에서 한 개만 생긴다 (previous_id unique로 한 번 더 보장).
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      tasks: await db.task.findMany({ where: { workspaceId } }),
    };
  }

  private async toDtos(db: Tx | PrismaService, workspaceId: string, rows: Task[]): Promise<TaskDto[]> {
    const names = await memberNames(db, workspaceId, rows.flatMap((t) => [t.assigneeId, t.completedById]));
    return rows.map((t) => ({
      id: t.id,
      title: t.title,
      notes: t.notes,
      dueOn: fromDbDate(t.dueOn),
      priority: t.priority,
      assigneeId: t.assigneeId,
      assigneeName: t.assigneeId ? (names.get(t.assigneeId) ?? null) : null,
      status: t.status,
      recurrence: t.recurrence,
      completedAt: t.completedAt?.toISOString() ?? null,
      completedByName: t.completedById ? (names.get(t.completedById) ?? null) : null,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  private async toDto(db: Tx | PrismaService, t: Task): Promise<TaskDto> {
    return (await this.toDtos(db, t.workspaceId, [t]))[0]!;
  }

  async list(member: WorkspaceMemberContext, query: TaskQuery): Promise<TaskDto[]> {
    const where: Prisma.TaskWhereInput = { workspaceId: member.workspaceId };
    if (query.assignee === 'me') where.assigneeId = member.userId;
    let orderBy: Prisma.TaskOrderByWithRelationInput[] = [{ dueOn: { sort: 'asc', nulls: 'last' } }, { priority: 'desc' }, { createdAt: 'asc' }];
    if (query.view === 'done') {
      where.status = 'DONE';
      orderBy = [{ completedAt: 'desc' }];
    } else {
      where.status = 'OPEN';
      if (query.view === 'today') {
        const { timezone } = await this.workspaces.getSettings(member.workspaceId);
        where.dueOn = { lte: toDbDate(todayIn(timezone)) };
      }
    }
    const rows = await this.prisma.task.findMany({ where, orderBy, take: query.view === 'done' ? 50 : 300 });
    return this.toDtos(this.prisma, member.workspaceId, rows);
  }

/**
   * 담당자별 할 일 분담 수치 (가족 화면, Phase 5). 담당자 없음은 키 null.
   * 이번 주 = 오늘부터 7일 (Workspace 시간대), 완료 = 최근 7일
   */
  async loadByAssignee(workspaceId: string): Promise<Map<string | null, { open: number; overdue: number; dueThisWeek: number; completedThisWeek: number }>> {
    const { timezone } = await this.workspaces.getSettings(workspaceId);
    const today = toDbDate(todayIn(timezone));
    const weekEnd = new Date(today.getTime() + 6 * 86_400_000);
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [open, overdue, dueSoon, done] = await Promise.all([
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { workspaceId, status: 'OPEN' }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { workspaceId, status: 'OPEN', dueOn: { lt: today } }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { workspaceId, status: 'OPEN', dueOn: { gte: today, lte: weekEnd } }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { workspaceId, status: 'DONE', completedAt: { gte: since } }, _count: { _all: true } }),
    ]);
    const out = new Map<string | null, { open: number; overdue: number; dueThisWeek: number; completedThisWeek: number }>();
    const row = (k: string | null) => {
      if (!out.has(k)) out.set(k, { open: 0, overdue: 0, dueThisWeek: 0, completedThisWeek: 0 });
      return out.get(k)!;
    };
    for (const r of open) row(r.assigneeId).open = r._count._all;
    for (const r of overdue) row(r.assigneeId).overdue = r._count._all;
    for (const r of dueSoon) row(r.assigneeId).dueThisWeek = r._count._all;
    for (const r of done) row(r.assigneeId).completedThisWeek = r._count._all;
    return out;
  }

  async get(workspaceId: string, id: string): Promise<TaskDto> {
    const t = await this.prisma.task.findFirst({ where: { id, workspaceId } });
    if (!t) throw Errors.notFound('할 일');
    return this.toDto(this.prisma, t);
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createTaskSchema>): Promise<TaskDto> {
    return this.prisma.$transaction(async (tx) => {
      if (input.assigneeId) await assertWorkspaceMember(tx, member.workspaceId, input.assigneeId);
      const created = await tx.task.create({
        data: {
          workspaceId: member.workspaceId,
          title: input.title,
          notes: input.notes ?? null,
          dueOn: input.dueOn ? toDbDate(input.dueOn) : null,
          priority: input.priority,
          assigneeId: input.assigneeId ?? null,
          recurrence: input.recurrence,
          createdById: member.userId,
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.TASK_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'task',
        entityId: created.id,
        metadata: { name: created.title },
      });
      await this.events.publish(tx, member.workspaceId, 'task.created', { type: 'task', id: created.id }, { taskId: created.id, title: created.title }, {
        actor: { type: 'user', id: member.userId },
      });
      return this.toDto(tx, created);
    });
  }

  /**
   * 자동화가 할 일을 만든다 (호출자 트랜잭션 안). 담당자는 실행 전에 멤버임을 확인한 사용자만 넘어온다.
   * 이벤트는 actor=automation + causedBy로 기록해 자동화 연쇄 깊이·순환을 추적할 수 있게 한다.
   */
  async createFromAutomation(tx: Tx, input: AutomationTaskInput): Promise<string> {
    if (input.assigneeId) await assertWorkspaceMember(tx, input.workspaceId, input.assigneeId);
    const created = await tx.task.create({
      data: {
        workspaceId: input.workspaceId,
        title: input.title,
        dueOn: input.dueOn ? toDbDate(input.dueOn) : null,
        priority: input.priority,
        assigneeId: input.assigneeId,
        recurrence: 'NONE',
        createdById: input.ownerId,
      },
    });
    await this.audit.record(tx, {
      action: AuditActions.TASK_CREATED,
      workspaceId: input.workspaceId,
      actorId: null,
      entityType: 'task',
      entityId: created.id,
      metadata: { name: created.title, automatic: true, rule: input.ruleName },
    });
    await this.events.publish(tx, input.workspaceId, 'task.created', { type: 'task', id: created.id }, { taskId: created.id, title: created.title }, {
      actor: { type: 'automation', id: null },
      causedBy: input.causedBy,
    });
    return created.id;
  }

  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateTaskSchema>): Promise<TaskDto> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.task.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('할 일');
      if (input.assigneeId) await assertWorkspaceMember(tx, member.workspaceId, input.assigneeId);
      const updated = await tx.task.update({
        where: { id },
        data: {
          title: input.title,
          notes: input.notes === undefined ? undefined : input.notes,
          dueOn: input.dueOn === undefined ? undefined : input.dueOn ? toDbDate(input.dueOn) : null,
          priority: input.priority,
          assigneeId: input.assigneeId === undefined ? undefined : input.assigneeId,
          recurrence: input.recurrence,
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.TASK_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'task',
        entityId: id,
        metadata: { name: updated.title },
      });
      return this.toDto(tx, updated);
    });
  }

  async complete(member: WorkspaceMemberContext, id: string): Promise<CompleteTaskResultDto> {
    const { timezone } = await this.workspaces.getSettings(member.workspaceId);
    const today = todayIn(timezone);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.task.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('할 일');
      const changed = await tx.task.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'DONE', completedAt: new Date(), completedById: member.userId },
      });
      const task = await tx.task.findUniqueOrThrow({ where: { id } });
      if (changed.count === 0) return { task: await this.toDto(tx, task), next: null, alreadyDone: true };

      let next: Task | null = null;
      const nextDue = nextTaskDue(fromDbDate(existing.dueOn), today, existing.recurrence);
      if (nextDue) {
        next = await tx.task.create({
          data: {
            workspaceId: existing.workspaceId,
            title: existing.title,
            notes: existing.notes,
            dueOn: toDbDate(nextDue),
            priority: existing.priority,
            assigneeId: existing.assigneeId,
            recurrence: existing.recurrence,
            previousId: existing.id,
            createdById: member.userId,
          },
        });
      }
      await this.audit.record(tx, {
        action: AuditActions.TASK_COMPLETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'task',
        entityId: id,
        metadata: { name: existing.title },
      });
      await this.events.publish(tx, member.workspaceId, 'task.completed', { type: 'task', id }, { taskId: id, title: existing.title, nextTaskId: next?.id ?? null }, {
        actor: { type: 'user', id: member.userId },
      });
      return { task: await this.toDto(tx, task), next: next ? await this.toDto(tx, next) : null, alreadyDone: false };
    });
  }

  /** 완료 취소. 반복으로 만든 다음 할 일은 그대로 둔다 (이미 손댔을 수 있으므로 사람이 정리) */
  async reopen(member: WorkspaceMemberContext, id: string): Promise<TaskDto> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.task.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('할 일');
      await tx.task.updateMany({ where: { id, status: 'DONE' }, data: { status: 'OPEN', completedAt: null, completedById: null } });
      await this.audit.record(tx, {
        action: AuditActions.TASK_REOPENED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'task',
        entityId: id,
        metadata: { name: existing.title },
      });
      return this.toDto(tx, await tx.task.findUniqueOrThrow({ where: { id } }));
    });
  }

  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.task.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('할 일');
      // 이 할 일에서 이어진 반복 할 일은 연결만 끊는다 (previous_id unique 유지)
      await tx.task.updateMany({ where: { previousId: id }, data: { previousId: null } });
      await tx.task.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.TASK_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'task',
        entityId: id,
        metadata: { name: existing.title },
      });
      await this.events.publish(tx, member.workspaceId, 'task.deleted', { type: 'task', id }, { taskId: id }, { actor: { type: 'user', id: member.userId } });
    });
  }

  /* ───────── 다른 모듈용 공개 메서드 (일정·Life Graph·검색) ───────── */

  /** 일정 화면: 구간 안에 마감인 미완료 할 일과 구간 안에 완료한 할 일 */
  async agenda(workspaceId: string, from: string, to: string): Promise<AgendaEntryDto[]> {
    const rows = await this.prisma.task.findMany({
      where: { workspaceId, dueOn: { gte: toDbDate(from), lte: toDbDate(to) } },
      orderBy: [{ dueOn: 'asc' }, { createdAt: 'asc' }],
      take: 500,
    });
    return rows.map((t) => {
      const due = fromDbDate(t.dueOn)!;
      return { key: `task:${t.id}`, source: 'task', id: t.id, title: t.title, startsOn: due, endsOn: due, startTime: null, endTime: null, detail: null, done: t.status === 'DONE' };
    });
  }

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, Omit<EntitySummary, 'type' | 'available'>>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.task.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, title: true, dueOn: true, status: true } });
    return new Map(
      rows.map((t) => [t.id, { id: t.id, title: t.title, subtitle: [t.status === 'DONE' ? '완료' : null, t.dueOn ? `마감 ${fromDbDate(t.dueOn)}` : null].filter(Boolean).join(' · ') || null }]),
    );
  }

  async search(workspaceId: string, q: string, limit: number): Promise<Omit<EntitySummary, 'type' | 'available'>[]> {
    const rows = await this.prisma.task.findMany({
      where: { workspaceId, OR: [{ title: { contains: q, mode: 'insensitive' } }, { notes: { contains: q, mode: 'insensitive' } }] },
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      take: limit,
      select: { id: true, title: true, dueOn: true, status: true },
    });
    return rows.map((t) => ({ id: t.id, title: t.title, subtitle: t.status === 'DONE' ? '완료' : t.dueOn ? `마감 ${fromDbDate(t.dueOn)}` : null }));
  }
}
