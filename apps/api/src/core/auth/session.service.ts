import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuditActions, SessionDto } from '@life-os/contracts';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../common/app-error';
import { ACCESS_TTL_SECONDS, REFRESH_TTL_SECONDS } from '../../common/cookies';
import { randomToken, sha256 } from '../../common/crypto';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { AuditService } from '../audit/audit.service';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

/** 회전 직후 같은 토큰이 다시 오면 다중 탭 경합으로 본다 (재사용 공격으로 보지 않음) */
export const REFRESH_RACE_GRACE_MS = 10_000;

export type RevokeReason = 'ROTATED' | 'LOGOUT' | 'REVOKED_BY_USER' | 'REUSE_DETECTED' | 'PASSWORD_CHANGED' | 'MFA_CHANGED';

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  /** 새 세션(새 family) 발급 */
  async start(tx: Tx | PrismaService, userId: string, userAgent?: string): Promise<IssuedTokens> {
    return this.issue(tx, userId, randomUUID(), userAgent);
  }

  private async issue(tx: Tx | PrismaService, userId: string, familyId: string, userAgent?: string): Promise<IssuedTokens> {
    const refreshToken = randomToken(32);
    const session = await tx.session.create({
      data: {
        userId,
        familyId,
        refreshTokenHash: sha256(refreshToken),
        userAgent: userAgent?.slice(0, 200) ?? null,
        expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
      },
    });
    const accessToken = await this.jwt.signAsync({ sub: userId, sid: session.id }, { expiresIn: ACCESS_TTL_SECONDS });
    return { accessToken, refreshToken, sessionId: session.id };
  }

  /**
   * refresh token 회전.
   * - 활성 토큰: 조건부 갱신(revoked_at IS NULL)으로 정확히 한 요청만 회전에 성공한다.
   * - 회전된 지 10초 이내 토큰: REFRESH_RACE (409) — 다른 탭이 이미 회전함.
   * - 그 외 폐기된 토큰 재사용: 탈취로 간주해 family 전체 폐기.
   */
  async rotate(refreshToken: string | undefined, userAgent?: string): Promise<IssuedTokens> {
    if (!refreshToken) throw new AppError('REFRESH_INVALID', 401, '다시 로그인하세요');
    const now = new Date();
    const session = await this.prisma.session.findUnique({ where: { refreshTokenHash: sha256(refreshToken) } });
    if (!session || session.expiresAt <= now) throw new AppError('REFRESH_INVALID', 401, '다시 로그인하세요');

    if (session.revokedAt) {
      if (session.revokeReason === 'ROTATED' && now.getTime() - session.revokedAt.getTime() < REFRESH_RACE_GRACE_MS) {
        throw new AppError('REFRESH_RACE', 409, '다른 요청이 이미 세션을 갱신했습니다. 다시 시도하세요');
      }
      if (session.revokeReason === 'ROTATED') {
        await this.prisma.$transaction(async (tx) => {
          await this.revokeFamily(tx, session.familyId, 'REUSE_DETECTED');
          await this.audit.record(tx, {
            action: AuditActions.AUTH_REFRESH_REUSE,
            actorId: session.userId,
            entityType: 'session',
            entityId: session.familyId,
          });
        });
      }
      throw new AppError('REFRESH_INVALID', 401, '다시 로그인하세요');
    }

    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'ROTATED', lastUsedAt: now },
      });
      if (count === 0) throw new AppError('REFRESH_RACE', 409, '다른 요청이 이미 세션을 갱신했습니다. 다시 시도하세요');
      return this.issue(tx, session.userId, session.familyId, userAgent ?? session.userAgent ?? undefined);
    });
  }

  /** access token의 sid가 가리키는 세션이 활성인지 확인 (매 요청) */
  async isActive(sessionId: string, userId: string): Promise<boolean> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { userId: true, revokedAt: true, expiresAt: true },
    });
    return !!session && session.userId === userId && !session.revokedAt && session.expiresAt > new Date();
  }

  async revoke(tx: Tx | PrismaService, sessionId: string, reason: RevokeReason): Promise<void> {
    await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: reason } });
  }

  async revokeFamily(tx: Tx | PrismaService, familyId: string, reason: RevokeReason): Promise<void> {
    await tx.session.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date(), revokeReason: reason } });
  }

  /** 사용자의 다른 모든 세션 폐기 (현재 세션의 family는 유지) */
  async revokeOthers(tx: Tx | PrismaService, userId: string, keepSessionId: string, reason: RevokeReason): Promise<void> {
    const keep = await tx.session.findUnique({ where: { id: keepSessionId }, select: { familyId: true } });
    await tx.session.updateMany({
      where: { userId, revokedAt: null, ...(keep && { familyId: { not: keep.familyId } }) },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
  }

  async listActive(userId: string, currentSessionId: string): Promise<SessionDto[]> {
    const sessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
    });
    return sessions.map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      current: s.id === currentSessionId,
    }));
  }
}
