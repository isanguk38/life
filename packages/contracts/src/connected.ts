import { z } from 'zod';
import { amountSchema, dateSchema } from './life';
import type { ModuleKey } from './modules';

/**
 * Phase 3 Connected Life 계약: Life Graph(연결), 할 일, 일정, 유지보수, 구독, 통합 검색, 이벤트 상태.
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s.length ? s : null))
    .nullable()
    .optional();

export const Recurrences = ['NONE', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
export type Recurrence = (typeof Recurrences)[number];
export const RECURRENCE_LABEL: Record<Recurrence, string> = {
  NONE: '반복 안 함',
  DAILY: '매일',
  WEEKLY: '매주',
  MONTHLY: '매월',
  YEARLY: '매년',
};

/* ───────────── Life Graph ───────────── */

export const EntityTypes = ['transaction', 'item', 'space', 'task', 'calendar_event', 'maintenance_rule', 'subscription', 'vehicle', 'document'] as const;
export const entityTypeSchema = z.enum(EntityTypes);
export type EntityType = z.infer<typeof entityTypeSchema>;

/** 엔티티 종류 → 소유 모듈·표시 이름 */
export const ENTITY_META: Record<EntityType, { module: ModuleKey; label: string }> = {
  transaction: { module: 'finance', label: '거래' },
  item: { module: 'inventory', label: '물건' },
  space: { module: 'space', label: '장소' },
  task: { module: 'tasks', label: '할 일' },
  calendar_event: { module: 'calendar', label: '일정' },
  maintenance_rule: { module: 'maintenance', label: '유지보수' },
  subscription: { module: 'subscription', label: '구독' },
  vehicle: { module: 'vehicle', label: '자동차' },
  document: { module: 'documents', label: '문서' },
};

export const LinkRelations = ['related', 'pays'] as const;
export type LinkRelation = (typeof LinkRelations)[number];

export const entityRefSchema = z.object({ type: entityTypeSchema, id: z.string().uuid() });
export type EntityRef = z.infer<typeof entityRefSchema>;

export const createLinkSchema = z
  .object({ source: entityRefSchema, target: entityRefSchema })
  .refine((v) => !(v.source.type === v.target.type && v.source.id === v.target.id), { message: '자기 자신과는 연결할 수 없습니다' });
export type CreateLinkInput = z.infer<typeof createLinkSchema>;

export const linkQuerySchema = entityRefSchema;

export interface EntitySummary {
  type: EntityType;
  id: string;
  title: string;
  /** 부가 설명 (예: 금액·날짜) */
  subtitle: string | null;
  /** 모듈이 꺼져 있거나 삭제됨 */
  available: boolean;
}

export interface EntityLinkDto {
  id: string;
  relation: LinkRelation;
  /** 조회한 엔티티 기준 상대편 */
  other: EntitySummary;
  /** 시스템이 자동으로 만든 연결 (예: 거래 → 구독 결제) */
  automatic: boolean;
  createdAt: string;
}

/* ───────────── 할 일 ───────────── */

export const TaskPriorities = ['LOW', 'NORMAL', 'HIGH'] as const;
export type TaskPriority = (typeof TaskPriorities)[number];
export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = { LOW: '낮음', NORMAL: '보통', HIGH: '높음' };

export const createTaskSchema = z.object({
  title: z.string().trim().min(1, '할 일을 입력하세요').max(120),
  notes: optionalText(1000),
  dueOn: dateSchema.nullable().optional(),
  priority: z.enum(TaskPriorities).default('NORMAL'),
  assigneeId: z.string().uuid().nullable().optional(),
  recurrence: z.enum(Recurrences).default('NONE'),
});
export type CreateTaskInput = z.input<typeof createTaskSchema>;
export const updateTaskSchema = createTaskSchema.partial();
export type UpdateTaskInput = z.input<typeof updateTaskSchema>;

export const taskQuerySchema = z.object({
  /** open: 미완료 전체, today: 오늘까지 마감(지난 것 포함), done: 최근 완료 */
  view: z.enum(['open', 'today', 'done']).default('open'),
  assignee: z.enum(['me', 'all']).default('all'),
});
export type TaskQuery = z.infer<typeof taskQuerySchema>;

export interface TaskDto {
  id: string;
  title: string;
  notes: string | null;
  dueOn: string | null;
  priority: TaskPriority;
  assigneeId: string | null;
  assigneeName: string | null;
  status: 'OPEN' | 'DONE';
  recurrence: Recurrence;
  completedAt: string | null;
  completedByName: string | null;
  createdAt: string;
}

