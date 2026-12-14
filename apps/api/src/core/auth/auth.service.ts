import { Injectable } from '@nestjs/common';
import { AuditActions, LoginInput, SignupInput } from '@life-os/contracts';
import { AppError } from '../../common/app-error';
import { isUniqueViolation, PrismaService } from '../../infrastructure/prisma.service';
import { AuditService } from '../audit/audit.service';
import { WorkspacesService } from '../workspace/workspaces.service';
import { MfaService } from './mfa.service';
import { PasswordService } from './password.service';
import { IssuedTokens, SessionService } from './session.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditService,
    private readonly mfa: MfaService,
  ) {}

  /** 가입: 사용자 + 개인 공간 + 세션을 하나의 트랜잭션으로 생성한다. */
  async signup(input: SignupInput, userAgent?: string): Promise<IssuedTokens & { workspaceId: string }> {
    const passwordHash = await this.passwords.hash(input.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: input.email,
            passwordHash,
            displayName: input.displayName,
            timezone: input.timezone ?? 'Asia/Seoul',
          },
        });
        const workspace = await this.workspaces.createPersonal(tx, user.id, user.displayName, user.timezone);
        await tx.user.update({ where: { id: user.id }, data: { lastWorkspaceId: workspace.id } });
        await this.audit.record(tx, { action: AuditActions.AUTH_SIGNUP, actorId: user.id, entityType: 'user', entityId: user.id });
        const tokens = await this.sessions.start(tx, user.id, userAgent);
        return { ...tokens, workspaceId: workspace.id };
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('EMAIL_TAKEN', 409, '이미 가입된 이메일입니다');
      throw error;
    }
  }

  /**
   * 로그인: 계정 유무와 관계없이 같은 오류·비슷한 처리 시간.
   * 2단계 인증을 켠 계정은 세션 대신 확인 토큰을 돌려준다 (Phase 7, MfaService.completeLogin).
   */
  async login(input: LoginInput, userAgent?: string): Promise<IssuedTokens | { challengeToken: string }> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    const ok = await this.passwords.verify(user?.passwordHash ?? null, input.password);
    if (!user || !ok) {
      if (user) {
        await this.audit.record(this.prisma, { action: AuditActions.AUTH_LOGIN_FAILED, actorId: user.id, entityType: 'user', entityId: user.id });
      }
      throw new AppError('INVALID_CREDENTIALS', 401, '이메일 또는 비밀번호가 올바르지 않습니다');
    }
    if (user.totpEnabledAt) return { challengeToken: await this.mfa.createChallenge(user.id) };
    return this.prisma.$transaction(async (tx) => {
      await this.audit.record(tx, { action: AuditActions.AUTH_LOGIN, actorId: user.id, entityType: 'user', entityId: user.id });
      return this.sessions.start(tx, user.id, userAgent);
    });
  }

  async logout(userId: string, sessionId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({ where: { id: sessionId }, select: { familyId: true } });
      if (session) await this.sessions.revokeFamily(tx, session.familyId, 'LOGOUT');
      await this.audit.record(tx, { action: AuditActions.AUTH_LOGOUT, actorId: userId, entityType: 'session', entityId: sessionId });
    });
  }

  /** 특정 세션(기기) 로그아웃. 본인 세션만 가능 */
  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== userId) throw new AppError('NOT_FOUND', 404, '세션을 찾을 수 없습니다');
    await this.prisma.$transaction(async (tx) => {
      await this.sessions.revokeFamily(tx, session.familyId, 'REVOKED_BY_USER');
      await this.audit.record(tx, { action: AuditActions.AUTH_SESSION_REVOKED, actorId: userId, entityType: 'session', entityId: sessionId });
    });
  }
}
