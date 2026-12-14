import { Injectable } from '@nestjs/common';
import {
  AgendaEntryDto,
  AuditActions,
  CalendarEventDto,
  createCalendarEventSchema,
  EntitySummary,
  expandOccurrences,
  updateCalendarEventSchema,
  WorkspaceRole,
} from '@life-os/contracts';
import type { CalendarEvent } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { fromDbDate, toDbDate } from '../../common/values';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { MaintenanceService } from '../maintenance/maintenance.service';
import { SubscriptionService } from '../subscription/subscription.service';
import { DocumentsService } from '../documents/documents.service';
import { VehicleService } from '../vehicle/vehicle.service';
import { TasksService } from '../tasks/tasks.service';

const toDto = (e: CalendarEvent): CalendarEventDto => ({
  id: e.id,
  title: e.title,
  notes: e.notes,
  location: e.location,
  startsOn: fromDbDate(e.startsOn),
  endsOn: fromDbDate(e.endsOn),
  startTime: e.startTime,
  endTime: e.endTime,
  recurrence: e.recurrence,
  recurrenceUntil: fromDbDate(e.recurrenceUntil),
});

/**
 * 일정 (calendar_events 소유). 반복 일정은 한 행으로 저장하고 조회 구간에서 펼친다.
 * 일정 화면(agenda)은 켜져 있는 다른 모듈의 날짜(할 일 마감, 유지보수 예정, 구독 결제)를 그 모듈의 공개 메서드로 모아 보여준다.
 */