export interface CompleteTaskResultDto {
  task: TaskDto;
  /** 반복 할 일이면 새로 만든 다음 할 일 */
  next: TaskDto | null;
  /** 이미 완료된 할 일이었음 (동시 완료 등) */
  alreadyDone: boolean;
}

/* ───────────── 일정 ───────────── */

export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '시각 형식은 HH:MM 입니다');

export const createCalendarEventSchema = z
  .object({
    title: z.string().trim().min(1, '제목을 입력하세요').max(120),
    notes: optionalText(1000),
    location: optionalText(120),
    startsOn: dateSchema,
    endsOn: dateSchema.optional(),
    startTime: timeSchema.nullable().optional(),
    endTime: timeSchema.nullable().optional(),
    recurrence: z.enum(Recurrences).default('NONE'),
    recurrenceUntil: dateSchema.nullable().optional(),
  })
  .refine((v) => !v.endsOn || v.endsOn >= v.startsOn, { message: '끝 날짜가 시작 날짜보다 빠릅니다', path: ['endsOn'] })
  .refine((v) => !v.endTime || !v.startTime || (v.endsOn && v.endsOn > v.startsOn) || v.endTime >= v.startTime, {
    message: '끝 시각이 시작 시각보다 빠릅니다',
    path: ['endTime'],
  });
export type CreateCalendarEventInput = z.input<typeof createCalendarEventSchema>;
export const updateCalendarEventSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  notes: optionalText(1000),
  location: optionalText(120),
  startsOn: dateSchema.optional(),
  endsOn: dateSchema.optional(),
  startTime: timeSchema.nullable().optional(),
  endTime: timeSchema.nullable().optional(),
  recurrence: z.enum(Recurrences).optional(),
  recurrenceUntil: dateSchema.nullable().optional(),
});
export type UpdateCalendarEventInput = z.input<typeof updateCalendarEventSchema>;

/** 조회 구간 최대 일수 */
export const MAX_AGENDA_DAYS = 62;
export const agendaQuerySchema = z
  .object({ from: dateSchema, to: dateSchema })
  .refine((v) => v.to >= v.from, { message: '끝 날짜가 시작 날짜보다 빠릅니다' })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= MAX_AGENDA_DAYS, { message: `최대 ${MAX_AGENDA_DAYS}일까지 조회할 수 있습니다` });

export interface CalendarEventDto {
  id: string;
  title: string;
  notes: string | null;
  location: string | null;
  startsOn: string;
  endsOn: string;
  startTime: string | null;
  endTime: string | null;
  recurrence: Recurrence;
  recurrenceUntil: string | null;
}

/** 일정 화면 한 칸: 직접 만든 일정 + 다른 모듈의 날짜 (할 일 마감, 유지보수 예정, 구독 결제) */
export interface AgendaEntryDto {
  key: string;
  source: 'event' | 'task' | 'maintenance' | 'subscription' | 'vehicle' | 'document';
  /** 원본 엔티티 id */
  id: string;
  title: string;
  startsOn: string;
  endsOn: string;
  startTime: string | null;
  endTime: string | null;
  /** 부가 정보 (장소, 금액 등) */
  detail: string | null;
  /** 할 일 완료 여부 등 */
  done: boolean;
}

/* ───────────── 유지보수 ───────────── */

export const IntervalUnits = ['DAY', 'WEEK', 'MONTH', 'YEAR'] as const;
export type IntervalUnit = (typeof IntervalUnits)[number];
export const INTERVAL_UNIT_LABEL: Record<IntervalUnit, string> = { DAY: '일', WEEK: '주', MONTH: '개월', YEAR: '년' };
export const MaintenanceBases = ['COMPLETION', 'FIXED'] as const;
export type MaintenanceBasis = (typeof MaintenanceBases)[number];
export const MAINTENANCE_BASIS_LABEL: Record<MaintenanceBasis, string> = {
  COMPLETION: '완료한 날부터',
  FIXED: '정해진 날짜 유지',
};

export const createMaintenanceRuleSchema = z.object({
  name: z.string().trim().min(1, '이름을 입력하세요').max(80),
  notes: optionalText(1000),
  intervalUnit: z.enum(IntervalUnits),
  intervalCount: z.number().int().min(1).max(365),
  basis: z.enum(MaintenanceBases).default('COMPLETION'),
  /** 첫 예정일 (없으면 오늘 + 주기) */
  nextDueOn: dateSchema.optional(),
  assigneeId: z.string().uuid().nullable().optional(),
});
export type CreateMaintenanceRuleInput = z.input<typeof createMaintenanceRuleSchema>;
export const updateMaintenanceRuleSchema = createMaintenanceRuleSchema.partial().extend({ archived: z.boolean().optional() });
export type UpdateMaintenanceRuleInput = z.input<typeof updateMaintenanceRuleSchema>;

