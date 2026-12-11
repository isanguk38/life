import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  AuditActions,
  canViewModule,
  getModule,
  MODULE_REGISTRY,
  ModuleKey,
  moduleKeySchema,
  resolveModuleChange,
  SetModuleInput,
  SetModuleResultDto,
  SetModuleVisibilityInput,
  validateRegistry,
  WorkspaceModuleDto,
  WorkspaceRole,
} from '@life-os/contracts';
import { AppError } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class ModuleRegistryService implements OnModuleInit {
  private readonly logger = new Logger(ModuleRegistryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** 시작 시 레지스트리 무결성 검사 + modules 테이블 동기화 */
  async onModuleInit(): Promise<void> {
    const errors = validateRegistry();
    if (errors.length) throw new Error(`Module Registry 오류:\n${errors.join('\n')}`);
    await this.prisma.$transaction([
      ...MODULE_REGISTRY.map((m) =>
        this.prisma.module.upsert({
          where: { key: m.key },
          create: { key: m.key, name: m.name, status: m.status, phase: m.phase, isCore: m.isCore, dependencies: m.dependencies },
          update: { name: m.name, status: m.status, phase: m.phase, isCore: m.isCore, dependencies: m.dependencies },
        }),
      ),
      // 코드에서 제거된 모듈은 데이터 보존을 위해 removed로만 표시
      this.prisma.module.updateMany({
        where: { key: { notIn: MODULE_REGISTRY.map((m) => m.key) } },
        data: { status: 'removed' },
      }),
    ]);
    this.logger.log(`Module Registry 동기화 완료 (${MODULE_REGISTRY.length}개)`);
  }

  /** core 모듈은 항상 활성으로 취급한다 */
  private async enabledSet(db: Tx | PrismaService, workspaceId: string): Promise<Set<ModuleKey>> {
    const rows = await db.workspaceModule.findMany({ where: { workspaceId, enabled: true }, select: { moduleKey: true } });
    const set = new Set<ModuleKey>(MODULE_REGISTRY.filter((m) => m.isCore).map((m) => m.key));
    for (const row of rows) {
      const parsed = moduleKeySchema.safeParse(row.moduleKey);
      if (parsed.success) set.add(parsed.data);
    }
    return set;
  }

  /** 모듈이 이 Workspace에서 켜져 있는지 (core는 항상 true). 다른 모듈의 연동 여부 판단에도 쓴다 */
  async isEnabled(workspaceId: string, key: ModuleKey, db: Tx | PrismaService = this.prisma): Promise<boolean> {
    if (getModule(key)?.isCore) return true;
    const row = await db.workspaceModule.findUnique({
      where: { workspaceId_moduleKey: { workspaceId, moduleKey: key } },
      select: { enabled: true },
    });
    return row?.enabled === true;
  }

  /**
   * 모듈 상태와 공개 범위 한 번에 (WorkspaceGuard가 매 요청 사용).
   * enabled: 켜져 있는가(core는 항상), minRole: 볼 수 있는 최소 역할 (행이 없으면 VIEWER)
   */
  async access(workspaceId: string, key: ModuleKey, db: Tx | PrismaService = this.prisma): Promise<{ enabled: boolean; minRole: WorkspaceRole }> {
    const row = await db.workspaceModule.findUnique({
      where: { workspaceId_moduleKey: { workspaceId, moduleKey: key } },
      select: { enabled: true, minRole: true },
    });
    return { enabled: getModule(key)?.isCore === true || row?.enabled === true, minRole: row?.minRole ?? 'VIEWER' };
  }

  /** 이 역할이 볼 수 있는 켜진 모듈 (검색·연결·활동처럼 여러 모듈을 섞어 보여 주는 곳에서 거른다) */
  async visibleSet(workspaceId: string, role: WorkspaceRole, db: Tx | PrismaService = this.prisma): Promise<Set<ModuleKey>> {
    const list = await this.list(workspaceId, db, role);
    return new Set(list.filter((m) => m.enabled && m.visible).map((m) => m.key));
  }

  /** role: 요청한 사용자 역할 (visible 계산용). 서버 내부 호출은 생략 → OWNER 기준 */
  async list(workspaceId: string, db: Tx | PrismaService = this.prisma, role: WorkspaceRole = 'OWNER'): Promise<WorkspaceModuleDto[]> {
    const enabled = await this.enabledSet(db, workspaceId);
    const restricted = await db.workspaceModule.findMany({ where: { workspaceId, minRole: { not: 'VIEWER' } }, select: { moduleKey: true, minRole: true } });
    const minRoles = new Map<string, WorkspaceRole>(restricted.map((r) => [r.moduleKey, r.minRole]));
    return [...MODULE_REGISTRY]
      .sort((a, b) => a.navOrder - b.navOrder)
      .map((m) => ({
        key: m.key,
        name: m.name,
        description: m.description,
        icon: m.icon,
        category: m.category,
        status: m.status,
        phase: m.phase,
        isCore: m.isCore,
        dependencies: m.dependencies,
        navOrder: m.navOrder,
        plannedFeatures: m.plannedFeatures,
        enabled: enabled.has(m.key),
        minRole: minRoles.get(m.key) ?? 'VIEWER',
        visible: canViewModule(role, minRoles.get(m.key) ?? 'VIEWER'),
      }));
  }

  /**
   * 모듈 공개 범위 변경 (ADMIN 이상). 기본 모듈(대시보드 등)은 바꿀 수 없다.
   * 꺼진 모듈도 미리 정해 둘 수 있다 (켜는 순간부터 적용).
   */
  async setVisibility(member: WorkspaceMemberContext, key: string, input: SetModuleVisibilityInput): Promise<WorkspaceModuleDto[]> {
    const manifest = getModule(key);
    if (!manifest) throw new AppError('MODULE_UNKNOWN', 404, '알 수 없는 모듈입니다');
    if (manifest.isCore) throw new AppError('MODULE_CORE', 400, '기본 모듈은 모든 멤버가 봅니다');
    const moduleKey = key as ModuleKey;
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.workspaceModule.findUnique({ where: { workspaceId_moduleKey: { workspaceId: member.workspaceId, moduleKey } }, select: { minRole: true } });
      if ((before?.minRole ?? 'VIEWER') === input.minRole) return;
      await tx.workspaceModule.upsert({
        where: { workspaceId_moduleKey: { workspaceId: member.workspaceId, moduleKey } },
        create: { workspaceId: member.workspaceId, moduleKey, enabled: false, minRole: input.minRole, changedById: member.userId },
        update: { minRole: input.minRole, changedById: member.userId },
      });
      await this.audit.record(tx, {
        action: AuditActions.MODULE_VISIBILITY_CHANGED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'module',
        entityId: moduleKey,
        metadata: { module: moduleKey, from: before?.minRole ?? 'VIEWER', to: input.minRole },
      });
    });
    return this.list(member.workspaceId, this.prisma, member.role);
  }

  /**
   * 모듈 활성/비활성. Workspace 단위 advisory lock으로 같은 공간의 모듈 변경을 직렬화해
   * 동시 요청이 의존성 불변식을 깨지 못하게 한다.
   */
  async set(member: WorkspaceMemberContext, key: string, input: SetModuleInput): Promise<SetModuleResultDto> {
    if (!getModule(key)) throw new AppError('MODULE_UNKNOWN', 404, '알 수 없는 모듈입니다');
    const moduleKey = key as ModuleKey;

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'modules:' + member.workspaceId}))`;
      const current = await this.enabledSet(tx, member.workspaceId);
      const result = resolveModuleChange(current, { key: moduleKey, ...input });
      if (!result.ok) {
        if (result.code === 'MODULE_CORE') throw new AppError('MODULE_CORE', 400, '기본 모듈은 끌 수 없습니다');
        if (result.code === 'MODULE_DEPENDENCY_MISSING') {
          throw new AppError('MODULE_DEPENDENCY_MISSING', 409, '먼저 켜야 하는 모듈이 있습니다', { missing: result.missing });
        }
        throw new AppError('MODULE_HAS_DEPENDENTS', 409, '이 모듈을 사용하는 다른 모듈이 켜져 있습니다', { dependents: result.dependents });
      }

      const now = new Date();
      for (const k of result.enable) {
        await tx.workspaceModule.upsert({
          where: { workspaceId_moduleKey: { workspaceId: member.workspaceId, moduleKey: k } },
          create: { workspaceId: member.workspaceId, moduleKey: k, enabled: true, enabledAt: now, changedById: member.userId },
          update: { enabled: true, enabledAt: now, changedById: member.userId },
        });
        await this.audit.record(tx, {
          action: AuditActions.MODULE_ENABLED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'module',
          entityId: k,
          metadata: { module: k },
        });
      }
      for (const k of result.disable) {
        await tx.workspaceModule.update({
          where: { workspaceId_moduleKey: { workspaceId: member.workspaceId, moduleKey: k } },
          data: { enabled: false, disabledAt: now, changedById: member.userId },
        });
        await this.audit.record(tx, {
          action: AuditActions.MODULE_DISABLED,
          workspaceId: member.workspaceId,
          actorId: member.userId,
          entityType: 'module',
          entityId: k,
          metadata: { module: k },
        });
      }
      return { enabled: result.enable, disabled: result.disable, modules: await this.list(member.workspaceId, tx, member.role) };
    });
  }
}
