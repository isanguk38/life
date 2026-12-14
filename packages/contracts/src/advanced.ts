import { z } from 'zod';
import { amountSchema, dateSchema } from './life';

/**
 * Phase 6 Advanced Modules 계약: 건강, 자동차, 문서, 2D 배치도, 나만의 모듈, 템플릿 공유.
 * 설계: docs/ADVANCED_MODULES.md
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s.length ? s : null))
    .nullable()
    .optional();

/* ───────────── 건강 (health) ───────────── */

/**
 * 기록 종류와 저장 단위. 값은 모두 정수로 저장한다 (부동소수점 금지).
 * 체중은 g, 체지방률은 0.1% 단위, 수면·운동은 분, 물은 ml, 걸음은 걸음 수.
 */
export const HealthMetrics = ['WEIGHT', 'BODY_FAT', 'SLEEP', 'WATER', 'STEPS', 'WORKOUT'] as const;
export const healthMetricSchema = z.enum(HealthMetrics);
export type HealthMetric = z.infer<typeof healthMetricSchema>;

export interface HealthMetricMeta {
  label: string;
  /** 화면 표시 단위 */
  unit: string;
  /** 저장값 → 표시값 나누기 (체중 g → kg 1000, 체지방 0.1% → % 10) */
  scale: number;
  /** 하루 값을 합칠 때: 합계(sum) 또는 마지막 값(last) */
  daily: 'sum' | 'last';
  /** 저장값 허용 범위 */
  min: number;
  max: number;
}

export const HEALTH_METRIC_META: Record<HealthMetric, HealthMetricMeta> = {
  WEIGHT: { label: '체중', unit: 'kg', scale: 1000, daily: 'last', min: 1_000, max: 400_000 },
  BODY_FAT: { label: '체지방률', unit: '%', scale: 10, daily: 'last', min: 10, max: 800 },
  SLEEP: { label: '수면', unit: '시간', scale: 60, daily: 'sum', min: 1, max: 24 * 60 },
  WATER: { label: '물', unit: 'ml', scale: 1, daily: 'sum', min: 1, max: 10_000 },
  STEPS: { label: '걸음', unit: '걸음', scale: 1, daily: 'sum', min: 1, max: 200_000 },
  WORKOUT: { label: '운동', unit: '분', scale: 1, daily: 'sum', min: 1, max: 24 * 60 },
};

export const createHealthRecordSchema = z
  .object({
    metric: healthMetricSchema,
    /** 저장 단위 정수 (HEALTH_METRIC_META 참고) */
    value: z.number().int('정수로 보내세요 (저장 단위)'),
    recordedOn: dateSchema,
    /** 운동 종류 (WORKOUT만) */
    activity: optionalText(40),
    note: optionalText(200),
    /** 같은 공간 멤버에게 보여 주기 (기본: 나만 보기) */
    shared: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    const meta = HEALTH_METRIC_META[v.metric];
    if (v.value < meta.min || v.value > meta.max) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `${meta.label} 값이 범위를 벗어났습니다` });
    }
    if (v.activity && v.metric !== 'WORKOUT') ctx.addIssue({ code: 'custom', path: ['activity'], message: '운동 종류는 운동 기록에만 씁니다' });
  });

export const updateHealthRecordSchema = z.object({ shared: z.boolean().optional(), note: optionalText(200) });

export const healthRecordQuerySchema = z.object({
  metric: healthMetricSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  /** 다른 멤버 기록 (공유한 것만 보인다). 없으면 나 */
  userId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const healthSummaryQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(366).default(30),
  userId: z.string().uuid().optional(),
});

export interface HealthRecordDto {
  id: string;
  userId: string;
  userName: string | null;
  metric: HealthMetric;
  value: number;
  recordedOn: string;
  activity: string | null;
  note: string | null;
  shared: boolean;
  mine: boolean;
  createdAt: string;
}

export interface HealthSeriesPoint {
  date: string;
  value: number;
}

export interface HealthMetricSummary {
  metric: HealthMetric;
  /** 가장 최근 날의 하루 값 */
  latest: HealthSeriesPoint | null;
  /** 기간 안 하루 값의 평균 (정수 반올림) */
  average: number | null;
  /** 첫 날 대비 마지막 날 변화 (last 종류만) */
  change: number | null;
  series: HealthSeriesPoint[];
}

export interface HealthSummaryDto {
  userId: string;
  userName: string | null;
  from: string;
  to: string;
  metrics: HealthMetricSummary[];
  /** 내가 아닌 사람을 볼 때: 공유된 기록만 포함했다 */
  sharedOnly: boolean;
}

