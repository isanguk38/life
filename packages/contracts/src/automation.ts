import { z } from 'zod';
import { TaskPriorities } from './connected';
import type { DomainEventType } from './events';
import { DOCUMENT_CATEGORY_LABEL } from './advanced';
import { FOOD_STORAGE_LABEL, MOVEMENT_REASON_LABEL } from './life';
import type { ModuleKey } from './modules';

/**
 * Phase 4 자동화(LifeFlow) 계약: 규칙 DSL, 조건 평가·템플릿·스케줄 계산(순수 함수), 알림, DTO.
 * 설계: docs/AUTOMATION_ENGINE.md. 조건·템플릿은 eval 없이 허용된 필드와 연산자만 해석한다.
 */

/* ───────────── 트리거 이벤트 카탈로그 ───────────── */

export type FieldType = 'number' | 'money' | 'string' | 'boolean' | 'enum';

export interface TriggerField {
  key: string;
  label: string;
  type: FieldType;
  /** enum 필드의 값 → 표시 이름 */
  options?: Record<string, string>;
}

export interface TriggerEventMeta {
  label: string;
  /** 이 이벤트를 내는 모듈 (꺼져 있으면 규칙을 저장할 수 없다) */
  module: ModuleKey;
  /** 알림을 눌렀을 때 이동할 화면 */
  link: string;
  fields: TriggerField[];
  /** Dry Run에서 최근 실제 이벤트가 없을 때 쓰는 예시 값 */
  sample: Record<string, unknown>;
}

const n = (key: string, label: string): TriggerField => ({ key, label, type: 'number' });
const money = (key: string, label: string): TriggerField => ({ key, label, type: 'money' });
const str = (key: string, label: string): TriggerField => ({ key, label, type: 'string' });
const bool = (key: string, label: string): TriggerField => ({ key, label, type: 'boolean' });
const en = (key: string, label: string, options: Record<string, string>): TriggerField => ({ key, label, type: 'enum', options });

