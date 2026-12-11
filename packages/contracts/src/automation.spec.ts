import {
  AUTOMATION_TEMPLATES,
  automationDefinitionSchema,
  automationBackoffMs,
  evaluateCondition,
  nextScheduleSlot,
  renderTemplate,
  resolveActions,
  triggerEventMeta,
  zonedDateTime,
  zonedTimeToUtc,
} from './automation';

describe('automation condition DSL', () => {
  const ctx = { itemName: '휴지', quantityAfter: 1, minQuantity: 2, crossedBelowMin: true, reason: 'CONSUME', merchant: null };

  it('evaluates comparisons, combinators and missing values', () => {
    expect(evaluateCondition(null, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'quantityAfter', op: 'lte', value: 1 }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'quantityAfter', op: 'gt', value: 1 }, ctx)).toBe(false);
    expect(evaluateCondition({ field: 'itemName', op: 'contains', value: '휴' }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'merchant', op: 'exists' }, ctx)).toBe(false);
    expect(evaluateCondition({ field: 'merchant', op: 'eq', value: 'x' }, ctx)).toBe(false);
    expect(evaluateCondition({ field: 'merchant', op: 'neq', value: 'x' }, ctx)).toBe(true);
    expect(evaluateCondition({ field: 'unknown', op: 'gte', value: 0 }, ctx)).toBe(false);
    // 숫자 연산자에 문자열 값 → 거짓 (형 변환 없음)
    expect(evaluateCondition({ field: 'itemName', op: 'gt', value: 0 }, ctx)).toBe(false);
    expect(
      evaluateCondition(
        { all: [{ field: 'crossedBelowMin', op: 'eq', value: true }, { any: [{ field: 'reason', op: 'eq', value: 'DISCARD' }, { not: { field: 'quantityAfter', op: 'gt', value: 5 } }] }] },
        ctx,
      ),
    ).toBe(true);
  });

  it('does not read prototype properties as fields', () => {
    expect(evaluateCondition({ field: 'constructor', op: 'exists' }, {})).toBe(false);
    expect(renderTemplate('{{constructor}}', {})).toBe('');
  });
});

describe('automation definition validation', () => {
  const base = { trigger: { type: 'event', event: 'inventory.changed' }, actions: [{ type: 'notification.create', params: { title: '{{itemName}} 부족' } }] };

  it('accepts all gallery templates', () => {
    for (const t of AUTOMATION_TEMPLATES) expect(automationDefinitionSchema.safeParse(t.definition).success).toBe(true);
  });

  it('rejects unknown fields, wrong operators, wrong value types and unknown template variables', () => {
    const bad = (extra: object) => automationDefinitionSchema.safeParse({ ...base, ...extra });
    expect(bad({ condition: { field: 'amount', op: 'gt', value: 1 } }).success).toBe(false);
    expect(bad({ condition: { field: 'itemName', op: 'gt', value: 1 } }).success).toBe(false);
    expect(bad({ condition: { field: 'quantityAfter', op: 'lte', value: '1' } }).success).toBe(false);
    expect(bad({ condition: { field: 'reason', op: 'eq', value: 'NOPE' } }).success).toBe(false);
    expect(bad({ actions: [{ type: 'notification.create', params: { title: '{{amount}}' } }] }).success).toBe(false);
    expect(bad({ actions: [{ type: 'run.shell', params: {} }] }).success).toBe(false);
    expect(bad({ condition: { field: 'reason', op: 'eq', value: 'CONSUME' } }).success).toBe(true);
  });

  it('limits condition depth and forbids conditions on schedule triggers', () => {
    const deep = { all: [{ any: [{ not: { field: 'quantityAfter', op: 'lt', value: 1 } }] }] };
    expect(automationDefinitionSchema.safeParse({ ...base, condition: deep }).success).toBe(false);
    const schedule = { trigger: { type: 'schedule', schedule: { frequency: 'daily', time: '08:00' } }, actions: base.actions };
    expect(automationDefinitionSchema.safeParse({ ...schedule, actions: [{ type: 'notification.create', params: { title: '{{today}} 점검' } }] }).success).toBe(true);
    expect(automationDefinitionSchema.safeParse({ ...schedule, condition: { field: 'itemName', op: 'exists' } }).success).toBe(false);
    expect(automationDefinitionSchema.safeParse({ ...schedule, trigger: { type: 'schedule', schedule: { frequency: 'weekly', time: '08:00' } } }).success).toBe(false);
  });
});

