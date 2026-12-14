import { Injectable } from '@nestjs/common';
import { AuditActions, ENTITY_META, EntityType, ModuleKey } from '@life-os/contracts';
import { Prisma } from '@life-os/database';
import { WorkspaceMemberContext } from '../../common/request-context';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { AutomationService } from '../../modules/automation/automation.service';
import { CalendarService } from '../../modules/calendar/calendar.service';
import { CustomService } from '../../modules/custom/custom.service';
import { DocumentsService } from '../../modules/documents/documents.service';
import { FinanceService } from '../../modules/finance/finance.service';
import { FoodService } from '../../modules/food/food.service';
import { HealthLogService } from '../../modules/health/health.service';
import { InventoryService } from '../../modules/inventory/inventory.service';
import { MaintenanceService } from '../../modules/maintenance/maintenance.service';
import { QrService } from '../../modules/qr/qr.service';
import { ShoppingService } from '../../modules/shopping/shopping.service';
import { SpaceLayoutService } from '../../modules/space/space-layout.service';
import { SpaceService } from '../../modules/space/space.service';
import { SubscriptionService } from '../../modules/subscription/subscription.service';
import { TasksService } from '../../modules/tasks/tasks.service';
import { VehicleService } from '../../modules/vehicle/vehicle.service';
import { AuditService } from '../audit/audit.service';
import { LinksService } from '../graph/links.service';
import { ModuleRegistryService } from '../module-registry/module-registry.service';
import { WorkspacesService } from '../workspace/workspaces.service';

type Exporter = { exportData(db: Tx, workspaceId: string, userId: string): Promise<Record<string, unknown[]>> };

/** JSON으로 바꿀 때 BigInt(금액 등)는 안전한 범위면 숫자, 아니면 문자열 */
export function exportReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  return value;
}

/**
 * 공간 데이터 내보내기 (Phase 7, docs/OPERATIONS.md §6). ADMIN 이상.
 * - 각 모듈 데이터는 그 모듈 서비스의 exportData로만 읽는다 (다른 모듈 테이블 직접 접근 없음).
 * - 하나의 REPEATABLE READ 트랜잭션에서 읽어 모듈 사이 내용이 같은 시점으로 맞는다.
 * - 켜져 있고 요청한 사람이 볼 수 있는 모듈만. 건강 기록은 요청한 사람 본인 것만.
 * - 파일 바이트(물건 사진·문서 파일)는 넣지 않는다 — 문서는 문서 화면에서 내려받는다.
 */
@Injectable()
export class ExportService {
  private readonly exporters: Partial<Record<ModuleKey, Exporter[]>>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ModuleRegistryService,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    private readonly links: LinksService,
    finance: FinanceService,
    space: SpaceService,
    layouts: SpaceLayoutService,
    inventory: InventoryService,
    food: FoodService,
    shopping: ShoppingService,
    tasks: TasksService,
    calendar: CalendarService,
    maintenance: MaintenanceService,
    subscription: SubscriptionService,
    automation: AutomationService,
    health: HealthLogService,
    vehicle: VehicleService,
    documents: DocumentsService,
    custom: CustomService,
    qr: QrService,
  ) {
    this.exporters = {
      finance: [finance],
      space: [space, layouts],
      inventory: [inventory],
      food: [food],
      shopping: [shopping],
      tasks: [tasks],
      calendar: [calendar],
      maintenance: [maintenance],
      subscription: [subscription],
      automation: [automation],
      health: [health],
      vehicle: [vehicle],
      documents: [documents],
      custom: [custom],
      qr: [qr],
    };
  }

  async export(member: WorkspaceMemberContext, now = new Date()): Promise<{ fileName: string; body: Buffer }> {
    const [workspace, members, visible] = await Promise.all([
      this.workspaces.get(member),
      this.workspaces.listMembers(member.workspaceId),
      this.registry.visibleSet(member.workspaceId, member.role),
    ]);
    const modules = [...visible].filter((k) => this.exporters[k]).sort();

    const data = await this.prisma.$transaction(
      async (tx) => {
        const out: Record<string, unknown[]> = {};
        for (const key of modules) {
          for (const exporter of this.exporters[key]!) Object.assign(out, await exporter.exportData(tx, member.workspaceId, member.userId));
        }
        // 연결: 양쪽 모듈을 모두 볼 수 있는 것만
        const links = await this.links.exportData(tx, member.workspaceId);
        out.entity_links = links.filter((l) => [l.sourceType, l.targetType].every((t) => visible.has(ENTITY_META[t as EntityType]?.module)));
        return out;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60_000 },
    );

    const doc = {
      format: 'lifeos-export',
      version: 1,
      exportedAt: now.toISOString(),
      exportedBy: { userId: member.userId, role: member.role },
      workspace,
      members: members.map((m) => ({ userId: m.userId, displayName: m.displayName, role: m.role, joinedAt: m.joinedAt })),
      modules,
      counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])),
      notes: [
        '금액은 최소 화폐 단위 정수입니다 (원화는 원, 달러는 센트).',
        '파일 내용(물건 사진, 문서 파일)은 포함하지 않습니다. 문서 파일은 문서 화면에서 내려받으세요.',
        '건강 기록은 내보낸 사람 본인 것만 포함합니다. 볼 수 없거나 꺼진 모듈은 포함하지 않습니다.',
      ],
      data,
    };
    await this.audit.record(this.prisma, {
      action: AuditActions.WORKSPACE_EXPORTED,
      actorId: member.userId,
      workspaceId: member.workspaceId,
      entityType: 'workspace',
      entityId: member.workspaceId,
      metadata: { modules },
    });
    const day = now.toISOString().slice(0, 10);
    return { fileName: `lifeos-export-${day}.json`, body: Buffer.from(JSON.stringify(doc, exportReplacer, 2), 'utf8') };
  }
}