export const AUTOMATION_TRIGGER_EVENTS = {
  'inventory.changed': {
    label: '재고 수량이 바뀌면',
    module: 'inventory',
    link: '/m/inventory',
    fields: [
      str('itemName', '물건 이름'),
      n('quantityAfter', '변동 후 수량'),
      n('delta', '변동량'),
      n('minQuantity', '최소 수량'),
      bool('belowMin', '최소 수량 이하'),
      bool('crossedBelowMin', '이번에 최소 수량 이하가 됨'),
      en('reason', '변동 이유', MOVEMENT_REASON_LABEL),
    ],
    sample: { itemId: '00000000-0000-4000-8000-000000000001', itemName: '휴지', delta: -1, quantityAfter: 1, minQuantity: 2, reason: 'CONSUME', belowMin: true, crossedBelowMin: true },
  },
  'food.expiring': {
    label: '소비기한이 다가오면 (매일 아침)',
    module: 'food',
    link: '/m/food',
    fields: [str('itemName', '식재료 이름'), n('daysLeft', '남은 날'), str('expiresOn', '소비기한'), en('storage', '보관', FOOD_STORAGE_LABEL)],
    sample: { batchId: '00000000-0000-4000-8000-000000000002', itemId: '00000000-0000-4000-8000-000000000001', itemName: '우유', expiresOn: '2026-12-14', daysLeft: 3, storage: 'FRIDGE' },
  },
  'transaction.created': {
    label: '거래가 기록되면',
    module: 'finance',
    link: '/m/finance',
    fields: [
      en('kind', '구분', { INCOME: '수입', EXPENSE: '지출' }),
      money('amount', '금액'),
      str('merchant', '결제한 곳'),
      str('category', '카테고리'),
      en('categorySource', '카테고리 정한 방법', { MANUAL: '직접 고름', MEMORY: '전에 고른 값', DICTIONARY: '브랜드 사전', MODEL: 'AI 분류' }),
      str('occurredOn', '날짜'),
    ],
    sample: {
      transactionId: '00000000-0000-4000-8000-000000000003',
      kind: 'EXPENSE',
      amount: 120000,
      merchant: '이마트 성수점',
      occurredOn: '2026-12-11',
      sourceType: 'notification',
      category: '장보기',
      categorySource: 'DICTIONARY',
    },
  },
  'subscription.payment_due': {
    label: '구독 결제일이 다가오면 (매일 아침)',
    module: 'subscription',
    link: '/m/subscription',
    fields: [str('name', '구독 이름'), money('amount', '금액'), n('daysLeft', '남은 날'), str('dueOn', '결제일')],
    sample: { subscriptionId: '00000000-0000-4000-8000-000000000004', name: '넷플릭스', amount: 17000, dueOn: '2026-12-12', daysLeft: 1 },
  },
  'maintenance.due': {
    label: '유지보수 예정일이 다가오면 (매일 아침)',
    module: 'maintenance',
    link: '/m/maintenance',
    fields: [str('name', '유지보수 이름'), n('daysLeft', '남은 날 (지나면 음수)'), str('dueOn', '예정일')],
    sample: { ruleId: '00000000-0000-4000-8000-000000000005', name: '에어컨 필터 청소', dueOn: '2026-12-11', daysLeft: 0 },
  },
  'maintenance.completed': {
    label: '유지보수를 완료하면',
    module: 'maintenance',
    link: '/m/maintenance',
    fields: [str('name', '유지보수 이름'), money('cost', '비용'), str('doneOn', '완료일'), str('nextDueOn', '다음 예정일')],
    sample: { ruleId: '00000000-0000-4000-8000-000000000005', name: '에어컨 필터 청소', historyId: '00000000-0000-4000-8000-000000000006', doneOn: '2026-12-11', nextDueOn: '2027-01-11', cost: null, transactionId: null },
  },
  'task.created': {
    label: '할 일이 추가되면',
    module: 'tasks',
    link: '/m/tasks',
    fields: [str('title', '할 일')],
    sample: { taskId: '00000000-0000-4000-8000-000000000007', title: '분리수거' },
  },
  'task.completed': {
    label: '할 일을 완료하면',
    module: 'tasks',
    link: '/m/tasks',
    fields: [str('title', '할 일')],
    sample: { taskId: '00000000-0000-4000-8000-000000000007', title: '분리수거', nextTaskId: null },
  },
  'vehicle.due': {
    label: '자동차 검사·보험 만료가 다가오면 (매일 아침)',
    module: 'vehicle',
    link: '/m/vehicle',
    fields: [str('name', '자동차'), en('kind', '종류', { inspection: '정기 검사', insurance: '보험' }), n('daysLeft', '남은 날 (지나면 음수)'), str('dueOn', '만료일')],
    sample: { vehicleId: '00000000-0000-4000-8000-000000000008', name: '우리 차', kind: 'inspection', dueOn: '2026-12-18', daysLeft: 7 },
  },
  'document.expiring': {
    label: '문서 유효기간이 다가오면 (매일 아침)',
    module: 'documents',
    link: '/m/documents',
    fields: [str('title', '문서 이름'), en('category', '종류', DOCUMENT_CATEGORY_LABEL), n('daysLeft', '남은 날 (지나면 음수)'), str('expiresOn', '만료일')],
    sample: { documentId: '00000000-0000-4000-8000-000000000009', title: '냉장고 보증서', category: 'WARRANTY', expiresOn: '2027-01-10', daysLeft: 30 },
  },
} satisfies Partial<Record<DomainEventType, TriggerEventMeta>>;

export type AutomationTriggerEvent = keyof typeof AUTOMATION_TRIGGER_EVENTS;
export const AutomationTriggerEvents = Object.keys(AUTOMATION_TRIGGER_EVENTS) as AutomationTriggerEvent[];

export function triggerEventMeta(event: string): TriggerEventMeta | undefined {
  return (AUTOMATION_TRIGGER_EVENTS as Record<string, TriggerEventMeta>)[event];
}

/* ───────────── 규칙 DSL ───────────── */

