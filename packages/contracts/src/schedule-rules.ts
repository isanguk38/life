/**
 * Phase 3 날짜·주기 규칙 (순수 함수). 날짜는 'YYYY-MM-DD' 문자열, 계산은 UTC 자정 기준.
 * 할 일 반복, 일정 반복 펼치기, 유지보수 다음 예정일, 구독 결제일, 정기결제 후보 탐지에 쓴다.
 */

export type RecurrenceKind = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export type IntervalUnitKind = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

const toUtc = (date: string) => new Date(`${date}T00:00:00.000Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fmt(d);
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** 그 달에 day가 없으면 말일 (예: 2월 31일 → 2월 28/29일) */
export function clampedDate(year: number, month1: number, day: number): string {
  const d = Math.min(day, daysInMonth(year, month1));
  return `${String(year).padStart(4, '0')}-${String(month1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 월 더하기. 기준일(anchorDay, 기본은 date의 일)이 없는 달은 말일로 */
export function addMonths(date: string, months: number, anchorDay?: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  return clampedDate(Math.floor(total / 12), (total % 12) + 1, anchorDay ?? d);
}

export function addInterval(date: string, unit: IntervalUnitKind, count: number): string {
  switch (unit) {
    case 'DAY':
      return addDays(date, count);
    case 'WEEK':
      return addDays(date, count * 7);
    case 'MONTH':
      return addMonths(date, count);
    case 'YEAR':
      return addMonths(date, count * 12);
  }
}

/** 반복 할 일의 다음 마감일. 마감일이 없으면 완료한 날 기준 */
export function nextTaskDue(dueOn: string | null, completedOn: string, recurrence: RecurrenceKind): string | null {
  const base = dueOn ?? completedOn;
  switch (recurrence) {
    case 'NONE':
      return null;
    case 'DAILY':
      return addDays(base, 1);
    case 'WEEKLY':
      return addDays(base, 7);
    case 'MONTHLY':
      return addMonths(base, 1);
    case 'YEARLY':
      return addMonths(base, 12);
  }
}

/**
 * 유지보수 다음 예정일.
 * - COMPLETION: 완료한 날 + 주기
 * - FIXED: 원래 예정일에서 주기만큼 넘기되, 완료한 날보다 뒤가 될 때까지 (늦게 해도 일정 유지, 밀린 회차는 건너뜀)
 */
export function nextMaintenanceDue(
  basis: 'COMPLETION' | 'FIXED',
  unit: IntervalUnitKind,
  count: number,
  previousDue: string,
  doneOn: string,
): string {
  if (basis === 'COMPLETION') return addInterval(doneOn, unit, count);
  let next = addInterval(previousDue, unit, count);
  for (let k = 2; next <= doneOn && k < 10_000; k++) next = addIntervalFrom(previousDue, unit, count * k);
  return next;
}
/** 기준일에서 n배 주기 (월 단위는 기준일의 '일'을 유지해 말일 보정이 누적되지 않게) */
function addIntervalFrom(anchor: string, unit: IntervalUnitKind, total: number): string {
  return addInterval(anchor, unit, total);
}

export interface OccurrenceSource {
  startsOn: string;
  endsOn: string;
  recurrence: RecurrenceKind;
  recurrenceUntil: string | null;
}

/**
 * 반복 일정을 [from, to] 구간에 겹치는 회차로 펼친다. 월·연 반복은 첫 일정의 날짜를 기준으로 계산해 말일 보정이 누적되지 않는다.
 * 안전을 위해 최대 1000회차까지만 본다.
 */
export function expandOccurrences(e: OccurrenceSource, from: string, to: string): { startsOn: string; endsOn: string }[] {
  const lengthDays = Math.round((toUtc(e.endsOn).getTime() - toUtc(e.startsOn).getTime()) / 86_400_000);
  const until = e.recurrenceUntil && e.recurrenceUntil < to ? e.recurrenceUntil : to;
  const out: { startsOn: string; endsOn: string }[] = [];
  const nth = (k: number): string => {
    switch (e.recurrence) {
      case 'NONE':
        return k === 0 ? e.startsOn : '9999-12-31';
      case 'DAILY':
        return addDays(e.startsOn, k);
      case 'WEEKLY':
        return addDays(e.startsOn, 7 * k);
      case 'MONTHLY':
        return addMonths(e.startsOn, k);
      case 'YEARLY':
        return addMonths(e.startsOn, 12 * k);
    }
  };
  // 구간 시작 근처로 건너뛰기 (일·주 반복은 바로 계산)
  let k = 0;
  if (e.recurrence === 'DAILY' || e.recurrence === 'WEEKLY') {
    const step = e.recurrence === 'DAILY' ? 1 : 7;
    const gap = Math.floor((toUtc(from).getTime() - toUtc(e.startsOn).getTime()) / 86_400_000) - lengthDays;
    k = Math.max(0, Math.floor(gap / step));
  }
  for (let i = 0; i < 1000; i++, k++) {
    const start = nth(k);
    if (start > until || start > to) break;
    const end = addDays(start, lengthDays);
    if (end >= from) out.push({ startsOn: start, endsOn: end });
    if (e.recurrence === 'NONE') break;
  }
  return out;
}

/* ───────────── 구독 ───────────── */

export interface BillingRule {
  cycle: 'MONTHLY' | 'YEARLY';
  billingDay: number;
  billingMonth: number | null;
}

/** today 이후(오늘 포함) 첫 결제일 */
export function nextBillingOn(rule: BillingRule, today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  if (rule.cycle === 'MONTHLY') {
    const thisMonth = clampedDate(y, m, rule.billingDay);
    return thisMonth >= today ? thisMonth : addMonths(clampedDate(y, m, 1), 1, rule.billingDay);
  }
  const month = rule.billingMonth ?? 1;
  const thisYear = clampedDate(y, month, rule.billingDay);
  return thisYear >= today ? thisYear : clampedDate(y + 1, month, rule.billingDay);
}

/** today 이전(오늘 포함) 마지막 결제일 */
export function lastBillingOn(rule: BillingRule, today: string): string {
  const next = nextBillingOn(rule, today);
  if (next === today) return today;
  return rule.cycle === 'MONTHLY' ? addMonths(next, -1, rule.billingDay) : addMonths(next, -12, rule.billingDay);
}

/** 월 환산 금액 (연간 결제는 12로 나눠 반올림) */
export function monthlyEquivalent(amount: number, cycle: 'MONTHLY' | 'YEARLY'): number {
  return cycle === 'YEARLY' ? Math.round(amount / 12) : amount;
}

/** 결제한 곳 비교용 정규화 (공백 제거·소문자) */
export function normalizeMerchant(s: string): string {
  return s.replace(/\s+/g, '').toLowerCase();
}

/** 구독 결제로 볼 수 있는 금액 차이 (가격 인상·환율 등) */
export const SUBSCRIPTION_AMOUNT_TOLERANCE = 0.2;

/**
 * 지출 거래가 어느 구독의 결제인지 찾는다: 결제한 곳이 같고 금액이 ±20% 안. 여러 개면 금액이 가장 가까운 것.
 */
export function matchSubscription<T extends { id: string; merchant: string | null; amount: number }>(
  tx: { merchant: string | null; amount: number },
  subs: T[],
): T | null {
  if (!tx.merchant) return null;
  const key = normalizeMerchant(tx.merchant);
  let best: T | null = null;
  for (const s of subs) {
    if (!s.merchant || normalizeMerchant(s.merchant) !== key) continue;
    if (Math.abs(tx.amount - s.amount) > s.amount * SUBSCRIPTION_AMOUNT_TOLERANCE) continue;
    if (!best || Math.abs(tx.amount - s.amount) < Math.abs(tx.amount - best.amount)) best = s;
  }
  return best;
}

export interface RecurringCandidate {
  merchant: string;
  amount: number;
  billingDay: number;
  months: string[];
}

/**
 * 정기결제 후보: 같은 곳에서 비슷한 금액(±10%)이 서로 다른 2개월 이상 나간 지출.
 * 이미 구독으로 등록한 곳은 뺀다.
 */
export function findRecurringCandidates(
  txs: { merchant: string | null; amount: number; occurredOn: string }[],
  registeredMerchants: string[],
): RecurringCandidate[] {
  const registered = new Set(registeredMerchants.map(normalizeMerchant));
  const groups = new Map<string, { merchant: string; amount: number; occurredOn: string }[]>();
  for (const t of txs) {
    if (!t.merchant) continue;
    const key = normalizeMerchant(t.merchant);
    if (!key || registered.has(key)) continue;
    groups.set(key, [...(groups.get(key) ?? []), { merchant: t.merchant, amount: t.amount, occurredOn: t.occurredOn }]);
  }
  const out: RecurringCandidate[] = [];
  for (const rows of groups.values()) {
    rows.sort((a, b) => b.occurredOn.localeCompare(a.occurredOn));
    const latest = rows[0]!;
    const similar = rows.filter((r) => Math.abs(r.amount - latest.amount) <= latest.amount * 0.1);
    const months = [...new Set(similar.map((r) => r.occurredOn.slice(0, 7)))];
    if (months.length >= 2) {
      out.push({ merchant: latest.merchant, amount: latest.amount, billingDay: Number(latest.occurredOn.slice(8, 10)), months: months.sort() });
    }
  }
  return out.sort((a, b) => b.amount - a.amount);
}
