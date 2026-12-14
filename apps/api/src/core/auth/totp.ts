import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238, HMAC-SHA1, 6자리, 30초). 인증 앱(구글 OTP, Microsoft Authenticator 등) 기본값과 같다.
 * 프레임워크 없는 순수 함수 — 단위 테스트는 RFC 6238 부록 B 값으로 확인한다.
 */
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('base32 문자가 아닙니다');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** 새 비밀 키: 20바이트(160비트, RFC 4226 권장) Base32 */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

/** 구간 번호의 코드 (HOTP, RFC 4226 동적 절단) */
export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(msg).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return (bin % 10 ** digits).toString().padStart(digits, '0');
}

/**
 * 코드를 확인하고 맞은 구간 번호를 돌려준다 (틀리면 null).
 * 시계 차이를 감안해 앞뒤 1구간(±30초)까지 받는다. 재사용 방지는 호출하는 쪽이 lastStep으로 한다.
 */
export function verifyTotp(secretB32: string, code: string, nowMs: number, window = 1): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const secret = base32Decode(secretB32);
  const now = totpStep(nowMs);
  const given = Buffer.from(code);
  let matched: number | null = null;
  // 일찍 끝내지 않고 모든 후보를 비교한다 (시간 차이로 어느 구간인지 새지 않게)
  for (let d = -window; d <= window; d++) {
    const expected = Buffer.from(hotp(secret, now + d));
    if (timingSafeEqual(expected, given) && matched === null) matched = now + d;
  }
  return matched;
}

export function otpauthUrl(secretB32: string, account: string, issuer = 'Life OS'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const q = new URLSearchParams({ secret: secretB32, issuer, algorithm: 'SHA1', digits: String(TOTP_DIGITS), period: String(TOTP_PERIOD_SECONDS) });
  return `otpauth://totp/${label}?${q.toString()}`;
}

/** 복구 코드 "xxxx-xxxx" (소문자·숫자, 헷갈리는 0/o/1/l 제외) */
const RC = 'abcdefghjkmnpqrstuvwxyz23456789';
export function generateRecoveryCode(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += RC[randomInt(RC.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