export const ConditionOps = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'exists'] as const;
export type ConditionOp = (typeof ConditionOps)[number];
export const CONDITION_OP_LABEL: Record<ConditionOp, string> = {
  eq: '같음',
  neq: '같지 않음',
  gt: '보다 큼',
  gte: '이상',
  lt: '보다 작음',
  lte: '이하',
  contains: '포함',
  exists: '값이 있음',
};

/** 필드 종류별 허용 연산자 */
export const OPS_BY_TYPE: Record<FieldType, ConditionOp[]> = {
  number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'exists'],
  money: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'exists'],
  string: ['eq', 'neq', 'contains', 'exists'],
  boolean: ['eq'],
  enum: ['eq', 'neq'],
};

export interface Comparison {
  field: string;
  op: ConditionOp;
  value?: string | number | boolean | null;
}
export type Condition = Comparison | { all: Condition[] } | { any: Condition[] } | { not: Condition };

const comparisonSchema = z.object({
  field: z.string().min(1).max(40),
  op: z.enum(ConditionOps),
  value: z.union([z.string().max(100), z.number(), z.boolean(), z.null()]).optional(),
});

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    comparisonSchema,
    z.object({ all: z.array(conditionSchema).min(1).max(10) }),
    z.object({ any: z.array(conditionSchema).min(1).max(10) }),
    z.object({ not: conditionSchema }),
  ]),
);

export const ScheduleFrequencies = ['daily', 'weekly', 'monthly'] as const;
export type ScheduleFrequency = (typeof ScheduleFrequencies)[number];
export const WEEKDAY_LABEL = ['일', '월', '화', '수', '목', '금', '토'] as const;

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM 형식이어야 합니다');

export const scheduleSchema = z
  .object({
    frequency: z.enum(ScheduleFrequencies),
    time: timeSchema,
    /** 매주: 0=일요일 … 6=토요일 */
    weekday: z.number().int().min(0).max(6).optional(),
    /** 매월: 1~31 (그 달에 없는 날이면 말일) */
    day: z.number().int().min(1).max(31).optional(),
  })
  .superRefine((s, ctx) => {
    if (s.frequency === 'weekly' && s.weekday === undefined) ctx.addIssue({ code: 'custom', path: ['weekday'], message: '요일을 고르세요' });
    if (s.frequency === 'monthly' && s.day === undefined) ctx.addIssue({ code: 'custom', path: ['day'], message: '날짜를 고르세요' });
  });
export type Schedule = z.infer<typeof scheduleSchema>;

export const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('event'), event: z.enum(AutomationTriggerEvents as [AutomationTriggerEvent, ...AutomationTriggerEvent[]]) }),
  z.object({ type: z.literal('schedule'), schedule: scheduleSchema }),
  z.object({ type: z.literal('manual') }),
]);
export type AutomationTrigger = z.infer<typeof triggerSchema>;

const templateText = (max: number) => z.string().trim().min(1, '내용을 입력하세요').max(max);

export const Recipients = ['all', 'owner'] as const;
export const RECIPIENT_LABEL: Record<(typeof Recipients)[number], string> = { all: '모든 멤버', owner: '규칙 만든 사람' };

export const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('notification.create'),
    params: z.object({ recipients: z.enum(Recipients).default('all'), title: templateText(120), body: z.string().trim().max(500).optional() }),
  }),
  z.object({
    type: z.literal('tasks.create_task'),
    params: z.object({
      title: templateText(120),
      /** 실행일 기준 마감일 (null이면 마감 없음) */
      dueInDays: z.number().int().min(0).max(365).nullable().default(0),
      priority: z.enum(TaskPriorities).default('NORMAL'),
      assignee: z.enum(['none', 'owner']).default('none'),
    }),
  }),
  z.object({
    type: z.literal('shopping.add_item'),
    params: z.object({
      name: templateText(60),
      quantity: z.number().int().min(1).max(999).default(1),
      /** 트리거에 물건(itemId)이 있으면 장보기 항목을 그 물건에 연결 (구매 시 재고 입고) */
      linkItem: z.boolean().default(true),
    }),
  }),
]);
export type AutomationAction = z.infer<typeof actionSchema>;
export type AutomationActionType = AutomationAction['type'];