describe('automation templates', () => {
  it('renders values only, formats money and enum labels, clips long results', () => {
    const fields = triggerEventMeta('subscription.payment_due')!.fields;
    expect(renderTemplate('{{ name }} {{amount}}원 {{missing}}', { name: '넷플릭스', amount: 17000 }, fields)).toBe('넷플릭스 17,000원 ');
    expect(renderTemplate('{{storage}}', { storage: 'FRIDGE' }, triggerEventMeta('food.expiring')!.fields)).toBe('냉장');
    // 템플릿 결과에 다시 {{ }}가 있어도 재해석하지 않는다
    expect(renderTemplate('{{itemName}}', { itemName: '{{constructor}}' })).toBe('{{constructor}}');
    const def = automationDefinitionSchema.parse({
      trigger: { type: 'event', event: 'inventory.changed' },
      actions: [{ type: 'shopping.add_item', params: { name: '{{itemName}}{{itemName}}' } }],
    });
    const [action] = resolveActions(def, { itemName: 'ㄱ'.repeat(50) });
    expect(action!.type === 'shopping.add_item' && action!.params.name.length).toBe(60);
  });
});

describe('automation schedule', () => {
  it('converts wall time in a timezone to UTC, including DST', () => {
    expect(zonedTimeToUtc('2026-12-11', '09:00', 'Asia/Seoul').toISOString()).toBe('2026-12-11T00:00:00.000Z');
    expect(zonedTimeToUtc('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(zonedTimeToUtc('2026-12-01', '09:00', 'America/New_York').toISOString()).toBe('2026-12-01T14:00:00.000Z');
    expect(zonedDateTime('Asia/Seoul', new Date('2026-12-10T16:30:00Z'))).toEqual({ date: '2026-12-11', hour: 1, minute: 30 });
  });

  it('finds the next slot strictly after the given time', () => {
    const tz = 'Asia/Seoul';
    const daily = { frequency: 'daily' as const, time: '08:00' };
    expect(nextScheduleSlot(daily, tz, new Date('2026-12-10T22:00:00Z')).toISOString()).toBe('2026-12-10T23:00:00.000Z');
    expect(nextScheduleSlot(daily, tz, new Date('2026-12-10T23:00:00Z')).toISOString()).toBe('2026-12-11T23:00:00.000Z');
    // 2026-12-11은 금요일 → 다음 토요일 12일 09:00 KST
    expect(nextScheduleSlot({ frequency: 'weekly', weekday: 6, time: '09:00' }, tz, new Date('2026-12-11T01:00:00Z')).toISOString()).toBe('2026-12-12T00:00:00.000Z');
    // 매월 31일 → 2월은 말일
    expect(nextScheduleSlot({ frequency: 'monthly', day: 31, time: '09:00' }, tz, new Date('2027-02-01T00:00:00Z')).toISOString()).toBe('2027-02-28T00:00:00.000Z');
    // 서머타임 시작(2026-03-08)에도 현지 08:00 유지: 전날은 UTC 13시, 당일은 UTC 12시
    expect(nextScheduleSlot(daily, 'America/New_York', new Date('2026-03-07T13:00:00Z')).toISOString()).toBe('2026-03-08T12:00:00.000Z');
  });

  it('backs off exponentially with a cap', () => {
    expect(automationBackoffMs(1)).toBe(5000);
    expect(automationBackoffMs(3)).toBe(20000);
    expect(automationBackoffMs(30)).toBe(30 * 60 * 1000);
  });
});
