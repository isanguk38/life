import { z } from 'zod';

/**
 * Module Registry. 공통 레이아웃·내비게이션·위젯 선택기는 이 목록만 읽는다.
 * 새 모듈 추가 절차: docs/MODULE_SYSTEM.md §5
 */
export const ModuleKeys = [
  'dashboard',
  'finance',
  'subscription',
  'space',
  'inventory',
  'food',
  'shopping',
  'calendar',
  'tasks',
  'maintenance',
  'automation',
  'family',
  'qr',
  'health',
  'vehicle',
  'documents',
] as const;

export const moduleKeySchema = z.enum(ModuleKeys);
export type ModuleKey = z.infer<typeof moduleKeySchema>;

export type ModuleCategory = 'core' | 'life' | 'home' | 'people' | 'system';
export type ModuleStatus = 'available' | 'planned';

export interface ModuleManifest {
  key: ModuleKey;
  name: string;
  description: string;
  /** Lucide 아이콘 이름 (kebab-case) */
  icon: string;
  category: ModuleCategory;
  status: ModuleStatus;
  /** 구현(예정) Phase */
  phase: number;
  /** true면 비활성화할 수 없다 */
  isCore: boolean;
  dependencies: ModuleKey[];
  navOrder: number;
  /** planned 모듈: 구현 예정 기능 요약. available 모듈: 아직 남은 예정 기능 (화면에 '예정'으로 표시) */
  plannedFeatures: string[];
  /** 발행 예정 도메인 이벤트 (docs/EVENT_SPEC.md) */
  events: string[];
  /** 제공 예정 자동화 액션 (docs/AUTOMATION_ENGINE.md) */
  automationActions: string[];
}

const m = (manifest: ModuleManifest) => manifest;