/** 액션 허용 목록 (Action Executor는 이 목록만 실행) */
export const AUTOMATION_ACTIONS: Record<AutomationActionType, { label: string; module: ModuleKey }> = {
  'notification.create': { label: '알림 보내기', module: 'automation' },
  'tasks.create_task': { label: '할 일 만들기', module: 'tasks' },
  'shopping.add_item': { label: '장보기에 추가', module: 'shopping' },
};
export const AutomationActionTypes = Object.keys(AUTOMATION_ACTIONS) as AutomationActionType[];

export const MAX_CONDITION_DEPTH = 3;
export const MAX_CONDITION_LEAVES = 10;

export const automationDefinitionSchema = z
  .object({
    version: z.literal(1).default(1),
    trigger: triggerSchema,
    condition: conditionSchema.nullable().default(null),
    actions: z.array(actionSchema).min(1, '할 일을 하나 이상 추가하세요').max(5),
  })
  .superRefine((def, ctx) => {
    for (const issue of definitionIssues(def)) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
export type AutomationDefinition = z.output<typeof automationDefinitionSchema>;

/** 트리거가 제공하는 필드 (스케줄·직접 실행은 없음) */
export function fieldsForTrigger(trigger: AutomationTrigger): TriggerField[] {
  return trigger.type === 'event' ? (triggerEventMeta(trigger.event)?.fields ?? []) : [];
}

/** 템플릿에서 쓸 수 있는 변수 이름 */
export function templateVariables(trigger: AutomationTrigger): string[] {
  return ['today', ...fieldsForTrigger(trigger).map((f) => f.key)];
}

interface DefinitionIssue {
  path: (string | number)[];
  message: string;
}

/** 스키마 모양 외의 의미 검증: 필드가 트리거에 있는지, 연산자·값 종류, 조건 깊이, 템플릿 변수 */
export function definitionIssues(def: { trigger: AutomationTrigger; condition: Condition | null; actions: AutomationAction[] }): DefinitionIssue[] {
  const issues: DefinitionIssue[] = [];
  const fields = new Map(fieldsForTrigger(def.trigger).map((f) => [f.key, f]));
  let leaves = 0;
  const walk = (c: Condition, path: (string | number)[], depth: number) => {
    if (depth > MAX_CONDITION_DEPTH) {
      issues.push({ path, message: `조건은 ${MAX_CONDITION_DEPTH}단계까지만 묶을 수 있습니다` });
      return;
    }
    if ('all' in c) return c.all.forEach((x, i) => walk(x, [...path, 'all', i], depth + 1));
    if ('any' in c) return c.any.forEach((x, i) => walk(x, [...path, 'any', i], depth + 1));
    if ('not' in c) return walk(c.not, [...path, 'not'], depth + 1);
    leaves++;
    const field = fields.get(c.field);
    if (!field) return issues.push({ path: [...path, 'field'], message: `이 트리거에는 '${c.field}' 값이 없습니다` });
    if (!OPS_BY_TYPE[field.type].includes(c.op)) return issues.push({ path: [...path, 'op'], message: `'${field.label}'에는 '${CONDITION_OP_LABEL[c.op]}' 조건을 쓸 수 없습니다` });
    if (c.op === 'exists') return;
    const v = c.value;
    const ok =
      field.type === 'number' || field.type === 'money'
        ? typeof v === 'number' && Number.isFinite(v)
        : field.type === 'boolean'
          ? typeof v === 'boolean'
          : field.type === 'enum'
            ? typeof v === 'string' && Object.hasOwn(field.options ?? {}, v)
            : typeof v === 'string' && v.trim().length > 0;
    if (!ok) issues.push({ path: [...path, 'value'], message: `'${field.label}'에 맞는 값을 입력하세요` });
  };
  if (def.condition) {
    if (def.trigger.type !== 'event') issues.push({ path: ['condition'], message: '정해진 시간·직접 실행 규칙에는 조건을 둘 수 없습니다' });
    else walk(def.condition, ['condition'], 1);
  }
  if (leaves > MAX_CONDITION_LEAVES) issues.push({ path: ['condition'], message: `조건은 ${MAX_CONDITION_LEAVES}개까지 둘 수 있습니다` });

  const vars = new Set(templateVariables(def.trigger));
  def.actions.forEach((a, i) => {
    for (const [key, value] of Object.entries(a.params)) {
      if (typeof value !== 'string') continue;
      for (const name of templatePlaceholders(value)) {
        if (!vars.has(name)) issues.push({ path: ['actions', i, 'params', key], message: `{{${name}}}는 이 트리거에서 쓸 수 없는 값입니다` });
      }
    }
  });
  return issues;
}

/* ───────────── 평가·템플릿 (순수 함수) ───────────── */

export type TriggerContext = Record<string, unknown>;

function compare(actual: unknown, op: ConditionOp, expected: Comparison['value']): boolean {
  if (op === 'exists') return actual !== null && actual !== undefined && actual !== '';
  if (actual === null || actual === undefined) return op === 'neq' ? expected !== null && expected !== undefined : false;
  switch (op) {
    case 'eq':
      return typeof actual === 'string' && typeof expected === 'string' ? actual.trim() === expected.trim() : actual === expected;
    case 'neq':
      return typeof actual === 'string' && typeof expected === 'string' ? actual.trim() !== expected.trim() : actual !== expected;
    case 'contains':
      return typeof actual === 'string' && typeof expected === 'string' && actual.toLowerCase().includes(expected.toLowerCase().trim());
    case 'gt':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'lt':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
  }
}

/** 조건 평가. null(조건 없음)은 항상 참 */
export function evaluateCondition(condition: Condition | null, ctx: TriggerContext): boolean {
  if (!condition) return true;
  if ('all' in condition) return condition.all.every((c) => evaluateCondition(c, ctx));
  if ('any' in condition) return condition.any.some((c) => evaluateCondition(c, ctx));
  if ('not' in condition) return !evaluateCondition(condition.not, ctx);
  return compare(Object.hasOwn(ctx, condition.field) ? ctx[condition.field] : undefined, condition.op, condition.value);
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g;

export function templatePlaceholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!);
}

/** {{name}} 값 치환만 한다 (표현식 없음). 금액은 천 단위 구분, 알 수 없는 변수·빈 값은 빈 문자열 */
export function renderTemplate(text: string, ctx: TriggerContext, fields: TriggerField[] = []): string {
  const types = new Map(fields.map((f) => [f.key, f]));
  return text.replace(PLACEHOLDER, (_, name: string) => {
    const v = Object.hasOwn(ctx, name) ? ctx[name] : undefined;
    if (v === null || v === undefined) return '';
    const field = types.get(name);
    if (field?.type === 'money' && typeof v === 'number') return v.toLocaleString('ko-KR');
    if (field?.type === 'enum' && typeof v === 'string') return field.options?.[v] ?? v;
    if (field?.type === 'boolean') return v ? '예' : '아니오';
    return String(v);
  });
}

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

/** 규칙의 액션을 트리거 값으로 채운다 (실행 단계·Dry Run 공통). 채운 뒤 길이 제한을 다시 맞춘다 */
export function resolveActions(def: Pick<AutomationDefinition, 'trigger' | 'actions'>, ctx: TriggerContext): AutomationAction[] {
  const fields = fieldsForTrigger(def.trigger);
  const r = (text: string, max: number) => clip(renderTemplate(text, ctx, fields).trim(), max);
  return def.actions.map((a): AutomationAction => {
    switch (a.type) {
      case 'notification.create':
        return { type: a.type, params: { ...a.params, title: r(a.params.title, 120) || '자동화 알림', body: a.params.body ? r(a.params.body, 500) : undefined } };
      case 'tasks.create_task':
        return { type: a.type, params: { ...a.params, title: r(a.params.title, 120) || '자동으로 만든 할 일' } };
      case 'shopping.add_item':
        return { type: a.type, params: { ...a.params, name: r(a.params.name, 60) || '장보기 항목' } };
    }
  });
}

/* ───────────── 스케줄 (시간대 고려) ───────────── */

function tzParts(timezone: string, ts: number) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ts));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') };
}

