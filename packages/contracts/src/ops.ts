import { z } from 'zod';

/* ───────────── Phase 7: 2단계 인증 (TOTP, RFC 6238) ───────────── */

/** 인증 앱의 6자리 숫자. 공백은 무시한다 ("123 456"). */
export const totpCodeSchema = z
  .string()
  .transform((v) => v.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, '6자리 숫자를 입력하세요'));

/** 복구 코드: 소문자·숫자 4자리-4자리 (대소문자·하이픈 유무 무시) */
export const recoveryCodeSchema = z
  .string()
  .transform((v) => v.trim().toLowerCase().replace(/[^a-z0-9]/g, ''))
  .pipe(z.string().regex(/^[a-z0-9]{8}$/, '복구 코드 형식이 아닙니다'))
  .transform((v) => `${v.slice(0, 4)}-${v.slice(4)}`);

/** 로그인·해제에서 받는 코드: 6자리 숫자면 인증 앱 코드, 아니면 복구 코드 */
export const mfaCodeInputSchema = z.string().trim().min(6).max(20);

export type MfaCodeKind = 'totp' | 'recovery';

/** 입력을 인증 앱 코드나 복구 코드로 정리한다. 둘 다 아니면 null */
export function parseMfaCode(raw: string): { kind: MfaCodeKind; code: string } | null {
  const totp = totpCodeSchema.safeParse(raw);
  if (totp.success) return { kind: 'totp', code: totp.data };
  const rec = recoveryCodeSchema.safeParse(raw);
  if (rec.success) return { kind: 'recovery', code: rec.data };
  return null;
}

/** 로그인 응답: 2단계 인증을 켠 계정은 쿠키 대신 짧게 쓰는 확인 토큰을 받는다 */
export type LoginResult = { ok: true } | { mfaRequired: true; challengeToken: string };

export const mfaLoginSchema = z.object({
  challengeToken: z.string().min(32).max(128),
  code: mfaCodeInputSchema,
});
export type MfaLoginInput = z.infer<typeof mfaLoginSchema>;

export const mfaPasswordSchema = z.object({ password: z.string().min(1).max(128) });
export type MfaPasswordInput = z.infer<typeof mfaPasswordSchema>;

export const mfaEnableSchema = z.object({ code: totpCodeSchema });
export type MfaEnableInput = z.infer<typeof mfaEnableSchema>;

/** 끄기·복구 코드 다시 만들기: 비밀번호 + 지금 코드(또는 복구 코드) */
export const mfaConfirmSchema = z.object({
  password: z.string().min(1).max(128),
  code: mfaCodeInputSchema,
});
export type MfaConfirmInput = z.infer<typeof mfaConfirmSchema>;

export interface MfaStatusDto {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
}

export interface MfaSetupDto {
  /** Base32 비밀 키 (앱에 직접 입력용) */
  secret: string;
  /** otpauth:// 주소 (QR로 보여 준다) */
  otpauthUrl: string;
}

export interface MfaRecoveryCodesDto {
  /** 한 번만 보여 준다. 서버는 해시만 저장한다 */
  codes: string[];
}

export const MFA_RECOVERY_CODE_COUNT = 8;
export const MFA_CHALLENGE_TTL_SECONDS = 300;
export const MFA_CHALLENGE_MAX_ATTEMPTS = 5;

/* ───────────── Phase 7: 상태 확인 ───────────── */

export interface ReadinessDto {
  status: 'ok' | 'degraded' | 'down';
  checks: {
    db: 'up' | 'down';
    /** 파일 저장소: 설정 안 함이면 파일 기능만 503 */
    storage: 'up' | 'down' | 'not_configured';
    /** 백그라운드 워커: 5분 넘게 밀린 이벤트가 있으면 lagging */
    worker: 'ok' | 'lagging';
  };
  /** 처리 대기 이벤트 수, 재시도 한도를 넘긴 이벤트 수 */
  outbox: { pending: number; overdue: number; dead: number };
  time: string;
}
