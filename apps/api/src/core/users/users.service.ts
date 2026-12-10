import { Injectable } from '@nestjs/common';
import { AuditActions, ChangePasswordInput, MeDto, UpdateMeInput } from '@life-os/contracts';
import type { User } from '@life-os/database';
import { AppError } from '../../common/app-error';
import { AuthUser } from '../../common/request-context';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { SessionService } from '../auth/session.service';

function toDto(u: User): MeDto {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    timezone: u.timezone,
    themePreference: u.themePreference,
    lastWorkspaceId: u.lastWorkspaceId,
    createdAt: u.createdAt.toISOString(),
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async me(userId: string): Promise<MeDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new AppError('UNAUTHENTICATED', 401, '로그인이 필요합니다');
    const dto = toDto(user);
    // 더 이상 멤버가 아닌 공간은 lastWorkspaceId로 노출하지 않는다
    if (dto.lastWorkspaceId) {
      const member = await this.prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: dto.lastWorkspaceId, userId } },
      });
      if (!member) dto.lastWorkspaceId = null;
    }
    return dto;
  }

  async update(userId: string, input: UpdateMeInput): Promise<MeDto> {
    if (input.lastWorkspaceId) {
      const member = await this.prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: input.lastWorkspaceId, userId } },
      });
      if (!member) throw new AppError('WORKSPACE_FORBIDDEN', 403, '이 공간에 접근할 권한이 없습니다');
    }
    await this.prisma.user.update({ where: { id: userId }, data: input });
    return this.me(userId);
  }

  /** 비밀번호 변경 후 현재 기기를 제외한 모든 세션 폐기 */
  async changePassword(auth: AuthUser, input: ChangePasswordInput): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!(await this.passwords.verify(user.passwordHash, input.currentPassword))) {
      throw new AppError('PASSWORD_INCORRECT', 400, '현재 비밀번호가 올바르지 않습니다');
    }
    const passwordHash = await this.passwords.hash(input.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: auth.userId }, data: { passwordHash } });
      await this.sessions.revokeOthers(tx, auth.userId, auth.sessionId, 'PASSWORD_CHANGED');
      await this.audit.record(tx, { action: AuditActions.AUTH_PASSWORD_CHANGED, actorId: auth.userId, entityType: 'user', entityId: auth.userId });
    });
  }

  /**
   * 계정 삭제 정책 (docs/PRODUCT_SPEC.md §6):
   * - 다른 멤버가 있는 공간의 소유자이면 거부 (먼저 공간 삭제 필요)
   * - 개인 공간과 혼자 소유한 공간은 함께 삭제
   * - 세션·멤버십·대시보드는 CASCADE, 감사 로그의 actor는 NULL
   */
  async deleteAccount(userId: string, password: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.passwords.verify(user.passwordHash, password))) {
      throw new AppError('PASSWORD_INCORRECT', 400, '비밀번호가 올바르지 않습니다');
    }
    await this.prisma.$transaction(async (tx) => {
      const owned = await tx.workspaceMember.findMany({
        where: { userId, role: 'OWNER' },
        include: { workspace: { select: { id: true, name: true, type: true, _count: { select: { members: true } } } } },
      });
      const shared = owned.filter((m) => m.workspace.type !== 'PERSONAL' && m.workspace._count.members > 1);
      if (shared.length) {
        throw new AppError('ACCOUNT_OWNS_SHARED_WORKSPACES', 409, '다른 멤버가 있는 공간의 소유자입니다. 먼저 해당 공간을 삭제하세요', {
          workspaces: shared.map((m) => ({ id: m.workspace.id, name: m.workspace.name })),
        });
      }
      await tx.workspace.deleteMany({ where: { id: { in: owned.map((m) => m.workspace.id) } } });
      await tx.user.delete({ where: { id: userId } });
    });
  }
}
