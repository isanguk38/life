import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  AuditActions,
  CreateLinkInput,
  ENTITY_DELETED_EVENTS,
  ENTITY_META,
  EntityLinkDto,
  EntityRef,
  EntitySummary,
  EntityType,
  EntityTypes,
  LinkRelation,
  ModuleKey,
  OutboxStatsDto,
  SearchHitDto,
  SearchResultDto,
  WorkspaceRole,
} from '@life-os/contracts';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { PrismaService } from '../../infrastructure/prisma.service';
import { CalendarService } from '../../modules/calendar/calendar.service';
import { FinanceService } from '../../modules/finance/finance.service';
import { InventoryService } from '../../modules/inventory/inventory.service';
import { MaintenanceService } from '../../modules/maintenance/maintenance.service';
import { SpaceService } from '../../modules/space/space.service';
import { SubscriptionService } from '../../modules/subscription/subscription.service';
import { TasksService } from '../../modules/tasks/tasks.service';
import { DocumentsService } from '../../modules/documents/documents.service';
import { VehicleService } from '../../modules/vehicle/vehicle.service';
import { AuditService } from '../audit/audit.service';
import { OutboxProcessor } from '../events/outbox.processor';
import { ModuleRegistryService } from '../module-registry/module-registry.service';
import { LinksService } from './links.service';

type Summary = { id: string; title: string; subtitle: string | null };

/** 엔티티 종류별로 소유 모듈의 공개 메서드를 호출한다 (다른 모듈 테이블을 직접 읽지 않는다) */
interface EntityResolver {
  summaries(workspaceId: string, ids: string[]): Promise<Map<string, Summary>>;
  search(workspaceId: string, q: string, limit: number): Promise<Summary[]>;
}

/**
 * Life Graph 조회·연결 API와 통합 검색.
 * - 연결: 양쪽 엔티티가 같은 Workspace에 실제로 있고, 소유 모듈이 켜져 있어야 한다 (서버에서 매번 검증).
 * - 조회: 꺼진 모듈의 엔티티는 제목 없이 '사용할 수 없음'으로 표시해 데이터가 새지 않게 한다.
 * - 정리: 엔티티 삭제 이벤트를 받아 그 엔티티의 연결을 지운다 (graph.cleanup Consumer).
 */
