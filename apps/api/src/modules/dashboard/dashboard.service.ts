import { Injectable } from '@nestjs/common';
import {
  DashboardDto,
  DEFAULT_DASHBOARD,
  SaveDashboardInput,
  WidgetLayouts,
  widgetLayoutsSchema,
  WidgetType,
  WIDGETS_BY_TYPE,
  widgetTypeSchema,
} from '@life-os/contracts';
import type { Dashboard, DashboardWidget } from '@life-os/database';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { isUniqueViolation, PrismaService } from '../../infrastructure/prisma.service';

function toDto(d: Dashboard & { widgets: DashboardWidget[] }): DashboardDto {
  return {
    id: d.id,
    version: d.version,
    updatedAt: d.updatedAt.toISOString(),
    widgets: d.widgets
      // 레지스트리에서 사라졌거나 손상된 위젯은 응답에서 제외 (DB 행은 보존)
      .filter((w) => widgetTypeSchema.safeParse(w.type).success && widgetLayoutsSchema.safeParse(w.layouts).success)
      .map((w) => ({
        id: w.id,
        type: w.type as WidgetType,
        layouts: w.layouts as WidgetLayouts,
        settings: (w.settings ?? {}) as Record<string, unknown>,
      })),
  };
}

/** 대시보드 (사용자 × Workspace당 1개). dashboards, dashboard_widgets 테이블 소유 */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  private find(member: WorkspaceMemberContext) {
    return this.prisma.dashboard.findUnique({
      where: { workspaceId_userId: { workspaceId: member.workspaceId, userId: member.userId } },
      include: { widgets: { orderBy: { createdAt: 'asc' } } },
    });
  }

  /** 대시보드 조회. 없으면 기본 배치로 생성 (동시 생성은 unique 제약 후 재조회로 수렴) */
  async get(member: WorkspaceMemberContext): Promise<DashboardDto> {
    const existing = await this.find(member);
    if (existing) return toDto(existing);
    try {
      const created = await this.prisma.dashboard.create({
        data: {
          workspaceId: member.workspaceId,
          userId: member.userId,
          widgets: { create: DEFAULT_DASHBOARD.map((w) => ({ type: w.type, layouts: w.layouts })) },
        },
        include: { widgets: { orderBy: { createdAt: 'asc' } } },
      });
      return toDto(created);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.find(member);
      if (!raced) throw error;
      return toDto(raced);
    }
  }

  /** 위젯 전체 교체 저장 (낙관적 잠금) */
  async save(member: WorkspaceMemberContext, input: SaveDashboardInput): Promise<DashboardDto> {
    const seen = new Set<WidgetType>();
    for (const w of input.widgets) {
      const manifest = WIDGETS_BY_TYPE[w.type];
      if (manifest.status !== 'available') {
        throw new AppError('WIDGET_UNKNOWN', 400, `'${manifest.title}' 위젯은 아직 제공되지 않습니다`, { type: w.type });
      }
      if (manifest.singleton && seen.has(w.type)) {
        throw new AppError('VALIDATION_FAILED', 400, `'${manifest.title}' 위젯은 하나만 둘 수 있습니다`, { type: w.type });
      }
      seen.add(w.type);
    }

    const dashboard = await this.get(member);
    const ownIds = new Set(dashboard.widgets.map((w) => w.id));

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.dashboard.updateMany({
        where: { id: dashboard.id, version: input.version },
        data: { version: { increment: 1 } },
      });
      if (count === 0) {
        throw new AppError('DASHBOARD_VERSION_CONFLICT', 409, '다른 기기에서 대시보드가 변경되었습니다. 새로고침 후 다시 시도하세요');
      }
      await tx.dashboardWidget.deleteMany({ where: { dashboardId: dashboard.id } });
      if (input.widgets.length) {
        await tx.dashboardWidget.createMany({
          data: input.widgets.map((w) => ({
            // 이 대시보드의 기존 위젯 ID만 유지하고, 그 외에는 서버가 새 ID를 발급한다
            id: w.id && ownIds.has(w.id) ? w.id : randomUUID(),
            dashboardId: dashboard.id,
            type: w.type,
            layouts: w.layouts,
            settings: (w.settings ?? {}) as object,
          })),
        });
      }
    });
    return this.get(member);
  }
}