export const completeMaintenanceSchema = z.object({
  doneOn: dateSchema.optional(),
  note: optionalText(200),
  /** 비용 (넣으면 재정에 지출로 기록, 재정 모듈이 켜져 있을 때) */
  cost: amountSchema.nullable().optional(),
  /** 화면에서 본 version (다른 사람이 먼저 완료했으면 409) */
  version: z.number().int().min(0),
});
export type CompleteMaintenanceInput = z.input<typeof completeMaintenanceSchema>;

export interface MaintenanceHistoryDto {
  id: string;
  doneOn: string;
  note: string | null;
  cost: number | null;
  doneByName: string | null;
  transactionId: string | null;
}

export interface MaintenanceRuleDto {
  id: string;
  name: string;
  notes: string | null;
  intervalUnit: IntervalUnit;
  intervalCount: number;
  basis: MaintenanceBasis;
  nextDueOn: string;
  lastDoneOn: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  archived: boolean;
  version: number;
  /** 오늘 기준 남은 일수 (음수면 지남) */
  daysLeft: number;
}

/* ───────────── 구독 ───────────── */

export const BillingCycles = ['MONTHLY', 'YEARLY'] as const;
export type BillingCycle = (typeof BillingCycles)[number];
export const BILLING_CYCLE_LABEL: Record<BillingCycle, string> = { MONTHLY: '매월', YEARLY: '매년' };
export const SubscriptionStatuses = ['ACTIVE', 'PAUSED', 'CANCELLED'] as const;
export type SubscriptionStatus = (typeof SubscriptionStatuses)[number];
export const SUBSCRIPTION_STATUS_LABEL: Record<SubscriptionStatus, string> = { ACTIVE: '이용 중', PAUSED: '일시정지', CANCELLED: '해지' };

const subscriptionFields = {
  name: z.string().trim().min(1, '이름을 입력하세요').max(60),
  merchant: optionalText(60),
  amount: amountSchema,
  cycle: z.enum(BillingCycles).default('MONTHLY'),
  billingDay: z.number().int().min(1).max(31),
  billingMonth: z.number().int().min(1).max(12).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  memo: optionalText(200),
};
export const createSubscriptionSchema = z
  .object(subscriptionFields)
  .refine((v) => v.cycle === 'MONTHLY' || v.billingMonth, { message: '연간 결제는 결제 월을 입력하세요', path: ['billingMonth'] });
export type CreateSubscriptionInput = z.input<typeof createSubscriptionSchema>;
export const updateSubscriptionSchema = z
  .object({ ...subscriptionFields, status: z.enum(SubscriptionStatuses) })
  .partial();
export type UpdateSubscriptionInput = z.input<typeof updateSubscriptionSchema>;

export interface SubscriptionDto {
  id: string;
  name: string;
  merchant: string | null;
  amount: number;
  currency: string;
  cycle: BillingCycle;
  billingDay: number;
  billingMonth: number | null;
  categoryId: string | null;
  categoryName: string | null;
  status: SubscriptionStatus;
  memo: string | null;
  /** 다음 결제일 (이용 중일 때) */
  nextBillingOn: string | null;
  /** 최근 연결된 결제 */
  lastPaidOn: string | null;
  lastPaidAmount: number | null;
  /** 월 환산 금액 */
  monthlyAmount: number;
}

export interface SubscriptionSummaryDto {
  currency: string;
  /** 이용 중 구독의 월 환산 합계 */
  monthlyTotal: number;
  activeCount: number;
  /** 14일 안 결제 예정 */
  upcoming: { id: string; name: string; amount: number; nextBillingOn: string }[];
}

export interface SubscriptionSuggestionDto {
  merchant: string;
  amount: number;
  billingDay: number;
  months: string[];
}

export interface SubscriptionPaymentDto {
  id: string;
  transactionId: string;
  paidOn: string;
  amount: number;
}

/* ───────────── 통합 검색 ───────────── */

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(60),
  limit: z.coerce.number().int().min(1).max(10).default(5),
});

export interface SearchHitDto extends EntitySummary {
  module: ModuleKey;
}

export interface SearchResultDto {
  query: string;
  hits: SearchHitDto[];
}

/* ───────────── 이벤트 상태 (관리용) ───────────── */

export interface OutboxStatsDto {
  pending: number;
  processing: number;
  processed: number;
  dead: number;
  recentDead: { id: string; type: string; attempts: number; lastError: string | null; occurredAt: string }[];
}
