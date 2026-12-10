import { z } from 'zod';

/** Workspace 역할. 순위가 높을수록 권한이 크다. */
export const WorkspaceRoles = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const;
export const workspaceRoleSchema = z.enum(WorkspaceRoles);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

export const ROLE_RANK: Record<WorkspaceRole, number> = {
  OWNER: 4,
  ADMIN: 3,
  MEMBER: 2,
  VIEWER: 1,
};

export const ROLE_LABEL: Record<WorkspaceRole, string> = {
  OWNER: '소유자',
  ADMIN: '관리자',
  MEMBER: '멤버',
  VIEWER: '보기 전용',
};

export function hasRole(actual: WorkspaceRole, required: WorkspaceRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

/** 이름 있는 권한 → 필요한 최소 역할. 화면 노출 여부와 서버 검증이 같은 표를 쓴다. */
export const PERMISSION_MIN_ROLE = {
  'workspace.read': 'VIEWER',
  'dashboard.customize': 'VIEWER',
  'data.write': 'MEMBER',
  'workspace.manage': 'ADMIN',
  'modules.manage': 'ADMIN',
  'invitations.manage': 'ADMIN',
  'members.manage': 'ADMIN',
  'workspace.delete': 'OWNER',
} as const satisfies Record<string, WorkspaceRole>;

export type Permission = keyof typeof PERMISSION_MIN_ROLE;

export function can(role: WorkspaceRole, permission: Permission): boolean {
  return hasRole(role, PERMISSION_MIN_ROLE[permission]);
}

export type MemberChangeDecision =
  | { allowed: true }
  | { allowed: false; reason: 'OWNER_INVARIANT' | 'MEMBER_CHANGE_FORBIDDEN' | 'SELF_CHANGE' };

/**
 * actor가 target의 역할을 nextRole로 바꿀 수 있는지 판단한다.
 * - OWNER 역할은 부여·박탈할 수 없다 (소유권 이전은 별도 기능).
 * - 본인 역할은 바꿀 수 없다.
 * - OWNER 외에는 자신보다 낮은 역할의 멤버만, 자신보다 낮은 역할로만 바꿀 수 있다.
 */
export function canChangeMemberRole(
  actor: { userId: string; role: WorkspaceRole },
  target: { userId: string; role: WorkspaceRole },
  nextRole: WorkspaceRole,
): MemberChangeDecision {
  if (target.role === 'OWNER' || nextRole === 'OWNER') return { allowed: false, reason: 'OWNER_INVARIANT' };
  if (actor.userId === target.userId) return { allowed: false, reason: 'SELF_CHANGE' };
  if (!can(actor.role, 'members.manage')) return { allowed: false, reason: 'MEMBER_CHANGE_FORBIDDEN' };
  if (actor.role === 'OWNER') return { allowed: true };
  if (ROLE_RANK[target.role] >= ROLE_RANK[actor.role] || ROLE_RANK[nextRole] >= ROLE_RANK[actor.role]) {
    return { allowed: false, reason: 'MEMBER_CHANGE_FORBIDDEN' };
  }
  return { allowed: true };
}

/**
 * actor가 target을 Workspace에서 제거(또는 본인 탈퇴)할 수 있는지 판단한다.
 */
export function canRemoveMember(
  actor: { userId: string; role: WorkspaceRole },
  target: { userId: string; role: WorkspaceRole },
): MemberChangeDecision {
  if (target.role === 'OWNER') return { allowed: false, reason: 'OWNER_INVARIANT' };
  if (actor.userId === target.userId) return { allowed: true }; // 본인 탈퇴
  if (!can(actor.role, 'members.manage')) return { allowed: false, reason: 'MEMBER_CHANGE_FORBIDDEN' };
  if (actor.role === 'OWNER') return { allowed: true };
  if (ROLE_RANK[target.role] >= ROLE_RANK[actor.role]) return { allowed: false, reason: 'MEMBER_CHANGE_FORBIDDEN' };
  return { allowed: true };
}

/** 초대로 부여할 수 있는 역할인지. OWNER는 ADMIN까지, 그 외는 자신보다 낮은 역할만. */
export function canInviteWithRole(actorRole: WorkspaceRole, role: WorkspaceRole): boolean {
  if (role === 'OWNER') return false;
  if (!can(actorRole, 'invitations.manage')) return false;
  if (actorRole === 'OWNER') return true;
  return ROLE_RANK[role] < ROLE_RANK[actorRole];
}
