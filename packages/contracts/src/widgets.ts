import { z } from 'zod';
import { ModuleKey } from './modules';

/** 대시보드 그리드 열 수. lg: PC, sm: 모바일 */
export const GRID_COLS = { lg: 12, sm: 2 } as const;
export const MAX_WIDGETS = 40;

export const WidgetTypes = [
  'core.welcome',
  'core.workspace-summary',
  'core.modules',
  'core.activity',
  // 아래는 해당 모듈 구현 Phase에 활성화된다 (status: planned)
  'calendar.today',
  'tasks.today',
  'finance.monthly-spending',
  'finance.budget',
  'subscription.upcoming',
  'food.expiring',
  'inventory.low-stock',
  'shopping.list',
  'maintenance.upcoming',
  'automation.runs',
  'tasks.goals',
] as const;

export const widgetTypeSchema = z.enum(WidgetTypes);
export type WidgetType = z.infer<typeof widgetTypeSchema>;

export interface WidgetSize {
  w: number;
  h: number;
}

export interface WidgetManifest {
  type: WidgetType;
  moduleKey: ModuleKey;
  title: string;
  description: string;
  status: 'available' | 'planned';
  defaultSize: { lg: WidgetSize; sm: WidgetSize };
  minSize: { lg: WidgetSize; sm: WidgetSize };
  /** 대시보드에 한 개만 둘 수 있는지 */
  singleton: boolean;
}

const sz = (w: number, h: number): WidgetSize => ({ w, h });

export const WIDGET_REGISTRY: readonly WidgetManifest[] = [
  {
    type: 'core.welcome', moduleKey: 'dashboard', title: '오늘', description: '날짜와 인사, 현재 공간',
    status: 'available', defaultSize: { lg: sz(8, 2), sm: sz(2, 2) }, minSize: { lg: sz(4, 2), sm: sz(2, 2) }, singleton: true,
  },
  {
    type: 'core.workspace-summary', moduleKey: 'dashboard', title: '공간 요약', description: '멤버 수, 내 역할, 활성 모듈 수',
    status: 'available', defaultSize: { lg: sz(4, 2), sm: sz(2, 2) }, minSize: { lg: sz(3, 2), sm: sz(2, 2) }, singleton: true,
  },
  {
    type: 'core.modules', moduleKey: 'dashboard', title: '생활 모듈', description: '활성화된 모듈 바로가기',
    status: 'available', defaultSize: { lg: sz(6, 4), sm: sz(2, 4) }, minSize: { lg: sz(4, 3), sm: sz(2, 3) }, singleton: true,
  },
  {
    type: 'core.activity', moduleKey: 'dashboard', title: '최근 활동', description: '이 공간에서 일어난 변경 기록',
    status: 'available', defaultSize: { lg: sz(6, 4), sm: sz(2, 4) }, minSize: { lg: sz(4, 3), sm: sz(2, 3) }, singleton: true,
  },
  ...(
    [
      ['calendar.today', 'calendar', '오늘의 일정'],
      ['tasks.today', 'tasks', '오늘의 할 일'],
      ['finance.monthly-spending', 'finance', '월간 소비'],
      ['finance.budget', 'finance', '월간 예산'],
      ['subscription.upcoming', 'subscription', '예정된 정기결제'],
      ['food.expiring', 'food', '소비기한 임박'],
      ['inventory.low-stock', 'inventory', '재고 부족'],
      ['shopping.list', 'shopping', '장보기 목록'],
      ['maintenance.upcoming', 'maintenance', '유지보수 예정'],
      ['automation.runs', 'automation', '자동화 실행 현황'],
      ['tasks.goals', 'tasks', '목표 진행률'],
    ] as const
  ).map(([type, moduleKey, title]): WidgetManifest => ({
    type, moduleKey, title, description: `${title} (모듈 구현 후 제공)`, status: 'planned',
    defaultSize: { lg: sz(4, 3), sm: sz(2, 3) }, minSize: { lg: sz(3, 2), sm: sz(2, 2) }, singleton: true,
  })),
];

export const WIDGETS_BY_TYPE = Object.fromEntries(WIDGET_REGISTRY.map((w) => [w.type, w])) as Record<WidgetType, WidgetManifest>;

const gridItemSchema = (cols: number) =>
  z
    .object({
      x: z.number().int().min(0).max(cols - 1),
      y: z.number().int().min(0).max(1000),
      w: z.number().int().min(1).max(cols),
      h: z.number().int().min(1).max(12),
    })
    .refine((item) => item.x + item.w <= cols, { message: `x + w는 ${cols} 이하여야 합니다` });

export const widgetLayoutsSchema = z.object({
  lg: gridItemSchema(GRID_COLS.lg),
  sm: gridItemSchema(GRID_COLS.sm),
});
export type WidgetLayouts = z.infer<typeof widgetLayoutsSchema>;

/** 기본 대시보드 배치 (가입·새 공간 생성 시) */
export const DEFAULT_DASHBOARD: { type: WidgetType; layouts: WidgetLayouts }[] = [
  { type: 'core.welcome', layouts: { lg: { x: 0, y: 0, w: 8, h: 2 }, sm: { x: 0, y: 0, w: 2, h: 2 } } },
  { type: 'core.workspace-summary', layouts: { lg: { x: 8, y: 0, w: 4, h: 2 }, sm: { x: 0, y: 2, w: 2, h: 2 } } },
  { type: 'core.modules', layouts: { lg: { x: 0, y: 2, w: 6, h: 4 }, sm: { x: 0, y: 4, w: 2, h: 4 } } },
  { type: 'core.activity', layouts: { lg: { x: 6, y: 2, w: 6, h: 4 }, sm: { x: 0, y: 8, w: 2, h: 4 } } },
];
