/**
 * Phase 2 순수 규칙 (프레임워크·DB 없음). 서버와 클라이언트가 같은 판단을 쓰도록 contracts에 둔다.
 */

/* ───────────── 날짜 ───────────── */

/** 주어진 시간대에서 now의 날짜 (YYYY-MM-DD) */
export function todayIn(timezone: string, now: Date = new Date()): string {
  // en-CA 로케일은 YYYY-MM-DD 형식을 돌려준다
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** 주어진 시간대에서 now의 월 (YYYY-MM) */
export function monthIn(timezone: string, now: Date = new Date()): string {
  return todayIn(timezone, now).slice(0, 7);
}

/** 월의 [시작일, 다음 달 시작일) — 둘 다 YYYY-MM-DD */
export function monthRange(month: string): { start: string; endExclusive: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { start: `${month}-01`, endExclusive: `${next}-01` };
}

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** to − from (일). 둘 다 YYYY-MM-DD */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/* ───────────── 식재료 소비기한 ───────────── */

/** 소비기한 임박 기준 (일) */
export const EXPIRY_SOON_DAYS = 3;

export type ExpiryState = 'expired' | 'today' | 'soon' | 'ok' | 'none';

export function expiryState(expiresOn: string | null, today: string): { state: ExpiryState; daysLeft: number | null } {
  if (!expiresOn) return { state: 'none', daysLeft: null };
  const daysLeft = daysBetween(today, expiresOn);
  if (daysLeft < 0) return { state: 'expired', daysLeft };
  if (daysLeft === 0) return { state: 'today', daysLeft };
  if (daysLeft <= EXPIRY_SOON_DAYS) return { state: 'soon', daysLeft };
  return { state: 'ok', daysLeft };
}

/* ───────────── 재고 ───────────── */

export function isLowStock(quantity: number, minQuantity: number | null): boolean {
  return minQuantity !== null && quantity <= minQuantity;
}

/* ───────────── 공간 계층 ───────────── */

export interface SpaceNode {
  id: string;
  parentId: string | null;
}

/**
 * spaceId를 newParentId 아래로 옮기면 순환이 생기는지.
 * newParentId의 조상 경로에 spaceId가 있으면(또는 자기 자신이면) 순환이다.
 */
export function wouldCreateCycle(nodes: SpaceNode[], spaceId: string, newParentId: string | null): boolean {
  if (newParentId === null) return false;
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  let cursor: string | null = newParentId;
  const seen = new Set<string>();
  while (cursor !== null) {
    if (cursor === spaceId) return true;
    if (seen.has(cursor)) return true; // 이미 손상된 데이터 방어
    seen.add(cursor);
    cursor = parentOf.get(cursor) ?? null;
  }
  return false;
}

/** 노드의 깊이 (최상위 = 1) */
export function depthOf(nodes: SpaceNode[], spaceId: string): number {
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  let depth = 0;
  let cursor: string | null = spaceId;
  const seen = new Set<string>();
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    depth += 1;
    cursor = parentOf.get(cursor) ?? null;
  }
  return depth;
}

/** 노드를 루트로 하는 하위 트리의 높이 (자기 자신 = 1) */
export function subtreeHeight(nodes: SpaceNode[], spaceId: string): number {
  const children = new Map<string, string[]>();
  for (const n of nodes) {
    if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  }
  const walk = (id: string, guard: Set<string>): number => {
    if (guard.has(id)) return 0;
    guard.add(id);
    const kids = children.get(id) ?? [];
    return 1 + (kids.length ? Math.max(...kids.map((k) => walk(k, guard))) : 0);
  };
  return walk(spaceId, new Set());
}

/** 루트부터 해당 공간까지 이름 경로 (예: 집 › 주방 › 상부장) */
export function spacePath<T extends SpaceNode & { name: string }>(nodes: T[], spaceId: string): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const path: string[] = [];
  let cursor = byId.get(spaceId);
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    path.unshift(cursor.name);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return path;
}

/* ───────────── 금액 ───────────── */

/** 통화별 소수 자릿수 (최소 화폐 단위 → 표시 단위) */
export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 0;
  } catch {
    return 0;
  }
}

/** 최소 화폐 단위 정수 → 표시 문자열 (예: 12000 KRW → ₩12,000) */
export function formatMoney(minor: number, currency: string): string {
  const digits = currencyDigits(currency);
  return new Intl.NumberFormat('ko-KR', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    minor / 10 ** digits,
  );
}

/** 사용자가 입력한 표시 단위 금액 문자열 → 최소 화폐 단위 정수. 형식이 틀리면 null */
export function parseMoneyInput(input: string, currency: string): number | null {
  const cleaned = input.replace(/[,\s₩$€¥]/g, '');
  const digits = currencyDigits(currency);
  const re = digits === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${digits}})?$`);
  if (!re.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  const value = Number(whole) * 10 ** digits + Number(frac.padEnd(digits, '0') || '0');
  return Number.isSafeInteger(value) ? value : null;
}

export type BudgetState = 'none' | 'ok' | 'warning' | 'exceeded';

/** 예산 사용 상태: 80% 이상 경고, 100% 초과 초과 */
export function budgetState(expense: number, budget: number | null): { state: BudgetState; ratio: number | null } {
  if (!budget) return { state: 'none', ratio: null };
  const ratio = expense / budget;
  if (ratio > 1) return { state: 'exceeded', ratio };
  if (ratio >= 0.8) return { state: 'warning', ratio };
  return { state: 'ok', ratio };
}
