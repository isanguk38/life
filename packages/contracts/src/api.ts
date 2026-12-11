import { z } from 'zod';
import { ModuleCategory, ModuleKey, ModuleStatus, moduleKeySchema } from './modules';
import { WorkspaceRole, workspaceRoleSchema } from './permissions';
import { MAX_WIDGETS, WidgetLayouts, WidgetType, widgetLayoutsSchema, widgetTypeSchema } from './widgets';

/* ───────────── 공통 ───────────── */

export const timezoneSchema = z.string().min(1).max(64).refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: '유효한 IANA 시간대가 아닙니다' },
);

export const uuidSchema = z.string().uuid();
export const emailSchema = z.string().trim().toLowerCase().email('이메일 형식이 올바르지 않습니다').max(254);
export const passwordSchema = z.string().min(10, '비밀번호는 10자 이상이어야 합니다').max(128, '비밀번호는 128자 이하여야 합니다');
export const displayNameSchema = z.string().trim().min(1, '이름을 입력하세요').max(50);

/* ───────────── Auth ───────────── */

export const signupSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    displayName: displayNameSchema,
    timezone: timezoneSchema.optional(),
  })
  .refine((v) => v.password.toLowerCase() !== v.email, { message: '비밀번호는 이메일과 같을 수 없습니다', path: ['password'] });
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export interface SessionDto {
  id: string;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
}

/* ───────────── Me ───────────── */

export const ThemePreferences = ['SYSTEM', 'LIGHT', 'DARK'] as const;
export const themePreferenceSchema = z.enum(ThemePreferences);
export type ThemePreference = z.infer<typeof themePreferenceSchema>;

export const updateMeSchema = z.object({
  displayName: displayNameSchema.optional(),
  timezone: timezoneSchema.optional(),
  themePreference: themePreferenceSchema.optional(),
  lastWorkspaceId: uuidSchema.optional(),
});
export type UpdateMeInput = z.infer<typeof updateMeSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const deleteAccountSchema = z.object({ password: z.string().min(1).max(128) });
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;

export interface MeDto {
  id: string;
  email: string;
  displayName: string;
  timezone: string;
  themePreference: ThemePreference;
  lastWorkspaceId: string | null;
  createdAt: string;
}

/* ───────────── Workspace ───────────── */

export const WorkspaceTypes = ['PERSONAL', 'FAMILY', 'HOUSEMATE', 'CUSTOM'] as const;
export const workspaceTypeSchema = z.enum(WorkspaceTypes);
export type WorkspaceType = z.infer<typeof workspaceTypeSchema>;
export const WORKSPACE_TYPE_LABEL: Record<WorkspaceType, string> = {
  PERSONAL: '개인 공간',
  FAMILY: '가족 공간',
  HOUSEMATE: '동거인 공간',
  CUSTOM: '공유 공간',
};

export const workspaceNameSchema = z.string().trim().min(1, '이름을 입력하세요').max(40);

export const createWorkspaceSchema = z.object({
  name: workspaceNameSchema,
  type: z.enum(['FAMILY', 'HOUSEMATE', 'CUSTOM']),
  timezone: timezoneSchema.optional(),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = z.object({
  name: workspaceNameSchema.optional(),
  timezone: timezoneSchema.optional(),
  version: z.number().int().min(0),
});
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

export interface WorkspaceDto {
  id: string;
  name: string;
  type: WorkspaceType;
  timezone: string;
  currency: string;
  version: number;
  myRole: WorkspaceRole;
  memberCount: number;
  createdAt: string;
}

export interface MemberDto {
  userId: string;
  displayName: string;
  email: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export const updateMemberSchema = z.object({ role: workspaceRoleSchema });
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

/* ───────────── Invitations ───────────── */

export const createInvitationSchema = z.object({
  role: workspaceRoleSchema.exclude(['OWNER']),
  maxUses: z.number().int().min(1).max(20).default(1),
  expiresInHours: z.number().int().min(1).max(24 * 14).default(72),
});
export type CreateInvitationInput = z.input<typeof createInvitationSchema>;

export interface InvitationDto {
  id: string;
  role: WorkspaceRole;
  maxUses: number;
  usedCount: number;
  expiresAt: string;
  createdAt: string;
  createdByName: string | null;
}

export interface CreatedInvitationDto extends InvitationDto {
  /** 원문 토큰. 이 응답에서만 제공된다. */
  token: string;
}

export interface InvitationPreviewDto {
  workspaceName: string;
  workspaceType: WorkspaceType;
  role: WorkspaceRole;
  expiresAt: string;
  alreadyMember: boolean;
}

/* ───────────── Modules ───────────── */

export const setModuleSchema = z.object({
  enabled: z.boolean(),
  includeDependencies: z.boolean().optional(),
  cascade: z.boolean().optional(),
});
export type SetModuleInput = z.infer<typeof setModuleSchema>;

export interface WorkspaceModuleDto {
  key: ModuleKey;
  name: string;
  description: string;
  icon: string;
  category: ModuleCategory;
  status: ModuleStatus;
  phase: number;
  isCore: boolean;
  dependencies: ModuleKey[];
  navOrder: number;
  plannedFeatures: string[];
  enabled: boolean;
  /** 이 모듈 데이터를 볼 수 있는 최소 역할 (Phase 5). OWNER는 항상 볼 수 있다 */
  minRole: WorkspaceRole;
  /** 요청한 사용자가 이 모듈을 볼 수 있는가 */
  visible: boolean;
}

export interface SetModuleResultDto {
  enabled: ModuleKey[];
  disabled: ModuleKey[];
  modules: WorkspaceModuleDto[];
}

export const moduleKeyParamSchema = moduleKeySchema;

/* ───────────── Dashboard ───────────── */

export const widgetInputSchema = z.object({
  id: uuidSchema.optional(),
  type: widgetTypeSchema,
  layouts: widgetLayoutsSchema,
  settings: z.record(z.string(), z.unknown()).optional(),
});

export const saveDashboardSchema = z.object({
  version: z.number().int().min(0),
  widgets: z.array(widgetInputSchema).max(MAX_WIDGETS),
});
export type SaveDashboardInput = z.infer<typeof saveDashboardSchema>;

export interface DashboardWidgetDto {
  id: string;
  type: WidgetType;
  layouts: WidgetLayouts;
  settings: Record<string, unknown>;
}

export interface DashboardDto {
  id: string;
  version: number;
  widgets: DashboardWidgetDto[];
  updatedAt: string;
}

/* ───────────── Activity ───────────── */

export const activityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(100).optional(),
});
export type ActivityQuery = z.infer<typeof activityQuerySchema>;

export interface ActivityDto {
  id: string;
  action: string;
  actorName: string | null;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ActivityPageDto {
  items: ActivityDto[];
  nextCursor: string | null;
}

/* ───────────── Health ───────────── */

export interface HealthDto {
  status: 'ok' | 'degraded';
  db: 'up' | 'down';
  time: string;
}