/** 기록들을 날짜별 하루 값으로 묶는다 (sum: 합계, last: 그날 가장 늦게 만든 기록) */
export function healthDailySeries(
  metric: HealthMetric,
  records: { value: number; recordedOn: string; createdAt: string }[],
): HealthSeriesPoint[] {
  const mode = HEALTH_METRIC_META[metric].daily;
  const byDay = new Map<string, { value: number; at: string }>();
  for (const r of records) {
    const cur = byDay.get(r.recordedOn);
    if (!cur) byDay.set(r.recordedOn, { value: r.value, at: r.createdAt });
    else if (mode === 'sum') cur.value += r.value;
    else if (r.createdAt >= cur.at) byDay.set(r.recordedOn, { value: r.value, at: r.createdAt });
  }
  return [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, v]) => ({ date, value: v.value }));
}

export function summarizeHealthMetric(metric: HealthMetric, series: HealthSeriesPoint[]): HealthMetricSummary {
  if (!series.length) return { metric, latest: null, average: null, change: null, series };
  const average = Math.round(series.reduce((s, p) => s + p.value, 0) / series.length);
  const change = HEALTH_METRIC_META[metric].daily === 'last' && series.length > 1 ? series[series.length - 1]!.value - series[0]!.value : null;
  return { metric, latest: series[series.length - 1]!, average, change, series };
}

/** 저장값 → 사람이 읽는 값 (예: 72350 g → "72.4 kg", 450분 → "7시간 30분") */
export function formatHealthValue(metric: HealthMetric, value: number): string {
  const meta = HEALTH_METRIC_META[metric];
  if (metric === 'SLEEP') {
    const h = Math.floor(value / 60);
    const m = value % 60;
    return m ? `${h}시간 ${m}분` : `${h}시간`;
  }
  if (meta.scale === 1) return `${value.toLocaleString('ko-KR')}${meta.unit === '걸음' ? '걸음' : meta.unit}`;
  const shown = Math.round((value / meta.scale) * 10) / 10;
  return `${shown.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}${meta.unit}`;
}

/* ───────────── 자동차 (vehicle) ───────────── */

export const VehicleFuels = ['GASOLINE', 'DIESEL', 'LPG', 'ELECTRIC', 'HYBRID', 'OTHER'] as const;
export const vehicleFuelSchema = z.enum(VehicleFuels);
export type VehicleFuel = z.infer<typeof vehicleFuelSchema>;
export const VEHICLE_FUEL_LABEL: Record<VehicleFuel, string> = {
  GASOLINE: '휘발유',
  DIESEL: '경유',
  LPG: 'LPG',
  ELECTRIC: '전기',
  HYBRID: '하이브리드',
  OTHER: '기타',
};
/** 연료량 저장 단위: 전기차는 Wh, 나머지는 ml */
export const isElectric = (fuel: VehicleFuel) => fuel === 'ELECTRIC';

export const VehicleLogKinds = ['FUEL', 'SERVICE', 'OTHER'] as const;
export const vehicleLogKindSchema = z.enum(VehicleLogKinds);
export type VehicleLogKind = z.infer<typeof vehicleLogKindSchema>;
export const VEHICLE_LOG_KIND_LABEL: Record<VehicleLogKind, string> = { FUEL: '주유·충전', SERVICE: '정비', OTHER: '기타 비용' };

const odometerSchema = z.number().int().min(0).max(5_000_000);

export const createVehicleSchema = z.object({
  name: z.string().trim().min(1).max(40),
  plate: optionalText(20),
  fuel: vehicleFuelSchema.default('GASOLINE'),
  odometer: odometerSchema.default(0),
  inspectionDueOn: dateSchema.nullable().optional(),
  insuranceDueOn: dateSchema.nullable().optional(),
});
export const updateVehicleSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  plate: optionalText(20),
  fuel: vehicleFuelSchema.optional(),
  inspectionDueOn: dateSchema.nullable().optional(),
  insuranceDueOn: dateSchema.nullable().optional(),
  archived: z.boolean().optional(),
});

