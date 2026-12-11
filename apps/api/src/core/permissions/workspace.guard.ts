import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { canViewModule, getModule, hasRole, ModuleKey, WorkspaceRole } from '@life-os/contracts';
import { AppError, Errors } from '../../common/app-error';
import { AppRequest, REQUIRED_MODULE, REQUIRED_ROLE } from '../../common/request-context';
import { ModuleRegistryService } from '../module-registry/module-registry.service';
import { PrismaService } from '../../infrastructure/prisma.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Workspace 범위 라우트(/workspaces/:workspaceId/...)의 멤버십·역할 검증.
 * 클라이언트가 보낸 workspaceId를 신뢰하지 않고 매 요청 DB에서 멤버십을 조회한다
 * → 역할 변경·제거가 다음 요청부터 즉시 반영된다.
 * 비멤버에게는 공간 존재 여부와 무관하게 같은 403을 반환한다.
 */
@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly modules: ModuleRegistryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AppRequest>();
    if (!req.auth) throw Errors.unauthenticated();

    const workspaceId = req.params['workspaceId'];
    if (typeof workspaceId !== 'string' || !UUID_RE.test(workspaceId)) {
      throw new AppError('WORKSPACE_NOT_FOUND', 404, '공간을 찾을 수 없습니다');
    }

    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: req.auth.userId } },
      select: { role: true },
    });
    if (!membership) throw Errors.workspaceForbidden();

    const required =
      this.reflector.getAllAndOverride<WorkspaceRole | undefined>(REQUIRED_ROLE, [context.getHandler(), context.getClass()]) ??
      'VIEWER';
    if (!hasRole(membership.role, required)) throw Errors.roleInsufficient(required);

    const moduleKey = this.reflector.getAllAndOverride<ModuleKey | undefined>(REQUIRED_MODULE, [context.getHandler(), context.getClass()]);
    if (moduleKey) {
      const access = await this.modules.access(workspaceId, moduleKey);
      const name = getModule(moduleKey)?.name ?? moduleKey;
      if (!access.enabled) throw new AppError('MODULE_DISABLED', 403, `'${name}' 모듈이 꺼져 있습니다`, { module: moduleKey });
      // 공개 범위 (Phase 5): 매 요청 DB 값으로 확인 → 바꾸면 다음 요청부터 바로 반영
      if (!canViewModule(membership.role, access.minRole)) {
        throw new AppError('MODULE_RESTRICTED', 403, `'${name}'은(는) 이 공간에서 ${access.minRole === 'ADMIN' ? '관리자만' : '일반 멤버 이상만'} 볼 수 있습니다`, { module: moduleKey });
      }
    }

    req.member = { workspaceId, userId: req.auth.userId, role: membership.role };
    return true;
  }
}