function tzOffsetMs(timezone: string, ts: number): number {
  const p = tzParts(timezone, ts);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/** 시간대의 벽시계 시각(YYYY-MM-DD HH:MM) → UTC 시각. 서머타임으로 없는 시각은 앞으로 밀린다 */
export function zonedTimeToUtc(date: string, time: string, timezone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const o1 = tzOffsetMs(timezone, guess);
  let t = guess - o1;
  const o2 = tzOffsetMs(timezone, t);
  if (o2 !== o1) t = guess - o2;
  return new Date(t);
}

/** UTC 시각 → 시간대의 날짜(YYYY-MM-DD)·시·분 */
export function zonedDateTime(timezone: string, at: Date): { date: string; hour: number; minute: number } {
  const p = tzParts(timezone, at.getTime());
  const pad = (v: number) => String(v).padStart(2, '0');
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, hour: p.hour, minute: p.minute };
}

function plusDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function matchesSchedule(s: Schedule, date: string): boolean {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  if (s.frequency === 'daily') return true;
  if (s.frequency === 'weekly') return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === s.weekday;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d === Math.min(s.day ?? 1, lastDay);
}

/** after 이후(초과) 첫 실행 시각. 매월 31일 → 짧은 달은 말일 */
export function nextScheduleSlot(s: Schedule, timezone: string, after: Date): Date {
  const start = zonedDateTime(timezone, after).date;
  for (let i = -1; i <= 370; i++) {
    const date = plusDays(start, i);
    if (!matchesSchedule(s, date)) continue;
    const slot = zonedTimeToUtc(date, s.time, timezone);
    if (slot.getTime() > after.getTime()) return slot;
  }
  throw new Error('다음 실행 시각을 찾을 수 없습니다');
}