export const createVehicleLogSchema = z
  .object({
    kind: vehicleLogKindSchema,
    loggedOn: dateSchema,
    odometer: odometerSchema.nullable().optional(),
    cost: amountSchema.nullable().optional(),
    /** 연료량: ml (전기차는 Wh) */
    fuelAmount: z.number().int().min(1).max(1_000_000).nullable().optional(),
    /** 가득 채웠는지 (연비 계산 기준) */
    fullTank: z.boolean().default(true),
    note: optionalText(200),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'FUEL' && !v.fuelAmount) ctx.addIssue({ code: 'custom', path: ['fuelAmount'], message: '주유량을 입력하세요' });
    if (v.kind !== 'FUEL' && v.fuelAmount) ctx.addIssue({ code: 'custom', path: ['fuelAmount'], message: '주유량은 주유 기록에만 씁니다' });
    if (v.kind !== 'FUEL' && !v.cost && !v.note) ctx.addIssue({ code: 'custom', path: ['cost'], message: '비용이나 메모를 입력하세요' });
  });

export const vehicleMaintenanceSchema = z.object({
  /** 교체 항목 (예: 엔진오일) */
  name: z.string().trim().min(1).max(30),
  intervalUnit: z.enum(['DAY', 'WEEK', 'MONTH', 'YEAR']),
  intervalCount: z.number().int().min(1).max(365),
  nextDueOn: dateSchema.optional(),
});

export interface VehicleDto {
  id: string;
  name: string;
  plate: string | null;
  fuel: VehicleFuel;
  odometer: number;
  inspectionDueOn: string | null;
  insuranceDueOn: string | null;
  archived: boolean;
  /** 최근 가득 주유 구간들의 평균 연비 (km/L, 전기는 km/kWh, 소수 1자리). 계산할 구간이 없으면 null */
  averageEconomy: number | null;
  /** 올해 유지비 합계 */
  costThisYear: number;
}

export interface VehicleLogDto {
  id: string;
  kind: VehicleLogKind;
  loggedOn: string;
  odometer: number | null;
  cost: number | null;
  fuelAmount: number | null;
  fullTank: boolean;
  note: string | null;
  transactionId: string | null;
  /** 이 주유로 끝난 구간 연비 (가득 주유이고 앞에 가득 주유가 있을 때) */
  economy: number | null;
  createdByName: string | null;
}

export interface VehicleStatsDto {
  /** 최근 12개월 월별 유지비 */
  monthly: { month: string; fuel: number; service: number; other: number }[];
  totalCost: number;
  /** 기록된 주행 거리 (최대 - 최소 주행거리) */
  distance: number;
  averageEconomy: number | null;
  /** km당 비용 (원, 반올림) */
  costPerKm: number | null;
}

export interface VehicleDetailDto extends VehicleDto {
  logs: VehicleLogDto[];
  stats: VehicleStatsDto;
  /** 교체 주기 (유지보수 모듈 항목) */
  maintenance: { id: string; title: string; subtitle: string | null }[];
}

/**
 * 가득 주유 구간 연비. 주행거리 순으로 정렬해 가득 주유(full) 사이의 거리를
 * 그 구간에 넣은 연료(앞 가득 주유 제외, 이번 것 포함)로 나눈다.
 * 반환: 로그 id → 연비 (km/L 또는 km/kWh, 소수 1자리)
 */
export function fuelEconomyByLog(
  logs: { id: string; kind: VehicleLogKind; odometer: number | null; fuelAmount: number | null; fullTank: boolean }[],
): Map<string, number> {
  const fuel = logs
    .filter((l) => l.kind === 'FUEL' && l.odometer !== null && l.fuelAmount)
    .sort((a, b) => a.odometer! - b.odometer!);
  const out = new Map<string, number>();
  let lastFull: number | null = null;
  let amount = 0;
  for (const l of fuel) {
    if (lastFull === null) {
      if (l.fullTank) lastFull = l.odometer!;
      continue;
    }
    amount += l.fuelAmount!;
    if (l.fullTank) {
      const distance = l.odometer! - lastFull;
      if (distance > 0 && amount > 0) out.set(l.id, Math.round((distance / (amount / 1000)) * 10) / 10);
      lastFull = l.odometer!;
      amount = 0;
    }
  }
  return out;
}

/** 구간 연비들의 거리 가중 평균 대신 단순 평균 (최근 n 구간) */
export function averageEconomy(values: number[], recent = 5): number | null {
  const list = values.slice(-recent);
  if (!list.length) return null;
  return Math.round((list.reduce((s, v) => s + v, 0) / list.length) * 10) / 10;
}

/* ───────────── 문서 (documents) ───────────── */

