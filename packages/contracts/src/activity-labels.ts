/** 감사 로그 action 코드 (서버 기록·클라이언트 표시 공용) */
export const AuditActions = {
  AUTH_SIGNUP: 'auth.signup',
  AUTH_LOGIN: 'auth.login',
  AUTH_LOGIN_FAILED: 'auth.login_failed',
  AUTH_LOGOUT: 'auth.logout',
  AUTH_REFRESH_REUSE: 'auth.refresh_reuse_detected',
  AUTH_PASSWORD_CHANGED: 'auth.password_changed',
  AUTH_SESSION_REVOKED: 'auth.session_revoked',
  WORKSPACE_CREATED: 'workspace.created',
  WORKSPACE_UPDATED: 'workspace.updated',
  MEMBER_ROLE_CHANGED: 'member.role_changed',
  MEMBER_REMOVED: 'member.removed',
  MEMBER_LEFT: 'member.left',
  MEMBER_JOINED: 'member.joined',
  INVITATION_CREATED: 'invitation.created',
  INVITATION_REVOKED: 'invitation.revoked',
  MODULE_ENABLED: 'module.enabled',
  MODULE_DISABLED: 'module.disabled',
} as const;

export type AuditAction = (typeof AuditActions)[keyof typeof AuditActions];

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  'workspace.created': '공간을 만들었습니다',
  'workspace.updated': '공간 설정을 변경했습니다',
  'member.role_changed': '멤버 역할을 변경했습니다',
  'member.removed': '멤버를 내보냈습니다',
  'member.left': '공간에서 나갔습니다',
  'member.joined': '공간에 참여했습니다',
  'invitation.created': '초대 링크를 만들었습니다',
  'invitation.revoked': '초대 링크를 취소했습니다',
  'module.enabled': '모듈을 켰습니다',
  'module.disabled': '모듈을 껐습니다',
};