export function describeSchedule(s: Schedule): string {
  if (s.frequency === 'daily') return `매일 ${s.time}`;
  if (s.frequency === 'weekly') return `매주 ${WEEKDAY_LABEL[s.weekday ?? 0]}요일 ${s.time}`;
  return `매월 ${s.day}일 ${s.time}`;
}

export function describeTrigger(t: AutomationTrigger): string {
  if (t.type === 'event') return triggerEventMeta(t.event)?.label ?? t.event;
  if (t.type === 'schedule') return describeSchedule(t.schedule);
  return '직접 실행할 때';
}

/* ───────────── 실행 안전장치 상수 ───────────── */

/** 액션 실패 재시도 한도 (넘으면 실행 FAILED, 사람이 다시 시도) */
export const AUTOMATION_MAX_ATTEMPTS = 5;
/** 규칙당 1시간 실행 한도 (넘으면 SKIPPED rate_limited) */
export const AUTOMATION_RUNS_PER_HOUR = 30;
/** 자동화가 낸 이벤트로 다시 자동화가 도는 연쇄 깊이 한도 */
export const AUTOMATION_MAX_CHAIN_DEPTH = 3;
/** 스케줄러 일일 작업(소비기한·결제일·유지보수 예정)을 시작하는 Workspace 현지 시각 */
export const DAILY_JOB_HOUR = 7;
/** 액션 1개 실행 시간 한도 (DB statement_timeout) */
export const AUTOMATION_ACTION_TIMEOUT_MS = 5000;

export function automationBackoffMs(attempts: number): number {
  return Math.min(5000 * 2 ** Math.max(0, attempts - 1), 30 * 60 * 1000);
}

export const AutomationRunStatuses = ['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED'] as const;
export type AutomationRunStatus = (typeof AutomationRunStatuses)[number];
export const RUN_STATUS_LABEL: Record<AutomationRunStatus, string> = {
  PENDING: '대기',
  RUNNING: '실행 중',
  SUCCEEDED: '성공',
  FAILED: '실패',
  SKIPPED: '건너뜀',
};

