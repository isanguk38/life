import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  createSpaceSchema,
  depthOf,
  MAX_SPACE_DEPTH,
  SpaceDto,
  subtreeHeight,
  UpdateSpaceInput,
  wouldCreateCycle,
} from '@life-os/contracts';
import type { Space } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { AuditService } from '../../core/audit/audit.service';
import { EventsService } from '../../core/events/events.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';

const toDto = (s: Space): SpaceDto => ({ id: s.id, parentId: s.parentId, name: s.name, kind: s.kind, sortOrder: s.sortOrder });

/**
 * 우리 집(장소 계층). spaces 테이블 소유.
 * 같은 Workspace의 장소 구조 변경은 advisory lock으로 직렬화한 뒤 전체 트리(수백 개 규모)를 읽어
 * 순환·깊이를 순수 함수로 검사한다 → 동시 이동으로 순환이 생기는 경쟁 조건을 막는다.
 */
@Injectable()
export class SpaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      spaces: await db.space.findMany({ where: { workspaceId } }),
    };
  }

  private lock(tx: Tx, workspaceId: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'spaces:' + workspaceId}))`;
  }

  async list(workspaceId: string): Promise<SpaceDto[]> {
    const rows = await this.prisma.space.findMany({ where: { workspaceId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    return rows.map(toDto);
  }

  /** 다른 모듈(물건)이 장소 참조를 저장하기 전에 같은 Workspace 소속인지 확인한다 */
  async assertInWorkspace(tx: Tx | PrismaService, workspaceId: string, spaceId: string): Promise<void> {
    const found = await tx.space.findFirst({ where: { id: spaceId, workspaceId }, select: { id: true } });
    if (!found) throw Errors.notFound('장소');
  }

  /** 다른 모듈이 장소 이름을 표시할 때 사용 */
  async namesByIds(workspaceId: string, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.space.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, name: true } });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async create(member: WorkspaceMemberContext, input: z.output<typeof createSpaceSchema>): Promise<SpaceDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, member.workspaceId);
      const parentId = input.parentId ?? null;
      if (parentId) {
        const nodes = await tx.space.findMany({ where: { workspaceId: member.workspaceId }, select: { id: true, parentId: true } });
        if (!nodes.some((n) => n.id === parentId)) throw Errors.notFound('상위 장소');
        if (depthOf(nodes, parentId) + 1 > MAX_SPACE_DEPTH) {
          throw new AppError('SPACE_DEPTH_EXCEEDED', 400, `장소는 ${MAX_SPACE_DEPTH}단계까지만 나눌 수 있습니다`);
        }
      }
      const max = await tx.space.aggregate({ where: { workspaceId: member.workspaceId, parentId }, _max: { sortOrder: true } });
      const created = await tx.space.create({
        data: { workspaceId: member.workspaceId, parentId, name: input.name, kind: input.kind, sortOrder: (max._max.sortOrder ?? -1) + 1 },
      });
      await this.audit.record(tx, {
        action: AuditActions.SPACE_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'space',
        entityId: created.id,
        metadata: { name: created.name },
      });
      return toDto(created);
    });
  }

  async update(member: WorkspaceMemberContext, id: string, input: UpdateSpaceInput): Promise<SpaceDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, member.workspaceId);
      const nodes = await tx.space.findMany({ where: { workspaceId: member.workspaceId }, select: { id: true, parentId: true } });
      const current = nodes.find((n) => n.id === id);
      if (!current) throw Errors.notFound('장소');

      if (input.parentId !== undefined && input.parentId !== current.parentId) {
        const parentId = input.parentId;
        if (parentId && !nodes.some((n) => n.id === parentId)) throw Errors.notFound('상위 장소');
        if (wouldCreateCycle(nodes, id, parentId)) {
          throw new AppError('SPACE_CYCLE', 400, '장소를 자기 자신이나 하위 장소 안으로 옮길 수 없습니다');
        }
        const newDepth = (parentId ? depthOf(nodes, parentId) : 0) + subtreeHeight(nodes, id);
        if (newDepth > MAX_SPACE_DEPTH) {
          throw new AppError('SPACE_DEPTH_EXCEEDED', 400, `장소는 ${MAX_SPACE_DEPTH}단계까지만 나눌 수 있습니다`);
        }
      }

      const updated = await tx.space.update({
        where: { id },
        data: { name: input.name, kind: input.kind, parentId: input.parentId, sortOrder: input.sortOrder },
      });
      await this.audit.record(tx, {
        action: AuditActions.SPACE_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'space',
        entityId: id,
        metadata: { name: updated.name, moved: input.parentId !== undefined && input.parentId !== current.parentId },
      });
      return toDto(updated);
    });
  }

  /** 하위 장소가 있으면 거부. 이 장소에 있던 물건은 '위치 없음'이 된다 (items.space_id SET NULL) */
  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, member.workspaceId);
      const space = await tx.space.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!space) throw Errors.notFound('장소');
      const children = await tx.space.count({ where: { parentId: id } });
      if (children > 0) {
        throw new AppError('SPACE_HAS_CHILDREN', 409, '하위 장소가 있습니다. 먼저 옮기거나 삭제하세요', { children });
      }
      await tx.space.delete({ where: { id } });
      await this.audit.record(tx, {
        action: AuditActions.SPACE_DELETED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'space',
        entityId: id,
        metadata: { name: space.name },
      });
      await this.events.publish(tx, member.workspaceId, 'space.deleted', { type: 'space', id }, { spaceId: id }, { actor: { type: 'user', id: member.userId } });
    });
  }

  /* ───────── Life Graph·통합 검색용 공개 메서드 ───────── */

  async summaries(workspaceId: string, ids: string[]): Promise<Map<string, { id: string; title: string; subtitle: string | null }>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.space.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, name: true, parent: { select: { name: true } } } });
    return new Map(rows.map((r) => [r.id, { id: r.id, title: r.name, subtitle: r.parent?.name ?? null }]));
  }

  async search(workspaceId: string, q: string, limit: number): Promise<{ id: string; title: string; subtitle: string | null }[]> {
    const rows = await this.prisma.space.findMany({
      where: { workspaceId, name: { contains: q, mode: 'insensitive' } },
      orderBy: { name: 'asc' },
      take: limit,
      select: { id: true, name: true, parent: { select: { name: true } } },
    });
    return rows.map((r) => ({ id: r.id, title: r.name, subtitle: r.parent?.name ?? null }));
  }
}
