import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  canViewModule,
  type CreateQrInput,
  type ModuleKey,
  QR_TARGET_LABEL,
  type QrCodeDto,
  type QrResolveDto,
  qrTargetPath,
  type QrTargetType,
} from '@life-os/contracts';
import type { QrCode } from '@life-os/database';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { AuditService } from '../../core/audit/audit.service';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import { SpaceService } from '../space/space.service';

type Summaries = Map<string, { id: string; title: string; subtitle: string | null }>;

/** 대상 종류 → 그 데이터를 가진 모듈 */
const TARGET_MODULE: Record<QrTargetType, ModuleKey> = { item: 'inventory', space: 'space' };

/**
 * Life QR (Phase 5, qr_codes·qr_access_logs 소유). QR에는 무작위 코드만 들어가고,
 * 열 때마다 서버가 로그인·멤버십·모듈 공개 범위를 확인한다 (QR을 주워도 멤버가 아니면 열리지 않는다).
 * 대상(물건·장소) 정보는 inventory·space 모듈의 공개 메서드로만 읽는다.
 */
@Injectable()
export class QrService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly modules: ModuleRegistryService,
    private readonly inventory: InventoryService,
    private readonly space: SpaceService,
  ) {}

  /** 공간 데이터 내보내기 (Phase 7, ExportService가 같은 스냅샷 트랜잭션으로 호출). 이 모듈 소유 테이블만 */
  async exportData(db: Tx, workspaceId: string, _userId?: string): Promise<Record<string, unknown[]>> {
    return {
      qr_codes: await db.qrCode.findMany({ where: { workspaceId } }),
    };
  }

  private summaries(workspaceId: string, type: QrTargetType, ids: string[]): Promise<Summaries> {
    return type === 'item' ? this.inventory.summaries(workspaceId, ids) : this.space.summaries(workspaceId, ids);
  }

  /** 대상 모듈이 켜져 있고 이 역할이 볼 수 있는가 */
  private async canSeeTarget(workspaceId: string, type: QrTargetType, role: WorkspaceMemberContext['role']): Promise<boolean> {
    const access = await this.modules.access(workspaceId, TARGET_MODULE[type]);
    return access.enabled && canViewModule(role, access.minRole);
  }

  private async toDtos(workspaceId: string, rows: QrCode[]): Promise<QrCodeDto[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [opened, last] = await Promise.all([
      this.prisma.qrAccessLog.groupBy({ by: ['qrCodeId'], where: { qrCodeId: { in: ids }, result: 'opened' }, _count: { _all: true } }),
      this.prisma.qrAccessLog.groupBy({ by: ['qrCodeId'], where: { qrCodeId: { in: ids }, result: 'opened' }, _max: { createdAt: true } }),
    ]);
    const counts = new Map(opened.map((o) => [o.qrCodeId, o._count._all]));
    const lastAt = new Map(last.map((o) => [o.qrCodeId, o._max.createdAt]));
    const found = new Map<QrTargetType, Summaries>();
    for (const type of ['item', 'space'] as const) {
      const targetIds = rows.filter((r) => r.targetType === type).map((r) => r.targetId);
      found.set(type, await this.summaries(workspaceId, type, targetIds));
    }
    return rows.map((r) => {
      const type = r.targetType as QrTargetType;
      return {
        id: r.id,
        code: r.code,
        path: `/q/${r.code}`,
        targetType: type,
        targetId: r.targetId,
        label: r.label,
        targetAvailable: found.get(type)!.has(r.targetId),
        revoked: r.revokedAt !== null,
        openCount: counts.get(r.id) ?? 0,
        lastOpenedAt: lastAt.get(r.id)?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }

  async list(member: WorkspaceMemberContext, query: { targetType?: QrTargetType; targetId?: string }): Promise<QrCodeDto[]> {
    const visibleTypes: QrTargetType[] = [];
    for (const type of ['item', 'space'] as const) if (await this.canSeeTarget(member.workspaceId, type, member.role)) visibleTypes.push(type);
    const rows = await this.prisma.qrCode.findMany({
      where: {
        workspaceId: member.workspaceId,
        targetType: query.targetType ? (visibleTypes.includes(query.targetType) ? query.targetType : '__none__') : { in: visibleTypes },
        ...(query.targetId && { targetId: query.targetId }),
      },
      orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
      take: 300,
    });
    return this.toDtos(member.workspaceId, rows);
  }

  /** 같은 대상에 쓰는 중인 QR이 있으면 그것을 돌려준다 (붙인 QR을 바꾸지 않도록) */
  async create(member: WorkspaceMemberContext, input: CreateQrInput): Promise<QrCodeDto> {
    if (!(await this.canSeeTarget(member.workspaceId, input.targetType, member.role))) {
      throw new AppError('MODULE_DISABLED', 403, `${QR_TARGET_LABEL[input.targetType]} 모듈이 꺼져 있거나 볼 수 없습니다`);
    }
    const target = (await this.summaries(member.workspaceId, input.targetType, [input.targetId])).get(input.targetId);
    if (!target) throw Errors.notFound(QR_TARGET_LABEL[input.targetType]);
    const row = await this.prisma.$transaction(async (tx) => {
      // 같은 대상 QR 만들기를 직렬화 → 동시에 눌러도 쓰는 중인 QR은 1개
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`qr:${member.workspaceId}:${input.targetType}:${input.targetId}`}))`;
      const active = await tx.qrCode.findFirst({ where: { workspaceId: member.workspaceId, targetType: input.targetType, targetId: input.targetId, revokedAt: null } });
      if (active) return active;
      const created = await tx.qrCode.create({
        data: {
          workspaceId: member.workspaceId,
          code: randomBytes(12).toString('base64url'),
          targetType: input.targetType,
          targetId: input.targetId,
          label: target.title.slice(0, 60),
          createdById: member.userId,
        },
      });
      await this.audit.record(tx, {
        action: AuditActions.QR_CREATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'qr',
        entityId: created.id,
        metadata: { targetType: input.targetType, targetId: input.targetId, label: created.label },
      });
      return created;
    });
    return (await this.toDtos(member.workspaceId, [row]))[0]!;
  }

  async revoke(member: WorkspaceMemberContext, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const qr = await tx.qrCode.findFirst({ where: { id, workspaceId: member.workspaceId } });
      if (!qr) throw Errors.notFound('QR');
      const { count } = await tx.qrCode.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (count === 0) return;
      await this.audit.record(tx, {
        action: AuditActions.QR_REVOKED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'qr',
        entityId: id,
        metadata: { label: qr.label },
      });
    });
  }

  /**
   * QR 열기 (스캔). 로그인한 사용자만. 멤버가 아니면 코드가 없는 것과 같은 404를 돌려줘 공간을 드러내지 않는다.
   * 결과(열림·거부·폐기)는 qr_access_logs에 남긴다.
   */
  async open(userId: string, code: string): Promise<QrResolveDto> {
    const qr = await this.prisma.qrCode.findUnique({ where: { code }, include: { workspace: { select: { name: true } } } });
    const notFound = new AppError('QR_NOT_FOUND', 404, '열 수 없는 QR입니다. 이 공간의 멤버인지 확인하세요');
    if (!qr) throw notFound;
    const log = (result: 'opened' | 'denied' | 'revoked') =>
      this.prisma.qrAccessLog.create({ data: { qrCodeId: qr.id, workspaceId: qr.workspaceId, userId, result } });

    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: qr.workspaceId, userId } },
      select: { role: true },
    });
    if (!membership) {
      await log('denied');
      throw notFound;
    }
    if (qr.revokedAt) {
      await log('revoked');
      throw new AppError('QR_REVOKED', 410, '폐기된 QR입니다. 새 QR을 붙여 주세요');
    }
    const type = qr.targetType as QrTargetType;
    const qrModule = await this.modules.access(qr.workspaceId, 'qr');
    if (!qrModule.enabled || !(await this.canSeeTarget(qr.workspaceId, type, membership.role))) {
      await log('denied');
      throw new AppError('MODULE_RESTRICTED', 403, '이 QR의 내용을 볼 수 없습니다 (모듈이 꺼져 있거나 공개 범위 밖)');
    }
    const target = (await this.summaries(qr.workspaceId, type, [qr.targetId])).get(qr.targetId);
    if (!target) throw new AppError('QR_NOT_FOUND', 404, `QR이 가리키던 ${QR_TARGET_LABEL[type]}이(가) 삭제되었습니다`);
    await log('opened');
    return {
      workspaceId: qr.workspaceId,
      workspaceName: qr.workspace.name,
      targetType: type,
      targetId: qr.targetId,
      label: target.title,
      path: qrTargetPath(type, qr.targetId),
    };
  }
}