export const SkipReasons = ['rule_disabled', 'owner_forbidden', 'module_disabled', 'rate_limited', 'loop_detected'] as const;
export type SkipReason = (typeof SkipReasons)[number];
export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  rule_disabled: '규칙이 꺼져 있음',
  owner_forbidden: '만든 사람에게 실행 권한이 없음',
  module_disabled: '자동화 모듈이 꺼져 있음',
  rate_limited: '1시간 실행 한도 초과',
  loop_detected: '자동화가 서로를 반복 실행해 멈춤',
};

/* ───────────── API 스키마 ───────────── */

export const createAutomationSchema = z.object({
  name: z.string().trim().min(1, '이름을 입력하세요').max(60),
  enabled: z.boolean().default(true),
  definition: automationDefinitionSchema,
});

export const updateAutomationSchema = z.object({
  /** 읽어 온 버전 (다르면 409 VERSION_CONFLICT) */
  version: z.number().int().min(0),
  name: z.string().trim().min(1).max(60).optional(),
  enabled: z.boolean().optional(),
  definition: automationDefinitionSchema.optional(),
});

export const automationDryRunSchema = z.object({
  definition: automationDefinitionSchema,
  /** 이 이벤트로 시험 (없으면 같은 종류의 최근 이벤트, 그것도 없으면 예시 값) */
  eventId: z.string().uuid().optional(),
});

