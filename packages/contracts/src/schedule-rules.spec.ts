import {
  addInterval,
  addMonths,
  expandOccurrences,
  findRecurringCandidates,
  lastBillingOn,
  matchSubscription,
  monthlyEquivalent,
  nextBillingOn,
  nextMaintenanceDue,
  nextTaskDue,
} from './schedule-rules';
import { outboxBackoffMs } from './events';
import { agendaQuerySchema, createCalendarEventSchema, createLinkSchema, createSubscriptionSchema } from './connected';

describe('날짜 더하기', () => {
  it('월말 보정: 1월 31일 + 1개월 = 2월 말일 (윤년 포함)', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  });
  it('주기 단위', () => {
    expect(addInterval('2026-12-11', 'DAY', 3)).toBe('2026-12-14');
    expect(addInterval('2026-12-11', 'WEEK', 2)).toBe('2026-12-25');
    expect(addInterval('2026-12-11', 'MONTH', 3)).toBe('2027-03-11');
    expect(addInterval('2028-02-29', 'YEAR', 1)).toBe('2029-02-28');
  });
});

describe('반복 할 일', () => {
  it('마감일 기준 다음 마감일, 마감일이 없으면 완료한 날 기준', () => {
    expect(nextTaskDue('2026-12-11', '2026-12-13', 'WEEKLY')).toBe('2026-12-18');
    expect(nextTaskDue(null, '2026-12-13', 'DAILY')).toBe('2026-12-14');
    expect(nextTaskDue('2026-01-31', '2026-01-31', 'MONTHLY')).toBe('2026-02-28');
    expect(nextTaskDue('2026-12-11', '2026-12-11', 'NONE')).toBeNull();
  });
});

describe('유지보수 다음 예정일', () => {
  it('완료일 기준: 늦게 하면 그만큼 밀린다', () => {
    expect(nextMaintenanceDue('COMPLETION', 'MONTH', 3, '2026-12-01', '2026-12-20')).toBe('2027-03-20');
  });
  it('고정 주기: 늦게 해도 원래 주기 유지, 밀린 회차는 건너뜀', () => {
    expect(nextMaintenanceDue('FIXED', 'MONTH', 1, '2026-12-01', '2026-12-20')).toBe('2027-01-01');
    expect(nextMaintenanceDue('FIXED', 'MONTH', 1, '2026-10-01', '2026-12-20')).toBe('2027-01-01');
    expect(nextMaintenanceDue('FIXED', 'WEEK', 1, '2026-12-01', '2026-11-30')).toBe('2026-12-08');
  });
});