export const DocumentCategories = ['WARRANTY', 'RECEIPT', 'CONTRACT', 'INSURANCE', 'ID', 'CERTIFICATE', 'MANUAL', 'OTHER'] as const;
export const documentCategorySchema = z.enum(DocumentCategories);
export type DocumentCategory = z.infer<typeof documentCategorySchema>;
export const DOCUMENT_CATEGORY_LABEL: Record<DocumentCategory, string> = {
  WARRANTY: '보증서',
  RECEIPT: '영수증',
  CONTRACT: '계약서',
  INSURANCE: '보험',
  ID: '신분·증명',
  CERTIFICATE: '자격·증서',
  MANUAL: '설명서',
  OTHER: '기타',
};

/** 문서 파일: PDF와 이미지, 최대 10MB. 저장소에는 암호화해서 둔다 */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ALLOWED_DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;

export const createDocumentSchema = z.object({
  title: z.string().trim().min(1).max(80),
  category: documentCategorySchema.default('OTHER'),
  expiresOn: dateSchema.nullable().optional(),
  notes: optionalText(500),
});
export const updateDocumentSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  category: documentCategorySchema.optional(),
  expiresOn: dateSchema.nullable().optional(),
  notes: optionalText(500),
  archived: z.boolean().optional(),
});
export const documentQuerySchema = z.object({
  category: documentCategorySchema.optional(),
  q: z.string().trim().max(50).optional(),
  archived: z.enum(['true', 'false']).default('false'),
  /** 이 날수 안에 만료되는 것만 */
  expiringWithin: z.coerce.number().int().min(0).max(3650).optional(),
});

export interface DocumentVersionDto {
  id: string;
  version: number;
  fileId: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedByName: string | null;
  createdAt: string;
}

export interface DocumentDto {
  id: string;
  title: string;
  category: DocumentCategory;
  expiresOn: string | null;
  /** 만료까지 남은 날 (지나면 음수) */
  daysLeft: number | null;
  notes: string | null;
  currentVersion: number;
  /** 가장 최근 버전 파일 */
  latest: DocumentVersionDto | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentDetailDto extends DocumentDto {
  versions: DocumentVersionDto[];
  /** 다운로드 이력 (최근 20건) */
  downloads: { at: string; byName: string | null; version: number }[];
}

/** 만료 상태: 지남 / 30일 이내 / 여유 / 없음 */
export function documentExpiryState(daysLeft: number | null): 'expired' | 'soon' | 'ok' | 'none' {
  if (daysLeft === null) return 'none';
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= 30) return 'soon';
  return 'ok';
}

/* ───────────── 2D 배치도 (space layout) ───────────── */

export const LayoutShapeKinds = ['furniture', 'zone', 'item', 'label'] as const;
export type LayoutShapeKind = (typeof LayoutShapeKinds)[number];
export const LAYOUT_SHAPE_LABEL: Record<LayoutShapeKind, string> = { furniture: '가구', zone: '구역', item: '물건', label: '글자' };
export const LayoutColors = ['neutral', 'green', 'blue', 'amber', 'red', 'violet'] as const;

/** 좌표·크기 단위는 cm (정수). 방 크기 최대 50m × 50m, 도형 최대 300개 */
export const LAYOUT_MAX_SIZE = 5000;
export const LAYOUT_MAX_SHAPES = 300;

export const layoutShapeSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    kind: z.enum(LayoutShapeKinds),
    x: z.number().int().min(-LAYOUT_MAX_SIZE).max(LAYOUT_MAX_SIZE * 2),
    y: z.number().int().min(-LAYOUT_MAX_SIZE).max(LAYOUT_MAX_SIZE * 2),
    w: z.number().int().min(5).max(LAYOUT_MAX_SIZE),
    h: z.number().int().min(5).max(LAYOUT_MAX_SIZE),
    rotation: z.number().int().min(-360).max(360).default(0),
    label: z.string().trim().max(40).default(''),
    color: z.enum(LayoutColors).default('neutral'),
    /** kind=item: 물건 id (물건 모듈) */
    itemId: z.string().uuid().nullable().default(null),
    /** 하위 장소 (수납장 등)로 이어지는 도형 */
    spaceId: z.string().uuid().nullable().default(null),
  })
  .superRefine((s, ctx) => {
    if (s.kind === 'item' && !s.itemId) ctx.addIssue({ code: 'custom', path: ['itemId'], message: '물건을 고르세요' });
    if (s.kind !== 'item' && s.itemId) ctx.addIssue({ code: 'custom', path: ['itemId'], message: '물건 표시에만 물건을 연결합니다' });
  });
export type LayoutShape = z.output<typeof layoutShapeSchema>;

