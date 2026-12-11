import { applyDecorators, createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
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

/** 결제 알림 수집 기기 (DeviceGuard가 검증) */
export interface CaptureDeviceContext {
  deviceId: string;
  workspaceId: string;
  userId: string;
}

export interface AppRequest extends Request {
  auth?: AuthUser;
  member?: WorkspaceMemberContext;
  device?: CaptureDeviceContext;
}

export const IS_PUBLIC = 'lifeos:isPublic';
/** 인증 없이 접근 가능한 라우트 */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const IS_DEVICE_ROUTE = 'lifeos:isDeviceRoute';
/**
 * 결제 알림 수집 기기용 라우트. 쿠키 세션 대신 Authorization: Bearer 기기 토큰으로 인증하므로
 * 쿠키 인증 가드와 CSRF 검사를 건너뛴다 (브라우저가 자동으로 붙이는 자격 증명이 없어 CSRF 대상이 아니다).
 */
export const DeviceRoute = () => applyDecorators(SetMetadata(IS_PUBLIC, true), SetMetadata(IS_DEVICE_ROUTE, true));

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

/** DeviceGuard가 검증한 수집 기기 */
export const CurrentDevice = createParamDecorator((_: unknown, ctx: ExecutionContext): CaptureDeviceContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  if (!req.device) throw Errors.unauthenticated();
  return req.device;
});