describe('반복 일정 펼치기', () => {
  it('반복 없음: 구간에 겹치면 1회', () => {
    const e = { startsOn: '2026-12-10', endsOn: '2026-12-12', recurrence: 'NONE' as const, recurrenceUntil: null };
    expect(expandOccurrences(e, '2026-12-11', '2026-12-31')).toEqual([{ startsOn: '2026-12-10', endsOn: '2026-12-12' }]);
    expect(expandOccurrences(e, '2026-12-13', '2026-12-31')).toEqual([]);
  });
  it('매주 반복과 종료일', () => {
    const e = { startsOn: '2026-12-01', endsOn: '2026-12-01', recurrence: 'WEEKLY' as const, recurrenceUntil: '2026-12-22' };
    expect(expandOccurrences(e, '2026-12-01', '2026-12-31').map((o) => o.startsOn)).toEqual(['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22']);
  });
  it('먼 과거에 시작한 매일 반복도 구간만 계산한다', () => {
    const e = { startsOn: '2020-01-01', endsOn: '2020-01-01', recurrence: 'DAILY' as const, recurrenceUntil: null };
    const out = expandOccurrences(e, '2026-12-01', '2026-12-03');
    expect(out.map((o) => o.startsOn)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });
  it('매월 31일 반복은 말일 보정이 누적되지 않는다', () => {
    const e = { startsOn: '2026-01-31', endsOn: '2026-01-31', recurrence: 'MONTHLY' as const, recurrenceUntil: null };
    expect(expandOccurrences(e, '2026-01-01', '2026-04-30').map((o) => o.startsOn)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  });
  it('여러 날 일정이 구간 시작 전에 시작해도 포함한다', () => {
    const e = { startsOn: '2026-11-28', endsOn: '2026-12-02', recurrence: 'YEARLY' as const, recurrenceUntil: null };
    expect(expandOccurrences(e, '2026-12-01', '2026-12-31')).toEqual([{ startsOn: '2026-11-28', endsOn: '2026-12-02' }]);
  });
});

describe('구독 결제일', () => {
  const monthly = { cycle: 'MONTHLY' as const, billingDay: 31, billingMonth: null };
  it('매월: 이번 달 결제일이 지났으면 다음 달, 없는 날은 말일', () => {
    expect(nextBillingOn({ ...monthly, billingDay: 15 }, '2026-12-11')).toBe('2026-12-15');
    expect(nextBillingOn({ ...monthly, billingDay: 5 }, '2026-12-11')).toBe('2027-01-05');
    expect(nextBillingOn(monthly, '2027-02-10')).toBe('2027-02-28');
    expect(nextBillingOn({ ...monthly, billingDay: 11 }, '2026-12-11')).toBe('2026-12-11');
  });
  it('매년', () => {
    const yearly = { cycle: 'YEARLY' as const, billingDay: 3, billingMonth: 2 };
    expect(nextBillingOn(yearly, '2026-12-11')).toBe('2027-02-03');
    expect(nextBillingOn(yearly, '2027-01-11')).toBe('2027-02-03');
  });
  it('직전 결제일', () => {
    expect(lastBillingOn({ ...monthly, billingDay: 5 }, '2026-12-11')).toBe('2026-12-05');
    expect(lastBillingOn({ ...monthly, billingDay: 15 }, '2026-12-11')).toBe('2026-11-15');
  });
  it('월 환산', () => {
    expect(monthlyEquivalent(120000, 'YEARLY')).toBe(10000);
    expect(monthlyEquivalent(17000, 'MONTHLY')).toBe(17000);
  });
});

describe('구독 결제 연결', () => {
  const subs = [
    { id: 'a', merchant: 'NETFLIX', amount: 17000 },
    { id: 'b', merchant: '넷플릭스 ', amount: 13500 },
    { id: 'c', merchant: null, amount: 9900 },
  ];
  it('결제한 곳(공백·대소문자 무시)과 금액 ±20%로 찾고 가장 가까운 금액을 고른다', () => {
    expect(matchSubscription({ merchant: 'netflix', amount: 17000 }, subs)?.id).toBe('a');
    expect(matchSubscription({ merchant: 'Net flix', amount: 19000 }, subs)?.id).toBe('a');
    expect(matchSubscription({ merchant: '넷플릭스', amount: 13500 }, subs)?.id).toBe('b');
  });
  it('금액 차이가 크거나 결제한 곳이 없으면 연결하지 않는다', () => {
    expect(matchSubscription({ merchant: 'NETFLIX', amount: 30000 }, subs)).toBeNull();
    expect(matchSubscription({ merchant: null, amount: 9900 }, subs)).toBeNull();
  });
});

describe('정기결제 후보', () => {
  it('같은 곳·비슷한 금액이 2개월 이상이면 후보, 등록된 곳은 제외', () => {
    const txs = [
      { merchant: '유튜브', amount: 14900, occurredOn: '2026-10-03' },
      { merchant: '유튜브', amount: 14900, occurredOn: '2026-11-03' },
      { merchant: '스타벅스', amount: 4500, occurredOn: '2026-11-01' },
      { merchant: '스타벅스', amount: 4500, occurredOn: '2026-11-20' },
      { merchant: '넷플릭스', amount: 17000, occurredOn: '2026-10-05' },
      { merchant: '넷플릭스', amount: 17000, occurredOn: '2026-11-05' },
      { merchant: '통신비', amount: 50000, occurredOn: '2026-10-25' },
      { merchant: '통신비', amount: 80000, occurredOn: '2026-11-25' },
    ];
    expect(findRecurringCandidates(txs, ['넷플릭스'])).toEqual([{ merchant: '유튜브', amount: 14900, billingDay: 3, months: ['2026-10', '2026-11'] }]);
  });
});

describe('Outbox 재시도 간격', () => {
  it('지수 백오프, 최대 10분', () => {
    expect(outboxBackoffMs(1)).toBe(1000);
    expect(outboxBackoffMs(4)).toBe(8000);
    expect(outboxBackoffMs(30)).toBe(600000);
  });
});

describe('Phase 3 스키마', () => {
  it('일정: 끝이 시작보다 빠르면 거부, 조회 구간 62일 제한', () => {
    expect(createCalendarEventSchema.safeParse({ title: 'a', startsOn: '2026-12-11', endsOn: '2026-12-10' }).success).toBe(false);
    expect(createCalendarEventSchema.safeParse({ title: 'a', startsOn: '2026-12-11', startTime: '10:00', endTime: '09:00' }).success).toBe(false);
    expect(createCalendarEventSchema.safeParse({ title: 'a', startsOn: '2026-12-11', startTime: '09:00', endTime: '10:00' }).success).toBe(true);
    expect(agendaQuerySchema.safeParse({ from: '2026-12-01', to: '2027-03-01' }).success).toBe(false);
  });
  it('구독: 연간 결제는 결제 월 필수', () => {
    expect(createSubscriptionSchema.safeParse({ name: 'a', amount: 1000, cycle: 'YEARLY', billingDay: 1 }).success).toBe(false);
    expect(createSubscriptionSchema.safeParse({ name: 'a', amount: 1000, cycle: 'YEARLY', billingDay: 1, billingMonth: 3 }).success).toBe(true);
  });
  it('연결: 자기 자신과는 연결 불가', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(createLinkSchema.safeParse({ source: { type: 'task', id }, target: { type: 'task', id } }).success).toBe(false);
  });
});
