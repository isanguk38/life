import { AppError } from './app-error';

/** 'YYYY-MM-DD' → DATE 컬럼용 Date (UTC 자정) */
export function toDbDate(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

export function toDbDateOrNull(date: string | null | undefined): Date | null | undefined {
  if (date === undefined) return undefined;
  return date === null ? null : toDbDate(date);
}

/** DATE 컬럼 → 'YYYY-MM-DD' */
export function fromDbDate(date: Date): string;
export function fromDbDate(date: Date | null): string | null;
export function fromDbDate(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/**
 * BigInt 금액 → number. 입력 금액은 contracts에서 1조 미만으로 제한되므로
 * 합계도 Number.MAX_SAFE_INTEGER(약 9천조) 안에 머문다. 넘으면 조용히 틀리지 않고 실패한다.
 */
export function money(value: bigint): number;
export function money(value: bigint | null): number | null;
export function money(value: bigint | null): number | null {
  if (value === null) return null;
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new AppError('INTERNAL', 500, '금액이 처리 가능한 범위를 넘었습니다');
  }
  return Number(value);
}

/** (정렬 키, id) 커서 — 최신순 목록의 안정적인 페이지네이션 */
export function encodeCursor(key: string, id: string): string {
  return Buffer.from(`${key}|${id}`).toString('base64url');
}

export function decodeCursor(cursor: string | undefined): { key: string; id: string } | null {
  if (!cursor) return null;
  const [key, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!key || !id) return null;
  return { key, id };
}