export const saveLayoutSchema = z
  .object({
    width: z.number().int().min(100).max(LAYOUT_MAX_SIZE),
    height: z.number().int().min(100).max(LAYOUT_MAX_SIZE),
    shapes: z.array(layoutShapeSchema).max(LAYOUT_MAX_SHAPES),
    /** 처음 저장이면 0, 이후엔 받은 version (동시 편집 충돌 방지) */
    version: z.number().int().min(0),
  })
  .superRefine((v, ctx) => {
    const ids = new Set<string>();
    v.shapes.forEach((s, i) => {
      if (ids.has(s.id)) ctx.addIssue({ code: 'custom', path: ['shapes', i, 'id'], message: '도형 id가 겹칩니다' });
      ids.add(s.id);
    });
  });

export interface SpaceLayoutDto {
  spaceId: string;
  width: number;
  height: number;
  shapes: LayoutShape[];
  /** 0이면 아직 저장한 적 없음 */
  version: number;
  updatedAt: string | null;
  updatedByName: string | null;
  /** 도형에 연결된 물건·장소 이름 (지워졌거나 볼 수 없으면 빠짐) */
  itemNames: Record<string, string>;
  spaceNames: Record<string, string>;
}

/* ───────────── 나만의 모듈 (custom) ───────────── */

export const CustomFieldTypes = ['text', 'longtext', 'number', 'date', 'checkbox', 'select'] as const;
export type CustomFieldType = (typeof CustomFieldTypes)[number];
export const CUSTOM_FIELD_TYPE_LABEL: Record<CustomFieldType, string> = {
  text: '짧은 글',
  longtext: '긴 글',
  number: '숫자',
  date: '날짜',
  checkbox: '체크',
  select: '선택',
};
export const CUSTOM_MAX_FIELDS = 20;

const fieldKeySchema = z.string().regex(/^f_[a-z0-9]{6}$/);

export const customFieldSchema = z
  .object({
    /** 서버가 만든 키. 새 칸은 비워서 보낸다. 한 번 만들면 키·종류는 바꿀 수 없다 */
    key: fieldKeySchema.optional(),
    label: z.string().trim().min(1).max(30),
    type: z.enum(CustomFieldTypes),
    required: z.boolean().default(false),
    /** select 선택지 */
    options: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
  })
  .superRefine((f, ctx) => {
    if (f.type === 'select' && f.options.length < 1) ctx.addIssue({ code: 'custom', path: ['options'], message: '선택지를 하나 이상 넣으세요' });
    if (f.type === 'select' && new Set(f.options).size !== f.options.length) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: '선택지가 겹칩니다' });
    }
    if (f.type !== 'select' && f.options.length) ctx.addIssue({ code: 'custom', path: ['options'], message: '선택 칸에만 선택지를 둡니다' });
  });
export type CustomFieldInput = z.output<typeof customFieldSchema>;
export type CustomField = Omit<CustomFieldInput, 'key'> & { key: string };

const fieldsSchema = z
  .array(customFieldSchema)
  .min(1, '칸을 하나 이상 만드세요')
  .max(CUSTOM_MAX_FIELDS)
  .superRefine((fields, ctx) => {
    const labels = new Set<string>();
    fields.forEach((f, i) => {
      if (labels.has(f.label)) ctx.addIssue({ code: 'custom', path: [i, 'label'], message: '같은 이름의 칸이 있습니다' });
      labels.add(f.label);
    });
  });

export const createCustomModuleSchema = z.object({
  name: z.string().trim().min(1).max(40),
  description: optionalText(200),
  icon: z.string().regex(/^[a-z0-9-]{1,40}$/).default('blocks'),
  fields: fieldsSchema,
});
export const updateCustomModuleSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  description: optionalText(200),
  icon: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  fields: fieldsSchema.optional(),
  archived: z.boolean().optional(),
  version: z.number().int().min(1),
});

