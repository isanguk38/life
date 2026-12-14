import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  MFA_CHALLENGE_MAX_ATTEMPTS,
  MFA_CHALLENGE_TTL_SECONDS,
  MFA_RECOVERY_CODE_COUNT,
  MfaConfirmInput,
  MfaRecoveryCodesDto,
  MfaSetupDto,
  MfaStatusDto,
  parseMfaCode,
} from '@life-os/contracts';
import { AppError } from '../../common/app-error';
import { AuthUser } from '../../common/request-context';
import { randomToken, sha256 } from '../../common/crypto';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from './password.service';
import { IssuedTokens, SessionService } from './session.service';
import { generateRecoveryCode, generateTotpSecret, otpauthUrl, verifyTotp } from './totp';

const invalidCode = () => new AppError('MFA_CODE_INVALID', 400, '코드가 올바르지 않습니다');
const invalidChallenge = () => new AppError('MFA_CHALLENGE_INVALID', 401, '로그인 확인 시간이 지났습니다. 처음부터 다시 로그인하세요');

/**
 * 2단계 인증 (docs/OPERATIONS.md §2).
 * - 같은 코드 재사용 방지: users.totp_last_step보다 큰 구간만 조건부 updateMany로 받아들인다 (동시 요청도 하나만 성공).
 * - 로그인 확인 토큰은 해시만 저장하고, 시도 횟수를 원자적으로 올려 5번까지만 받는다 (IP가 달라도 같은 상한).
 * - 복구 코드는 해시만 저장하고 usedAt IS NULL 조건으로 한 번만 쓴다.
 */