@Injectable()
export class GraphService implements OnModuleInit {
  private readonly resolvers: Record<EntityType, EntityResolver>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly links: LinksService,
    private readonly modules: ModuleRegistryService,
    private readonly outbox: OutboxProcessor,
    finance: FinanceService,
    inventory: InventoryService,
    space: SpaceService,
    tasks: TasksService,
    calendar: CalendarService,
    maintenance: MaintenanceService,
    subscription: SubscriptionService,
    vehicle: VehicleService,
    documents: DocumentsService,
  ) {
    this.resolvers = {
      transaction: finance,
      item: inventory,
      space,
      task: tasks,
      calendar_event: calendar,
      maintenance_rule: maintenance,
      subscription,
      vehicle,
      document: documents,
    };
  }

  onModuleInit(): void {
    const handles = Object.keys(ENTITY_DELETED_EVENTS) as (keyof typeof ENTITY_DELETED_EVENTS)[];
    this.outbox.register({
      name: 'graph.cleanup',
      handles,
      handle: async (tx, event) => {
        const spec = ENTITY_DELETED_EVENTS[event.type];
        if (!spec) return;
        const id = (event.payload as unknown as Record<string, string>)[spec.idField];
        if (id) await this.links.removeAllFor(tx, event.workspaceId, { type: spec.entity, id });
      },
    });
  }

  /** 켜져 있고 이 역할이 볼 수 있는 모듈 (Phase 5 공개 범위). 서버 내부 호출은 OWNER 기준 */
  private enabledModules(workspaceId: string, role: WorkspaceRole = 'OWNER'): Promise<Set<ModuleKey>> {
    return this.modules.visibleSet(workspaceId, role);
  }

  private async summarize(workspaceId: string, refs: EntityRef[], enabled: Set<ModuleKey>): Promise<Map<string, EntitySummary>> {
    const out = new Map<string, EntitySummary>();
    for (const type of EntityTypes) {
      const ids = [...new Set(refs.filter((r) => r.type === type).map((r) => r.id))];
      if (!ids.length) continue;
      const on = enabled.has(ENTITY_META[type].module);
      const found = on ? await this.resolvers[type].summaries(workspaceId, ids) : new Map<string, Summary>();
      for (const id of ids) {
        const s = found.get(id);
        out.set(`${type}:${id}`, s ? { type, ...s, available: true } : { type, id, title: on ? '삭제된 항목' : `${ENTITY_META[type].label} (볼 수 없음)`, subtitle: null, available: false });
      }
    }
    return out;
  }

  async list(workspaceId: string, ref: EntityRef, role: WorkspaceRole = 'OWNER'): Promise<EntityLinkDto[]> {
    const enabled = await this.enabledModules(workspaceId, role);
    if (!enabled.has(ENTITY_META[ref.type].module)) throw new AppError('MODULE_DISABLED', 403, '이 모듈이 꺼져 있거나 볼 수 없습니다');
    const rows = await this.prisma.entityLink.findMany({
      where: { workspaceId, OR: [{ sourceType: ref.type, sourceId: ref.id }, { targetType: ref.type, targetId: ref.id }] },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const others = rows.map((r) =>
      r.sourceType === ref.type && r.sourceId === ref.id ? { type: r.targetType as EntityType, id: r.targetId } : { type: r.sourceType as EntityType, id: r.sourceId },
    );
    const summaries = await this.summarize(workspaceId, others, enabled);
    return rows.map((r, i) => ({
      id: r.id,
      relation: r.relation as LinkRelation,
      other: summaries.get(`${others[i]!.type}:${others[i]!.id}`)!,
      automatic: r.createdById === null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async create(member: WorkspaceMemberContext, input: CreateLinkInput): Promise<EntityLinkDto[]> {
    const enabled = await this.enabledModules(member.workspaceId, member.role);
    for (const ref of [input.source, input.target]) {
      if (!enabled.has(ENTITY_META[ref.type].module)) throw new AppError('MODULE_DISABLED', 403, `${ENTITY_META[ref.type].label} 모듈이 꺼져 있거나 볼 수 없습니다`);
      const found = await this.resolvers[ref.type].summaries(member.workspaceId, [ref.id]);
      if (!found.has(ref.id)) throw Errors.notFound(ENTITY_META[ref.type].label);
    }
    // 방향 없는 'related'는 (종류, id) 순으로 정렬해 저장 → A↔B를 두 번 만들 수 없다
    const [a, b] = [input.source, input.target].sort((x, y) => `${x.type}:${x.id}`.localeCompare(`${y.type}:${y.id}`)) as [EntityRef, EntityRef];
    await this.prisma.$transaction(async (tx) => {
      await this.links.link(tx, member.workspaceId, a, b, 'related', member.userId);
      await this.audit.record(tx, {
        action: AuditActions.LINK_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: input.source.type,
        entityId: input.source.id,
        metadata: { target: `${input.target.type}:${input.target.id}` },
      });
    });
    return this.list(member.workspaceId, input.source, member.role);
  }

  /** 사람이 만든 연결만 해제할 수 있다. 자동 연결(구독 결제)은 원본(거래·구독)을 고치면 따라 바뀐다 */
  async remove(member: WorkspaceMemberContext, linkId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const link = await tx.entityLink.findFirst({ where: { id: linkId, workspaceId: member.workspaceId } });
      if (!link) throw Errors.notFound('연결');
      if (link.relation !== 'related') throw new AppError('VALIDATION_FAILED', 400, '자동으로 만든 연결은 직접 해제할 수 없습니다');
      const enabled = await this.enabledModules(member.workspaceId, member.role);
      for (const t of [link.sourceType, link.targetType] as EntityType[]) {
        if (!enabled.has(ENTITY_META[t].module)) throw new AppError('MODULE_DISABLED', 403, `${ENTITY_META[t].label} 모듈이 꺼져 있습니다`);
      }
      await tx.entityLink.delete({ where: { id: linkId } });
      await this.audit.record(tx, {
        action: AuditActions.LINK_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: link.sourceType,
        entityId: link.sourceId,
        metadata: { target: `${link.targetType}:${link.targetId}` },
      });
    });
  }

  /** 통합 검색: 켜진 모듈만, 모듈별 최대 limit건 */
  async search(workspaceId: string, q: string, limit: number, role: WorkspaceRole = 'OWNER'): Promise<SearchResultDto> {
    const enabled = await this.enabledModules(workspaceId, role);
    const types = EntityTypes.filter((t) => enabled.has(ENTITY_META[t].module));
    const results = await Promise.all(types.map(async (type) => (await this.resolvers[type].search(workspaceId, q, limit)).map((s) => ({ type, ...s }))));
    const hits: SearchHitDto[] = results.flat().map((h) => ({ ...h, available: true, module: ENTITY_META[h.type].module }));
    return { query: q, hits };
  }

  /* ───────── 이벤트 처리 상태 (관리자) ───────── */

  async outboxStats(workspaceId: string): Promise<OutboxStatsDto> {
    const grouped = await this.prisma.outboxEvent.groupBy({ by: ['status'], where: { workspaceId }, _count: { _all: true } });
    const count = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    const dead = await this.prisma.outboxEvent.findMany({
      where: { workspaceId, status: 'DEAD' },
      orderBy: { occurredAt: 'desc' },
      take: 10,
      select: { id: true, type: true, attempts: true, lastError: true, occurredAt: true },
    });
    return {
      pending: count('PENDING'),
      processing: count('PROCESSING'),
      processed: count('PROCESSED'),
      dead: count('DEAD'),
      recentDead: dead.map((d) => ({ ...d, occurredAt: d.occurredAt.toISOString() })),
    };
  }

  /** DEAD 이벤트 다시 시도 (원인을 고친 뒤). 이미 성공한 Consumer는 processed_events로 건너뛴다 */
  async retryDead(workspaceId: string, eventId: string): Promise<void> {
    const r = await this.prisma.outboxEvent.updateMany({
      where: { id: eventId, workspaceId, status: 'DEAD' },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), lastError: null },
    });
    if (r.count === 0) throw Errors.notFound('실패한 이벤트');
  }
}
