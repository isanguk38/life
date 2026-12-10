import type { CookieOptions, Response } from 'express';
import { isProduction } from '../infrastructure/env';

export const COOKIE_ACCESS = 'lifeos_at';
export const COOKIE_REFRESH = 'lifeos_rt';
export const COOKIE_CSRF = 'lifeos_csrf';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

const base = (): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: isProduction() });

export function setAuthCookies(res: Response, tokens: { accessToken: string; refreshToken: string }): void {
  res.cookie(COOKIE_ACCESS, tokens.accessToken, { ...base(), path: '/api', maxAge: ACCESS_TTL_SECONDS * 1000 });
  res.cookie(COOKIE_REFRESH, tokens.refreshToken, { ...base(), path: '/api/v1/auth', maxAge: REFRESH_TTL_SECONDS * 1000 });
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(COOKIE_ACCESS, { ...base(), path: '/api' });
  res.clearCookie(COOKIE_REFRESH, { ...base(), path: '/api/v1/auth' });
}

export function setCsrfCookie(res: Response, token: string): void {
  // 클라이언트 JS가 읽어 헤더로 보내야 하므로 HttpOnly가 아니다.
  res.cookie(COOKIE_CSRF, token, { httpOnly: false, sameSite: 'lax', secure: isProduction(), path: '/' });
}
