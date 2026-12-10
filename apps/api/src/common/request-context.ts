import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { ModuleKey, WorkspaceRole } from '@life-os/contracts';
import type { Request } from 'express';
import { Errors } from './app-error';

export interface AuthUser {
  userId: string;
  sessionId: string;
}

export interface WorkspaceMemberContext {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

export interface AppRequest extends Request {
  auth?: AuthUser;
  member?: WorkspaceMemberContext;
}

export const IS_PUBLIC = 'lifeos:isPublic';
/** 인증 없이 접근 가능한 라우트 */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const REQUIRED_ROLE = 'lifeos:requiredRole';
/** WorkspaceGuard가 검사할 최소 역할 (기본 VIEWER) */
export const RequireRole = (role: WorkspaceRole) => SetMetadata(REQUIRED_ROLE, role);

export const REQUIRED_MODULE = 'lifeos:requiredModule';
/** WorkspaceGuard가 해당 모듈이 이 Workspace에서 켜져 있는지 검사한다 (꺼져 있으면 403 MODULE_DISABLED) */
export const RequireModule = (key: ModuleKey) => SetMetadata(REQUIRED_MODULE, key);

/** 인증된 사용자 */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  if (!req.auth) throw Errors.unauthenticated();
  return req.auth;
});

/** WorkspaceGuard가 검증한 현재 Workspace 멤버십 */
export const CurrentMember = createParamDecorator((_: unknown, ctx: ExecutionContext): WorkspaceMemberContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  if (!req.member) throw Errors.workspaceForbidden();
  return req.member;
});
