import { z } from 'zod';
import type { ModuleKey } from './modules';
import { ROLE_RANK, workspaceRoleSchema, type WorkspaceRole } from './permissions';

/**
 * Phase 5 Shared Life 계약: 소유권 이전, 모듈 공개 범위, Life QR, Web Push, 실시간 변경 알림, 가족 현황.
 * 설계: docs/SHARED_LIFE.md
 */

const uuid = z.string().uuid();

/* ───────────── 소유권 이전 ───────────── */

export const transferOwnershipSchema = z.object({
  userId: uuid,
  /** 본인 확인용 현재 비밀번호 */
  password: z.string().min(1).max(128),
});
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;

/* ───────────── 모듈 공개 범위 ───────────── */

/** 공개 범위로 고를 수 있는 역할 (OWNER만 보기는 고를 수 없다: 관리자가 스스로 잠기는 것을 막는다) */
export const ModuleVisibilityRoles = ['VIEWER', 'MEMBER', 'ADMIN'] as const;
export const setModuleVisibilitySchema = z.object({ minRole: z.enum(ModuleVisibilityRoles) });
export type SetModuleVisibilityInput = z.infer<typeof setModuleVisibilitySchema>;

export const MODULE_VISIBILITY_LABEL: Record<(typeof ModuleVisibilityRoles)[number], string> = {
  VIEWER: '모든 멤버',
  MEMBER: '보기 전용 멤버 제외',
  ADMIN: '관리자만',
};

/** 이 역할이 공개 범위 minRole인 모듈을 볼 수 있는가 (OWNER는 항상 볼 수 있다) */
export function canViewModule(role: WorkspaceRole, minRole: WorkspaceRole): boolean {
  return role === 'OWNER' || ROLE_RANK[role] >= ROLE_RANK[minRole];
}

/* ───────────── Life QR ───────────── */

export const QrTargetTypes = ['space', 'item'] as const;
export type QrTargetType = (typeof QrTargetTypes)[number];
export const QR_TARGET_LABEL: Record<QrTargetType, string> = { space: '장소', item: '물건' };

export const createQrSchema = z.object({ targetType: z.enum(QrTargetTypes), targetId: uuid });
export type CreateQrInput = z.infer<typeof createQrSchema>;

export const qrListQuerySchema = z.object({
  targetType: z.enum(QrTargetTypes).optional(),
  targetId: uuid.optional(),
});

/** QR 코드 형식: base64url 16자 (96bit 무작위) */
export const qrCodeParamSchema = z.string().regex(/^[A-Za-z0-9_-]{16}$/);

export interface QrCodeDto {
  id: string;
  code: string;
  /** 스캔하면 열리는 경로 (웹 주소 기준 상대 경로) */
  path: string;
  targetType: QrTargetType;
  targetId: string;
  label: string;
  /** 대상이 지워졌으면 false */
  targetAvailable: boolean;
  revoked: boolean;
  openCount: number;
  lastOpenedAt: string | null;
  createdAt: string;
}

/** 스캔 결과: 열 화면 */
export interface QrResolveDto {
  workspaceId: string;
  workspaceName: string;
  targetType: QrTargetType;
  targetId: string;
  label: string;
  /** Workspace 기준 상대 경로 (예: /m/inventory?item=…) */
  path: string;
}

export function qrTargetPath(targetType: QrTargetType, targetId: string): string {
  // 장소 QR은 그 장소에 있는 물건 목록으로 연다
  return targetType === 'item' ? `/m/inventory?item=${targetId}` : `/m/inventory?space=${targetId}`;
}

/* ───────────── Web Push ───────────── */

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000).refine((u) => u.startsWith('https://'), '푸시 주소는 https여야 합니다'),
  keys: z.object({
    p256dh: z.string().min(16).max(200).regex(/^[A-Za-z0-9_-]+=*$/),
    auth: z.string().min(8).max(100).regex(/^[A-Za-z0-9_-]+=*$/),
  }),
  label: z.string().trim().max(80).optional(),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().url().max(1000) });

export interface PushConfigDto {
  /** 서버에 VAPID 키가 설정되어 있는가. false면 휴대폰 알림을 켤 수 없다 */
  enabled: boolean;
  publicKey: string | null;
}

export interface PushSubscriptionDto {
  id: string;
  /** 이 브라우저의 구독인지 화면에서 비교하는 용도 (본인에게만 내려간다) */
  endpoint: string;
  label: string | null;
  createdAt: string;
  lastSuccessAt: string | null;
}

/* ───────────── 실시간 변경 알림 (SSE) ───────────── */

/** 화면이 다시 불러올 범위. 모듈 키, workspace(멤버·설정·모듈), notification(내 알림) */
export type LiveScope = ModuleKey | 'workspace' | 'notification' | 'activity';

export interface LiveChangeDto {
  scope: LiveScope;
  /** 감사 로그 action 코드 (예: shopping.added). 데이터 내용은 보내지 않는다 */
  action: string;
}

/** 감사 로그 action 접두어 → 화면 범위 */
const ACTION_SCOPE: Record<string, LiveScope> = {
  finance: 'finance',
  space: 'space',
  item: 'inventory',
  inventory: 'inventory',
  food: 'food',
  shopping: 'shopping',
  task: 'tasks',
  calendar: 'calendar',
  maintenance: 'maintenance',
  subscription: 'subscription',
  automation: 'automation',
  qr: 'qr',
  vehicle: 'vehicle',
  document: 'documents',
  custom: 'custom',
  workspace: 'workspace',
  member: 'workspace',
  invitation: 'workspace',
  module: 'workspace',
};

/** 이 범위(모듈)에 속하는 감사 로그 action 접두어 (예: inventory → ['item.', 'inventory.']) — 활동 목록 거르기용 */
export function actionPrefixesOfScope(scope: LiveScope): string[] {
  return Object.entries(ACTION_SCOPE)
    .filter(([, s]) => s === scope)
    .map(([prefix]) => `${prefix}.`);
}

export function liveScopeOfAction(action: string): LiveScope {
  if (action === 'notification') return 'notification';
  return ACTION_SCOPE[action.split('.')[0] ?? ''] ?? 'activity';
}

/* ───────────── 가족 현황 ───────────── */

export interface FamilyMemberLoadDto {
  userId: string | null;
  displayName: string;
  role: WorkspaceRole | null;
  openTasks: number;
  overdueTasks: number;
  dueThisWeek: number;
  completedThisWeek: number;
}

export interface FamilyOverviewDto {
  /** 멤버별 할 일 분담 (담당자 없음은 userId null 한 줄) */
  members: FamilyMemberLoadDto[];
  /** 할 일 모듈이 꺼져 있으면 false (분담 수치 없음) */
  tasksEnabled: boolean;
}

export const familyRoleSchema = workspaceRoleSchema;