export const MODULE_REGISTRY: readonly ModuleManifest[] = [
  m({
    key: 'dashboard', name: '홈', description: '오늘의 생활 상태를 한눈에 보는 위젯 대시보드',
    icon: 'layout-dashboard', category: 'core', status: 'available', phase: 1, isCore: true,
    dependencies: [], navOrder: 0, plannedFeatures: [], events: [], automationActions: [],
  }),
  m({
    key: 'finance', name: '재정', description: '수입·지출, 예산, 금융 계정과 공동 생활비',
    icon: 'wallet', category: 'life', status: 'available', phase: 2, isCore: false, dependencies: [], navOrder: 10,
    plannedFeatures: ['공동 생활비 정산 (Phase 5)', '예산 초과 알림 (Phase 4)', '다중 통화', '기간별 상세 분석 차트'],
    events: ['transaction.created', 'transaction.updated', 'transaction.deleted', 'budget.exceeded'], automationActions: ['finance.create_transaction'],
  }),
  m({
    key: 'subscription', name: '구독', description: '정기결제와 고정 지출의 결제 주기 관리',
    icon: 'repeat', category: 'life', status: 'available', phase: 3, isCore: false, dependencies: ['finance'], navOrder: 11,
    plannedFeatures: ['결제 예정 알림 (Phase 4)', '결제일에 지출 자동 기록 (Phase 4)', '해지 추천'],
    events: ['subscription.deleted'], automationActions: [],
  }),
  m({
    key: 'space', name: '우리 집', description: '집 > 방 > 수납장 > 서랍 계층으로 실제 공간을 구성',
    icon: 'house', category: 'home', status: 'available', phase: 2, isCore: false, dependencies: [], navOrder: 20,
    plannedFeatures: ['2D 평면도 편집기 (Phase 6)', '장소 QR (Phase 5)'],
    events: [], automationActions: [],
  }),
  m({
    key: 'inventory', name: '물건', description: '물건·자산과 소모성 재고, 보관 위치와 이력',
    icon: 'package', category: 'home', status: 'available', phase: 2, isCore: false, dependencies: [], navOrder: 21,
    plannedFeatures: ['보증 만료 알림 (Phase 4)', '재고 부족 시 장보기 자동 추가 (Phase 4)', '바코드 스캔 (Phase 5)'],
    events: ['item.created', 'item.updated', 'item.deleted', 'inventory.changed', 'inventory.depleted'],
    automationActions: ['inventory.adjust'],
  }),
  m({
    key: 'food', name: '냉장고', description: '식재료 구매 단위별 소비기한과 보관 상태',
    icon: 'refrigerator', category: 'home', status: 'available', phase: 2, isCore: false, dependencies: ['inventory'], navOrder: 22,
    plannedFeatures: ['소비기한 임박 알림 (Phase 4)', '폐기 비용 분석'],
    events: ['food.expiring'], automationActions: [],
  }),
  m({
    key: 'shopping', name: '장보기', description: '공동 장보기 목록과 구매 완료 → 재고·지출 연동',
    icon: 'shopping-cart', category: 'home', status: 'available', phase: 2, isCore: false, dependencies: ['inventory'], navOrder: 23,
    plannedFeatures: ['반복 구매 상품', '가격 비교', '실시간 동시 편집 (Phase 5)'],
    events: ['shopping.purchased'], automationActions: ['shopping.add_item'],
  }),
  m({
    key: 'calendar', name: '일정', description: '개인·공유 일정과 생활 모듈이 만든 일정',
    icon: 'calendar', category: 'life', status: 'available', phase: 3, isCore: false, dependencies: [], navOrder: 30,
    plannedFeatures: ['주 보기', '참석자·개인 일정 공개 범위 (Phase 5)', '충돌 확인', '외부 캘린더 연동 (Phase 7)'],
    events: ['calendar_event.deleted'], automationActions: ['calendar.create_event'],
  }),
  m({
    key: 'tasks', name: '할 일', description: '할 일, 반복 할 일, 습관과 목표',
    icon: 'list-checks', category: 'life', status: 'available', phase: 3, isCore: false, dependencies: [], navOrder: 31,
    plannedFeatures: ['하위 작업', '습관 연속 기록', '목표 진행률'],
    events: ['task.created', 'task.completed', 'task.deleted'], automationActions: ['tasks.create_task'],
  }),
  m({
    key: 'maintenance', name: '유지보수', description: '필터 교체, 청소 등 반복 관리 주기',
    icon: 'wrench', category: 'home', status: 'available', phase: 3, isCore: false, dependencies: ['calendar'], navOrder: 32,
    plannedFeatures: ['예정일 알림 (Phase 4)', '물건·장소별 관리 묶음'],
    events: ['maintenance.completed', 'maintenance_rule.deleted'], automationActions: [],
  }),
  m({
    key: 'automation', name: '자동화', description: 'WHEN–IF–THEN 생활 규칙으로 반복 작업 자동 처리',
    icon: 'workflow', category: 'system', status: 'planned', phase: 4, isCore: false, dependencies: [], navOrder: 90,
    plannedFeatures: ['규칙 편집기', '이벤트·스케줄 트리거', 'Dry Run', '실행 이력·재시도', '규칙 템플릿'],
    events: [], automationActions: ['notification.create'],
  }),
  m({
    key: 'family', name: '가족', description: '가족·동거인과 함께 쓰는 공간과 집안일 분담',
    icon: 'users', category: 'people', status: 'planned', phase: 5, isCore: false, dependencies: [], navOrder: 40,
    plannedFeatures: ['집안일 담당자 지정', '공동 생활비 정산', '실시간 동기화', '소유권 이전'],
    events: [], automationActions: [],
  }),
  m({
    key: 'qr', name: 'Life QR', description: '물건·수납함·가전에 QR을 붙여 바로 확인',
    icon: 'qr-code', category: 'home', status: 'planned', phase: 5, isCore: false, dependencies: ['inventory'], navOrder: 24,
    plannedFeatures: ['QR 생성·인쇄', '카메라 스캔', '권한 검증된 접근', '만료형 공개 공유'],
    events: [], automationActions: [],
  }),
  m({
    key: 'health', name: '건강', description: '체중, 운동, 수면, 영양제 기록',
    icon: 'heart-pulse', category: 'life', status: 'planned', phase: 6, isCore: false, dependencies: [], navOrder: 50,
    plannedFeatures: ['체중·체성분 기록', '운동 루틴', '수면·물 섭취', '영양제 일정'],
    events: [], automationActions: [],
  }),
  m({
    key: 'vehicle', name: '자동차', description: '주유, 정비, 검사·보험 일정과 유지비',
    icon: 'car', category: 'life', status: 'planned', phase: 6, isCore: false, dependencies: ['maintenance'], navOrder: 51,
    plannedFeatures: ['주유·연비', '정비 이력', '소모품 교체 주기', '검사·보험 만료일', '유지비 통계'],
    events: [], automationActions: [],
  }),
  m({
    key: 'documents', name: '문서', description: '보증서, 영수증, 계약서와 유효기간',
    icon: 'file-text', category: 'life', status: 'planned', phase: 6, isCore: false, dependencies: [], navOrder: 52,
    plannedFeatures: ['문서 보관·암호화', '유효기간·갱신 일정', '물건·지출 연결', '다운로드 이력'],
    events: ['document.expiring'], automationActions: [],
  }),
];

export const MODULES_BY_KEY: Readonly<Record<ModuleKey, ModuleManifest>> = Object.fromEntries(
  MODULE_REGISTRY.map((mod) => [mod.key, mod]),
) as Record<ModuleKey, ModuleManifest>;

export function getModule(key: string): ModuleManifest | undefined {
  return (MODULES_BY_KEY as Record<string, ModuleManifest | undefined>)[key];
}