export const customRecordInputSchema = z.object({ data: z.record(z.string(), z.unknown()) });
export const customRecordQuerySchema = z.object({
  q: z.string().trim().max(50).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export type CustomValue = string | number | boolean | null;

export interface CustomModuleDto {
  id: string;
  name: string;
  description: string | null;
  icon: string;
  fields: CustomField[];
  recordCount: number;
  archived: boolean;
  version: number;
  /** 템플릿에서 설치했으면 그 템플릿 id */
  templateId: string | null;
  /** 이 모듈로 공개한 템플릿 (공개 중이면) */
  publishedTemplateId: string | null;
  updatedAt: string;
}

export interface CustomRecordDto {
  id: string;
  data: Record<string, CustomValue>;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * 칸 정의 변경 규칙 (순수 함수, 단위 테스트):
 * - 기존 칸은 key로 찾는다. 종류는 바꿀 수 없다 (저장된 값이 깨지므로).
 * - key 없는 칸은 새 칸 → 새 key를 받는다.
 * - 빠진 칸은 정의에서만 사라진다 (저장된 값은 남지만 보이지 않음).
 */
export function mergeCustomFields(
  previous: CustomField[],
  next: CustomFieldInput[],
  newKey: () => string,
): { fields: CustomField[] } | { error: string } {
  const prevByKey = new Map(previous.map((f) => [f.key, f]));
  const used = new Set(previous.map((f) => f.key));
  const out: CustomField[] = [];
  for (const f of next) {
    if (f.key) {
      const prev = prevByKey.get(f.key);
      if (!prev) return { error: `알 수 없는 칸입니다: ${f.label}` };
      if (prev.type !== f.type) return { error: `"${prev.label}" 칸의 종류는 바꿀 수 없습니다. 새 칸을 만드세요` };
      out.push({ ...f, key: f.key });
    } else {
      let key = newKey();
      while (used.has(key)) key = newKey();
      used.add(key);
      out.push({ ...f, key });
    }
  }
  return { fields: out };
}

/** 칸 정의로 기록 값을 검증·정리한다. 모르는 칸은 버린다. 오류는 칸 이름과 함께 */
export function validateCustomRecord(
  fields: CustomField[],
  data: Record<string, unknown>,
): { data: Record<string, CustomValue> } | { error: string } {
  const out: Record<string, CustomValue> = {};
  for (const f of fields) {
    let v = data[f.key];
    if (typeof v === 'string') v = v.trim();
    const empty = v === undefined || v === null || v === '' || (f.type === 'checkbox' && v === false && !f.required);
    if (empty) {
      if (f.required && f.type !== 'checkbox') return { error: `"${f.label}"을(를) 입력하세요` };
      out[f.key] = f.type === 'checkbox' ? false : null;
      continue;
    }
    switch (f.type) {
      case 'text':
        if (typeof v !== 'string' || v.length > 200) return { error: `"${f.label}"은(는) 200자까지 글자로 입력하세요` };
        break;
      case 'longtext':
        if (typeof v !== 'string' || v.length > 5000) return { error: `"${f.label}"은(는) 5000자까지 입력하세요` };
        break;
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e12) return { error: `"${f.label}"은(는) 숫자로 입력하세요` };
        break;
      case 'date':
        if (typeof v !== 'string' || !dateSchema.safeParse(v).success) return { error: `"${f.label}"은(는) 날짜(YYYY-MM-DD)로 입력하세요` };
        break;
      case 'checkbox':
        if (typeof v !== 'boolean') return { error: `"${f.label}"은(는) 예/아니오로 입력하세요` };
        if (f.required && !v) return { error: `"${f.label}"을(를) 체크하세요` };
        break;
      case 'select':
        if (typeof v !== 'string' || !f.options.includes(v)) return { error: `"${f.label}"은(는) 선택지 중에서 고르세요` };
        break;
    }
    out[f.key] = v as CustomValue;
  }
  return { data: out };
}

/** 기록의 제목: 첫 글 칸 값 */
export function customRecordTitle(fields: CustomField[], data: Record<string, CustomValue>): string {
  const f = fields.find((x) => x.type === 'text') ?? fields[0];
  const v = f ? data[f.key] : null;
  return v === null || v === undefined || v === '' ? '(제목 없음)' : String(v);
}

/* ───────────── 템플릿 공유 ───────────── */

export const publishTemplateSchema = z.object({
  /** 공개할 나만의 모듈 */
  moduleId: z.string().uuid(),
  description: optionalText(300),
});
export const installTemplateSchema = z.object({
  /** 같은 이름이 있으면 바꿔서 설치 */
  name: z.string().trim().min(1).max(40).optional(),
});
export const templateQuerySchema = z.object({
  q: z.string().trim().max(50).optional(),
  mine: z.enum(['true', 'false']).default('false'),
});

export interface ModuleTemplateDto {
  id: string;
  name: string;
  description: string | null;
  icon: string;
  fields: { label: string; type: CustomFieldType; required: boolean; options: string[] }[];
  authorName: string | null;
  mine: boolean;
  installCount: number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}