@Injectable()
export class MfaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async status(userId: string): Promise<MfaStatusDto> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { totpEnabledAt: true } });
    const left = user.totpEnabledAt ? await this.prisma.mfaRecoveryCode.count({ where: { userId, usedAt: null } }) : 0;
    return { enabled: !!user.totpEnabledAt, enabledAt: user.totpEnabledAt?.toISOString() ?? null, recoveryCodesLeft: left };
  }

  /** 설정 시작: 비밀번호 확인 후 새 비밀 키를 "설정 중"으로 저장 (다시 부르면 새 키로 바뀐다) */
  async setup(userId: string, password: string): Promise<MfaSetupDto> {
    const user = await this.checkPassword(userId, password);
    if (user.totpEnabledAt) throw new AppError('MFA_ALREADY_ENABLED', 409, '이미 2단계 인증을 쓰고 있습니다');
    const secret = generateTotpSecret();
    await this.prisma.user.update({ where: { id: userId }, data: { totpPendingSecret: secret } });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  }

  /** 앱에 나온 코드로 확인되면 켠다. 다른 기기 세션은 로그아웃, 복구 코드를 한 번만 돌려준다 */
  async enable(auth: AuthUser, code: string, nowMs = Date.now()): Promise<MfaRecoveryCodesDto> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (user.totpEnabledAt) throw new AppError('MFA_ALREADY_ENABLED', 409, '이미 2단계 인증을 쓰고 있습니다');
    if (!user.totpPendingSecret) throw new AppError('MFA_SETUP_MISSING', 409, '설정을 처음부터 다시 시작하세요');
    const step = verifyTotp(user.totpPendingSecret, code, nowMs);
    if (step === null) throw invalidCode();
    return this.prisma.$transaction(async (tx) => {
      const done = await tx.user.updateMany({
        where: { id: auth.userId, totpEnabledAt: null, totpPendingSecret: user.totpPendingSecret },
        data: { totpSecret: user.totpPendingSecret, totpPendingSecret: null, totpEnabledAt: new Date(nowMs), totpLastStep: step },
      });
      if (done.count === 0) throw new AppError('MFA_SETUP_MISSING', 409, '설정이 바뀌었습니다. 처음부터 다시 시작하세요');
      const codes = await this.replaceRecoveryCodes(tx, auth.userId);
      await this.sessions.revokeOthers(tx, auth.userId, auth.sessionId, 'MFA_CHANGED');
      await this.audit.record(tx, { action: AuditActions.AUTH_MFA_ENABLED, actorId: auth.userId, entityType: 'user', entityId: auth.userId });
      return { codes };
    });
  }

  /** 끄기: 비밀번호 + 지금 코드(또는 복구 코드) */
  async disable(auth: AuthUser, input: MfaConfirmInput): Promise<void> {
    await this.checkPassword(auth.userId, input.password);
    await this.prisma.$transaction(async (tx) => {
      await this.consumeCode(tx, auth.userId, input.code);
      await tx.user.update({ where: { id: auth.userId }, data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null } });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: auth.userId } });
      await tx.loginChallenge.deleteMany({ where: { userId: auth.userId } });
      await this.audit.record(tx, { action: AuditActions.AUTH_MFA_DISABLED, actorId: auth.userId, entityType: 'user', entityId: auth.userId });
    });
  }

  /** 복구 코드 새로 만들기 (이전 코드는 모두 무효) */
  async regenerate(auth: AuthUser, input: MfaConfirmInput): Promise<MfaRecoveryCodesDto> {
    await this.checkPassword(auth.userId, input.password);
    return this.prisma.$transaction(async (tx) => {
      await this.consumeCode(tx, auth.userId, input.code);
      const codes = await this.replaceRecoveryCodes(tx, auth.userId);
      await this.audit.record(tx, { action: AuditActions.AUTH_MFA_RECOVERY_REGENERATED, actorId: auth.userId, entityType: 'user', entityId: auth.userId });
      return { codes };
    });
  }

  /** 비밀번호가 맞은 2단계 인증 계정의 로그인 확인 토큰 */
  async createChallenge(userId: string, nowMs = Date.now()): Promise<string> {
    const token = randomToken(32);
    await this.prisma.$transaction(async (tx) => {
      // 지난 확인 토큰 정리 (만료되었거나 다 쓴 것)
      await tx.loginChallenge.deleteMany({ where: { userId, OR: [{ expiresAt: { lt: new Date(nowMs) } }, { consumedAt: { not: null } }] } });
      await tx.loginChallenge.create({
        data: { userId, tokenHash: sha256(token), expiresAt: new Date(nowMs + MFA_CHALLENGE_TTL_SECONDS * 1000) },
      });
    });
    return token;
  }

  /** 확인 토큰 + 코드 → 세션. 시도 횟수는 맞든 틀리든 먼저 올린다 */
  async completeLogin(challengeToken: string, code: string, userAgent?: string, nowMs = Date.now()): Promise<IssuedTokens> {
    const now = new Date(nowMs);
    const challenge = await this.prisma.loginChallenge.findUnique({ where: { tokenHash: sha256(challengeToken) } });
    if (!challenge) throw invalidChallenge();
    const counted = await this.prisma.loginChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: MFA_CHALLENGE_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count === 0) throw invalidChallenge();

    try {
      return await this.prisma.$transaction(async (tx) => {
        const kind = await this.consumeCode(tx, challenge.userId, code, nowMs);
        // 같은 확인 토큰으로 동시에 성공해도 세션은 하나만
        const used = await tx.loginChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: now } });
        if (used.count === 0) throw invalidChallenge();
        if (kind === 'recovery') {
          await this.audit.record(tx, { action: AuditActions.AUTH_MFA_RECOVERY_USED, actorId: challenge.userId, entityType: 'user', entityId: challenge.userId });
        }
        await this.audit.record(tx, { action: AuditActions.AUTH_LOGIN, actorId: challenge.userId, entityType: 'user', entityId: challenge.userId, metadata: { mfa: kind } });
        return this.sessions.start(tx, challenge.userId, userAgent);
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'MFA_CODE_INVALID') {
        await this.audit.record(this.prisma, { action: AuditActions.AUTH_MFA_FAILED, actorId: challenge.userId, entityType: 'user', entityId: challenge.userId });
        throw new AppError('MFA_CODE_INVALID', 401, '코드가 올바르지 않습니다');
      }
      throw error;
    }
  }

  /**
   * 인증 앱 코드 또는 복구 코드를 확인하고 "썼다"고 표시한다 (같은 트랜잭션).
   * 인증 앱 코드는 마지막 구간보다 커야 받는다 — 같은 30초 코드를 두 번 쓰지 못한다.
   */
  private async consumeCode(tx: Tx, userId: string, raw: string, nowMs = Date.now()): Promise<'totp' | 'recovery'> {
    const parsed = parseMfaCode(raw);
    if (!parsed) throw invalidCode();
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { totpSecret: true, totpEnabledAt: true } });
    if (!user.totpEnabledAt || !user.totpSecret) throw new AppError('MFA_NOT_ENABLED', 409, '2단계 인증을 쓰고 있지 않습니다');
    if (parsed.kind === 'totp') {
      const step = verifyTotp(user.totpSecret, parsed.code, nowMs);
      if (step === null) throw invalidCode();
      const ok = await tx.user.updateMany({
        where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
        data: { totpLastStep: step },
      });
      if (ok.count === 0) throw invalidCode();
      return 'totp';
    }
    const ok = await tx.mfaRecoveryCode.updateMany({ where: { userId, codeHash: sha256(parsed.code), usedAt: null }, data: { usedAt: new Date(nowMs) } });
    if (ok.count === 0) throw invalidCode();
    return 'recovery';
  }

  private async replaceRecoveryCodes(tx: Tx, userId: string): Promise<string[]> {
    const codes = new Set<string>();
    while (codes.size < MFA_RECOVERY_CODE_COUNT) codes.add(generateRecoveryCode());
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.createMany({ data: [...codes].map((c) => ({ userId, codeHash: sha256(c) })) });
    return [...codes];
  }

  private async checkPassword(userId: string, password: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.passwords.verify(user.passwordHash, password))) {
      throw new AppError('PASSWORD_INCORRECT', 400, '비밀번호가 올바르지 않습니다');
    }
    return user;
  }
}
