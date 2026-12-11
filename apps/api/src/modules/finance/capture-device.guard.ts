import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { hasRole } from '@life-os/contracts';
import { AppError } from '../../common/app-error';
import { sha256 } from '../../common/crypto';
import { AppRequest } from '../../common/request-context';
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { PrismaService } from '../../infrastructure/prisma.service';

const invalid = () => new AppError('CAPTURE_DEVICE_INVALID', 401, '등록되지 않았거나 해제된 기기입니다. 다시 등록하세요');

/**
 * 결제 알림 수집 기기 인증 (Authorization: Bearer <기기 토큰>).
 * 매 요청 DB에서 확인한다:
 * - 토큰 해시가 존재하고 폐기되지 않았는지
 * - 등록한 사용자가 아직 그 Workspace의 MEMBER 이상인지 (멤버 제거·역할 하향 즉시 반영)
 * - 재정 모듈이 켜져 있는지
 */
@Injectable()
export class CaptureDeviceGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleRegistryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AppRequest>();
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header) : null;
    if (!match) throw invalid();

    const device = await this.prisma.captureDevice.findUnique({
      where: { tokenHash: sha256(match[1]!) },
      select: { id: true, workspaceId: true, userId: true, revokedAt: true },
    });
    if (!device || device.revokedAt) throw invalid();

    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: device.workspaceId, userId: device.userId } },
      select: { role: true },
    });
    if (!membership || !hasRole(membership.role, 'MEMBER')) {
      throw new AppError('WORKSPACE_FORBIDDEN', 403, '기기를 등록한 사용자에게 이 공간에 기록할 권한이 없습니다');
    }
    if (!(await this.modules.isEnabled(device.workspaceId, 'finance'))) {
      throw new AppError('MODULE_DISABLED', 403, "'재정' 모듈이 꺼져 있습니다", { module: 'finance' });
    }

    req.device = { deviceId: device.id, workspaceId: device.workspaceId, userId: device.userId };
    return true;
  }
}
