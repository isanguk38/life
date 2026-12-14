import { Injectable } from '@nestjs/common';
import { AuditActions, LayoutShape, saveLayoutSchema, SpaceLayoutDto } from '@life-os/contracts';
import type { Prisma, SpaceLayout } from '@life-os/database';
import { z } from 'zod';
import { AppError, Errors } from '../../common/app-error';
import { memberNames } from '../../common/members';
import { WorkspaceMemberContext } from '../../common/request-context';
import { AuditService } from '../../core/audit/audit.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import { SpaceService } from './space.service';

/** 처음 여는 장소의 기본 크기 (4m × 3m) */
const DEFAULT_SIZE = { width: 400, height: 300 };

/**
 * 장소 2D 배치도 (space_layouts 소유, space 모듈).
 * - 저장은 version 조건부 갱신(처음은 생성 + 기본키 충돌) → 두 사람이 동시에 고치면 나중 저장은 409.
 * - 물건 표시는 물건 모듈 공개 메서드로 같은 공간의 물건인지 확인한다. 물건 모듈을 볼 수 없는 멤버에게는 이름을 주지 않는다.
 */
@Injectable()
export class SpaceLayoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly modules: ModuleRegistryService,
    private readonly spaces: SpaceService,
    private readonly inventory: InventoryService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      space_layouts: await db.spaceLayout.findMany({ where: { workspaceId } }),
    };
  }

  private async assertSpace(workspaceId: string, spaceId: string): Promise<void> {
    const found = await this.spaces.summaries(workspaceId, [spaceId]);
    if (!found.has(spaceId)) throw Errors.notFound('장소');
  }

  private async toDto(member: WorkspaceMemberContext, spaceId: string, row: SpaceLayout | null): Promise<SpaceLayoutDto> {
    const shapes = (row?.shapes ?? []) as unknown as LayoutShape[];
    const visible = await this.modules.visibleSet(member.workspaceId, member.role);
    const itemIds = [...new Set(shapes.map((s) => s.itemId).filter((v): v is string => Boolean(v)))];
    const spaceIds = [...new Set(shapes.map((s) => s.spaceId).filter((v): v is string => Boolean(v)))];
    const items = visible.has('inventory') ? await this.inventory.summaries(member.workspaceId, itemIds) : new Map();
    const spaces = await this.spaces.summaries(member.workspaceId, spaceIds);
    const names = row?.updatedById ? await memberNames(this.prisma, member.workspaceId, [row.updatedById]) : new Map<string, string>();
    return {
      spaceId,
      width: row?.width ?? DEFAULT_SIZE.width,
      height: row?.height ?? DEFAULT_SIZE.height,
      shapes,
      version: row?.version ?? 0,
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedByName: row?.updatedById ? (names.get(row.updatedById) ?? null) : null,
      itemNames: Object.fromEntries([...items.entries()].map(([id, s]) => [id, s.title])),
      spaceNames: Object.fromEntries([...spaces.entries()].map(([id, s]) => [id, s.title])),
    };
  }

  async get(member: WorkspaceMemberContext, spaceId: string): Promise<SpaceLayoutDto> {
    await this.assertSpace(member.workspaceId, spaceId);
    const row = await this.prisma.spaceLayout.findFirst({ where: { spaceId, workspaceId: member.workspaceId } });
    return this.toDto(member, spaceId, row);
  }

  async save(member: WorkspaceMemberContext, spaceId: string, input: z.output<typeof saveLayoutSchema>): Promise<SpaceLayoutDto> {
    await this.assertSpace(member.workspaceId, spaceId);
    const itemIds = [...new Set(input.shapes.map((s) => s.itemId).filter((v): v is string => Boolean(v)))];
    if (itemIds.length) {
      const visible = await this.modules.visibleSet(member.workspaceId, member.role);
      if (!visible.has('inventory')) throw new AppError('MODULE_DISABLED', 409, '물건을 표시하려면 물건 모듈이 켜져 있어야 합니다');
      const found = await this.inventory.summaries(member.workspaceId, itemIds);
      if (itemIds.some((id) => !found.has(id))) throw Errors.notFound('물건');
    }
    const spaceIds = [...new Set(input.shapes.map((s) => s.spaceId).filter((v): v is string => Boolean(v)))];
    if (spaceIds.includes(spaceId)) throw new AppError('VALIDATION_FAILED', 400, '자기 장소로는 이을 수 없습니다');
    const spaces = await this.spaces.summaries(member.workspaceId, spaceIds);
    if (spaceIds.some((id) => !spaces.has(id))) throw Errors.notFound('장소');

    const shapes = input.shapes as unknown as Prisma.InputJsonValue;
    const conflict = () => new AppError('VERSION_CONFLICT', 409, '다른 사람이 먼저 배치도를 저장했습니다. 새로고침 후 다시 고치세요');
    await this.prisma.$transaction(async (tx) => {
      if (input.version === 0) {
        const exists = await tx.spaceLayout.findUnique({ where: { spaceId }, select: { spaceId: true } });
        if (exists) throw conflict();
        try {
          await tx.spaceLayout.create({
            data: { spaceId, workspaceId: member.workspaceId, width: input.width, height: input.height, shapes, updatedById: member.userId },
          });
        } catch (e) {
          if ((e as { code?: string }).code === 'P2002') throw conflict();
          throw e;
        }
      } else {
        const changed = await tx.spaceLayout.updateMany({
          where: { spaceId, workspaceId: member.workspaceId, version: input.version },
          data: { width: input.width, height: input.height, shapes, updatedById: member.userId, version: { increment: 1 } },
        });
        if (changed.count === 0) throw conflict();
      }
      await this.audit.record(tx, {
        action: AuditActions.SPACE_LAYOUT_SAVED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'space',
        entityId: spaceId,
        metadata: { shapes: input.shapes.length },
      });
    });
    const row = await this.prisma.spaceLayout.findUniqueOrThrow({ where: { spaceId } });
    return this.toDto(member, spaceId, row);
  }
}