export const automationRunsQuerySchema = z.object({
  ruleId: z.string().uuid().optional(),
  status: z.enum(AutomationRunStatuses).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export interface AutomationRuleDto {
  id: string;
  name: string;
  enabled: boolean;
  definition: AutomationDefinition;
  nextRunAt: string | null;
  ownerId: string | null;
  ownerName: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  lastRun: { id: string; status: AutomationRunStatus; createdAt: string } | null;
}

export interface AutomationRunStepDto {
  position: number;
  actionType: AutomationActionType;
  params: Record<string, unknown>;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  result: Record<string, unknown> | null;
  error: string | null;
  attempts: number;
  finishedAt: string | null;
}

export interface AutomationRunDto {
  id: string;
  ruleId: string;
  ruleName: string;
  triggerType: 'EVENT' | 'SCHEDULE' | 'MANUAL';
  triggerLabel: string;
  status: AutomationRunStatus;
  skipReason: SkipReason | null;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface AutomationRunDetailDto extends AutomationRunDto {
  context: Record<string, unknown>;
  steps: AutomationRunStepDto[];
}

export interface AutomationDryRunDto {
  matched: boolean;
  source: 'event' | 'sample' | 'none';
  eventId: string | null;
  context: Record<string, unknown>;
  actions: { position: number; type: AutomationActionType; label: string; params: Record<string, unknown>; available: boolean; unavailableReason: string | null }[];
}

/* ───────────── 알림 ───────────── */

export const notificationQuerySchema = z.object({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export interface NotificationDto {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListDto {
  items: NotificationDto[];
  unreadCount: number;
}

/* ───────────── 템플릿 갤러리 ───────────── */

export interface AutomationTemplate {
  key: string;
  name: string;
  description: string;
  definition: z.input<typeof automationDefinitionSchema>;
}

export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  {
    key: 'low-stock-shopping',
    name: '재고 부족 → 장보기 추가',
    description: '물건이 최소 수량 이하로 떨어지면 장보기 목록에 넣습니다',
    definition: {
      trigger: { type: 'event', event: 'inventory.changed' },
      condition: { field: 'crossedBelowMin', op: 'eq', value: true },
      actions: [{ type: 'shopping.add_item', params: { name: '{{itemName}}', quantity: 1, linkItem: true } }],
    },
  },
  {
    key: 'food-expiring',
    name: '소비기한 3일 전 알림',
    description: '소비기한이 3일 남은 식재료를 아침에 알려 줍니다',
    definition: {
      trigger: { type: 'event', event: 'food.expiring' },
      condition: { field: 'daysLeft', op: 'eq', value: 3 },
      actions: [{ type: 'notification.create', params: { recipients: 'all', title: '{{itemName}} 소비기한이 3일 남았어요', body: '{{expiresOn}}까지 · {{storage}}' } }],
    },
  },
  {
    key: 'subscription-due',
    name: '구독 결제 하루 전 알림',
    description: '내일 결제될 구독을 알려 줍니다',
    definition: {
      trigger: { type: 'event', event: 'subscription.payment_due' },
      condition: { field: 'daysLeft', op: 'eq', value: 1 },
      actions: [{ type: 'notification.create', params: { recipients: 'all', title: '내일 {{name}} 결제 ({{amount}}원)' } }],
    },
  },
  {
    key: 'maintenance-due-task',
    name: '유지보수 당일 → 할 일 만들기',
    description: '유지보수 예정일 아침에 오늘 할 일로 만듭니다',
    definition: {
      trigger: { type: 'event', event: 'maintenance.due' },
      condition: { field: 'daysLeft', op: 'eq', value: 0 },
      actions: [{ type: 'tasks.create_task', params: { title: '{{name}}', dueInDays: 0, priority: 'NORMAL', assignee: 'owner' } }],
    },
  },
  {
    key: 'big-expense',
    name: '큰 지출 알림',
    description: '10만 원 이상 지출이 기록되면 알려 줍니다',
    definition: {
      trigger: { type: 'event', event: 'transaction.created' },
      condition: { all: [{ field: 'kind', op: 'eq', value: 'EXPENSE' }, { field: 'amount', op: 'gte', value: 100000 }] },
      actions: [{ type: 'notification.create', params: { recipients: 'owner', title: '큰 지출: {{merchant}} {{amount}}원' } }],
    },
  },
  {
    key: 'food-spending',
    name: '식비 3만 원 이상 알림',
    description: '식비로 분류된 3만 원 이상 지출이 기록되면 알려 줍니다 (결제 알림 자동 분류와 함께 쓰기 좋아요)',
    definition: {
      trigger: { type: 'event', event: 'transaction.created' },
      condition: { all: [{ field: 'category', op: 'eq', value: '식비' }, { field: 'amount', op: 'gte', value: 30000 }] },
      actions: [{ type: 'notification.create', params: { recipients: 'owner', title: '식비 {{amount}}원: {{merchant}}' } }],
    },
  },
  {
    key: 'weekly-cleaning',
    name: '매주 토요일 청소 할 일',
    description: '토요일 아침마다 청소 할 일을 만듭니다',
    definition: {
      trigger: { type: 'schedule', schedule: { frequency: 'weekly', weekday: 6, time: '09:00' } },
      condition: null,
      actions: [{ type: 'tasks.create_task', params: { title: '주간 청소', dueInDays: 0, priority: 'NORMAL', assignee: 'none' } }],
    },
  },
  {
    key: 'document-expiring',
    name: '문서 만료 30일 전 알림',
    description: '보증서·보험·계약서 유효기간이 30일 남으면 알려 줍니다',
    definition: {
      trigger: { type: 'event', event: 'document.expiring' },
      condition: { field: 'daysLeft', op: 'eq', value: 30 },
      actions: [{ type: 'notification.create', params: { recipients: 'all', title: '{{title}} 유효기간이 30일 남았어요', body: '{{expiresOn}}까지 · {{category}}' } }],
    },
  },
  {
    key: 'vehicle-due',
    name: '자동차 검사·보험 7일 전 알림',
    description: '정기 검사나 보험 만료 7일 전에 알려 줍니다',
    definition: {
      trigger: { type: 'event', event: 'vehicle.due' },
      condition: { field: 'daysLeft', op: 'eq', value: 7 },
      actions: [{ type: 'notification.create', params: { recipients: 'all', title: '{{name}} {{kind}} 만료 7일 전', body: '{{dueOn}}까지' } }],
    },
  },
];