@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly modules: ModuleRegistryService,
    private readonly tasks: TasksService,
    private readonly maintenance: MaintenanceService,
    private readonly subscriptions: SubscriptionService,
    private readonly vehicles: VehicleService,
    private readonly documents: DocumentsService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      calendar_events: await db.calendarEvent.findMany({ where: { workspaceId } }),
    };
  }

  /** role: 요청한 멤버 역할. 그 멤버가 볼 수 있는 모듈(공개 범위)의 날짜만 모은다 */
  async agenda(workspaceId: string, from: string, to: string, role: WorkspaceRole = 'OWNER'): Promise<AgendaEntryDto[]> {
    const rows = await this.prisma.calendarEvent.findMany({
      where: {
        workspaceId,
        startsOn: { lte: toDbDate(to) },
        OR: [{ recurrence: 'NONE', endsOn: { gte: toDbDate(from) } }, { recurrence: { not: 'NONE' }, OR: [{ recurrenceUntil: null }, { recurrenceUntil: { gte: toDbDate(from) } }] }],
      },
      take: 1000,
    });
    const entries: AgendaEntryDto[] = [];
    for (const e of rows) {
      const dto = toDto(e);
      for (const o of expandOccurrences(dto, from, to)) {
        entries.push({
          key: `event:${e.id}:${o.startsOn}`,
          source: 'event',
          id: e.id,
          title: e.title,
          startsOn: o.startsOn,
          endsOn: o.endsOn,
          startTime: e.startTime,
          endTime: e.endTime,
          detail: e.location,
          done: false,
        });
      }
    }
    const visible = await this.modules.visibleSet(workspaceId, role);
    if (visible.has('tasks')) entries.push(...(await this.tasks.agenda(workspaceId, from, to)));
    if (visible.has('maintenance')) entries.push(...(await this.maintenance.agenda(workspaceId, from, to)));
    if (visible.has('subscription')) entries.push(...(await this.subscriptions.agenda(workspaceId, from, to)));
    if (visible.has('vehicle')) entries.push(...(await this.vehicles.agenda(workspaceId, from, to)));
    if (visible.has('documents')) entries.push(...(await this.documents.agenda(workspaceId, from, to)));
    return entries.sort(
      (a, b) => a.startsOn.localeCompare(b.startsOn) || (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.title.localeCompare(b.title, 'ko'),
    );
  }

  async get(workspaceId: string, id: string): Promise<CalendarEventDto> {
    const e = await this.prisma.calendarEvent.findFirst({ where: { id, workspaceId } });
    if (!e) throw Errors.notFound('일정');
    return toDto(e);
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createCalendarEventSchema>): Promise<CalendarEventDto> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.calendarEvent.create({
        data: {
          workspaceId: member.workspaceId,
          title: input.title,
          notes: input.notes ?? null,
          location: input.location ?? null,
          startsOn: toDbDate(input.startsOn),
          endsOn: toDbDate(input.endsOn ?? input.startsOn),
          startTime: input.startTime ?? null,
          endTime: input.startTime ? (input.endTime ?? null) : null,
          recurrence: input.recurrence,
          recurrenceUntil: input.recurrence !== 'NONE' && input.recurrenceUntil ? toDbDate(input.recurrenceUntil) : null,
          createdById: member.userId,
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.CALENDAR_EVENT_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'calendar_event',
        entityId: created.id,
        metadata: { name: created.title },
      });
      return toDto(created);
    });
  }

  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateCalendarEventSchema>): Promise<CalendarEventDto> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.calendarEvent.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('일정');
      const merged = {
        startsOn: input.startsOn ?? fromDbDate(existing.startsOn),
        endsOn: input.endsOn ?? (input.startsOn ? input.startsOn : fromDbDate(existing.endsOn)),
        startTime: input.startTime === undefined ? existing.startTime : input.startTime,
        endTime: input.endTime === undefined ? existing.endTime : input.endTime,
        recurrence: input.recurrence ?? existing.recurrence,
        recurrenceUntil: input.recurrenceUntil === undefined ? fromDbDate(existing.recurrenceUntil) : input.recurrenceUntil,
      };
      if (merged.endsOn < merged.startsOn) throw new AppError('VALIDATION_FAILED', 400, '끝 날짜가 시작 날짜보다 빠릅니다');
      if (merged.startTime && merged.endTime && merged.endsOn === merged.startsOn && merged.endTime < merged.startTime) {
        throw new AppError('VALIDATION_FAILED', 400, '끝 시각이 시작 시각보다 빠릅니다');
      }
      const updated = await tx.calendarEvent.update({
        where: { id },
        data: {
          title: input.title,
          notes: input.notes === undefined ? undefined : input.notes,
          location: input.location === undefined ? undefined : input.location,
          startsOn: toDbDate(merged.startsOn),
          endsOn: toDbDate(merged.endsOn),
          startTime: merged.startTime,
          endTime: merged.startTime ? merged.endTime : null,
          recurrence: merged.recurrence,
          recurrenceUntil: merged.recurrence !== 'NONE' && merged.recurrenceUntil ? toDbDate(merged.recurrenceUntil) : null,
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.CALENDAR_EVENT_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'calendar_event',
        entityId: id,
        metadata: { name: updated.title },
      });
      return toDto(updated);
    });
  }

  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.calendarEvent.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!existing) throw Errors.notFound('일정');
      await tx.calendarEvent.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.CALENDAR_EVENT_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'calendar_event',
        entityId: id,
        metadata: { name: existing.title },
      });
      await this.events.publish(tx, member.workspaceId, 'calendar_event.deleted', { type: 'calendar_event', id }, { eventId: id }, {
        actor: { type: 'user', id: member.userId },
      });
    });
  }

  /* ───────── Life Graph·통합 검색용 공개 메서드 ───────── */

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, Omit<EntitySummary, 'type' | 'available'>>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.calendarEvent.findMany({ where: { workspaceId, id: { in: ids } } });
    return new Map(rows.map((e) => [e.id, { id: e.id, title: e.title, subtitle: fromDbDate(e.startsOn) + (e.startTime ? ` ${e.startTime}` : '') }]));
  }

  async search(workspaceId: string, q: string, limit: number): Promise<Omit<EntitySummary, 'type' | 'available'>[]> {
    const rows = await this.prisma.calendarEvent.findMany({
      where: {
        workspaceId,
        OR: [{ title: { contains: q, mode: 'insensitive' } }, { location: { contains: q, mode: 'insensitive' } }, { notes: { contains: q, mode: 'insensitive' } }],
      },
      orderBy: { startsOn: 'desc' },
      take: limit,
    });
    return rows.map((e) => ({ id: e.id, title: e.title, subtitle: fromDbDate(e.startsOn) + (e.location ? ` · ${e.location}` : '') }));
  }
}
