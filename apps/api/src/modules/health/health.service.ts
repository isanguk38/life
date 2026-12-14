import { Injectable } from '@nestjs/common';
import {
  addDays,
  createHealthRecordSchema,
  HealthMetric,
  HealthMetrics,
  healthDailySeries,
  healthRecordQuerySchema,
  HealthRecordDto,
  healthSummaryQuerySchema,
  HealthSummaryDto,
  summarizeHealthMetric,
  todayIn,
  updateHealthRecordSchema,
} from '@life-os/contracts';
import type { HealthRecord, Prisma } from '@life-os/database';
import { z } from 'zod';
import { Errors } from '../../common/app-error';
import { assertWorkspaceMember, memberNames } from '../../common/members';
import { WorkspaceMemberContext } from '../../common/request-context';
import { fromDbDate, toDbDate } from '../../common/values';
import { WorkspacesService } from '../../core/workspace/workspaces.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';

/**
 * 건강 기록 (health_records 소유).
 * 개인 정보라서: 기록은 기록한 사람만 보고 고친다. shared=true인 기록만 같은 공간 멤버가 본다 (역할과 무관, OWNER도 같음).
 * 활동 피드·통합 검색·Life Graph·실시간 신호에 넣지 않는다 (감사 로그를 남기지 않는 이유).
 */
@Injectable()
export class HealthLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService): 건강 기록은 요청한 사람 본인 것만 */
  async exportData(db: Tx, workspaceId: string, userId: string): Promise<Record<string, unknown[]>> {
    return {
      health_records: await db.healthRecord.findMany({ where: { workspaceId, userId } }),
    };
  }

  /** 볼 수 있는 기록 조건: 내 것 전부, 남의 것은 공유한 것만 */
  private async visibleWhere(member: WorkspaceMemberContext, userId: string | undefined): Promise<{ where: Prisma.HealthRecordWhereInput; sharedOnly: boolean; targetId: string }> {
    const targetId = userId ?? member.userId;
    if (targetId === member.userId) return { where: { workspaceId: member.workspaceId, userId: targetId }, sharedOnly: false, targetId };
    // 다른 사람: 같은 공간 멤버인지 확인 (아니면 400 — 존재 여부를 기록 개수로 흘리지 않도록 같은 응답)
    await assertWorkspaceMember(this.prisma, member.workspaceId, targetId);
    return { where: { workspaceId: member.workspaceId, userId: targetId, shared: true }, sharedOnly: true, targetId };
  }

  private toDtos(rows: HealthRecord[], names: Map<string, string>, me: string): HealthRecordDto[] {
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      userName: names.get(r.userId) ?? null,
      metric: r.metric,
      value: r.value,
      recordedOn: fromDbDate(r.recordedOn),
      activity: r.activity,
      note: r.note,
      shared: r.shared,
      mine: r.userId === me,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async list(member: WorkspaceMemberContext, q: z.output<typeof healthRecordQuerySchema>): Promise<HealthRecordDto[]> {
    const { where } = await this.visibleWhere(member, q.userId);
    const rows = await this.prisma.healthRecord.findMany({
      where: {
        ...where,
        ...(q.metric ? { metric: q.metric } : {}),
        ...(q.from || q.to ? { recordedOn: { ...(q.from ? { gte: toDbDate(q.from) } : {}), ...(q.to ? { lte: toDbDate(q.to) } : {}) } } : {}),
      },
      orderBy: [{ recordedOn: 'desc' }, { createdAt: 'desc' }],
      take: q.limit,
    });
    const names = await memberNames(this.prisma, member.workspaceId, rows.map((r) => r.userId));
    return this.toDtos(rows, names, member.userId);
  }

  async summary(member: WorkspaceMemberContext, q: z.output<typeof healthSummaryQuerySchema>): Promise<HealthSummaryDto> {
    const { where, sharedOnly, targetId } = await this.visibleWhere(member, q.userId);
    const { timezone } = await this.workspaces.getSettings(member.workspaceId);
    const to = todayIn(timezone);
    const from = addDays(to, -(q.days - 1));
    const rows = await this.prisma.healthRecord.findMany({
      where: { ...where, recordedOn: { gte: toDbDate(from), lte: toDbDate(to) } },
      select: { metric: true, value: true, recordedOn: true, createdAt: true },
      orderBy: { recordedOn: 'asc' },
    });
    const byMetric = new Map<HealthMetric, { value: number; recordedOn: string; createdAt: string }[]>();
    for (const r of rows) {
      const list = byMetric.get(r.metric) ?? [];
      list.push({ value: r.value, recordedOn: fromDbDate(r.recordedOn), createdAt: r.createdAt.toISOString() });
      byMetric.set(r.metric, list);
    }
    const names = await memberNames(this.prisma, member.workspaceId, [targetId]);
    return {
      userId: targetId,
      userName: names.get(targetId) ?? null,
      from,
      to,
      sharedOnly,
      metrics: HealthMetrics.map((m) => summarizeHealthMetric(m, healthDailySeries(m, byMetric.get(m) ?? []))),
    };
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createHealthRecordSchema>): Promise<HealthRecordDto> {
    const created = await this.prisma.healthRecord.create({
      data: {
        workspaceId: member.workspaceId,
        userId: member.userId,
        metric: input.metric,
        value: input.value,
        recordedOn: toDbDate(input.recordedOn),
        activity: input.activity ?? null,
        note: input.note ?? null,
        shared: input.shared,
      },
    });
    const names = await memberNames(this.prisma, member.workspaceId, [member.userId]);
    return this.toDtos([created], names, member.userId)[0]!;
  }

  /** 내 기록만 고칠 수 있다. 남의 기록은 공유됐어도 404 (있는지 알려 주지 않음) */
  async update(member: WorkspaceMemberContext, id: string, input: z.output<typeof updateHealthRecordSchema>): Promise<HealthRecordDto> {
    const changed = await this.prisma.healthRecord.updateMany({
      where: { id, workspaceId: member.workspaceId, userId: member.userId },
      data: { shared: input.shared, note: input.note === undefined ? undefined : input.note },
    });
    if (changed.count === 0) throw Errors.notFound('건강 기록');
    const row = await this.prisma.healthRecord.findUniqueOrThrow({ where: { id } });
    const names = await memberNames(this.prisma, member.workspaceId, [member.userId]);
    return this.toDtos([row], names, member.userId)[0]!;
  }

  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    const r = await this.prisma.healthRecord.deleteMany({ where: { id, workspaceId: member.workspaceId, userId: member.userId } });
    if (r.count === 0) throw Errors.notFound('건강 기록');
  }

  /** 공유하는 멤버 목록 (다른 사람 기록 보기 선택지) */
  async sharers(member: WorkspaceMemberContext): Promise<{ userId: string; name: string }[]> {
    const rows = await this.prisma.healthRecord.findMany({
      where: { workspaceId: member.workspaceId, shared: true, userId: { not: member.userId } },
      distinct: ['userId'],
      select: { userId: true },
    });
    const names = await memberNames(this.prisma, member.workspaceId, rows.map((r) => r.userId));
    return rows.filter((r) => names.has(r.userId)).map((r) => ({ userId: r.userId, name: names.get(r.userId)! }));
  }
}
