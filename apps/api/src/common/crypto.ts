import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 추측 불가능한 토큰 (기본 256bit, base64url) */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** 토큰 저장용 SHA-256 해시 (hex 64자) */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** 길이가 달라도 안전한 상수 시간 비교 */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
