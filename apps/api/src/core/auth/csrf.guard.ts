import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../common/app-error';
import { COOKIE_CSRF } from '../../common/cookies';
import { safeEqual } from '../../common/crypto';
import { AppRequest, IS_DEVICE_ROUTE } from '../../common/request-context';
import { env, parseOrigins } from '../../infrastructure/env';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF 방어 (double-submit cookie + Origin 검사).
 * 변경 요청은 X-CSRF-Token 헤더가 lifeos_csrf 쿠키와 같아야 하고,
 * Origin 헤더가 있으면 허용된 웹 Origin이어야 한다.
 * 기기 라우트(@DeviceRoute)는 쿠키를 쓰지 않고 Bearer 토큰으로만 인증하므로 제외한다.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AppRequest>();
    if (SAFE_METHODS.has(req.method)) return true;
    if (this.reflector.getAllAndOverride<boolean>(IS_DEVICE_ROUTE, [context.getHandler(), context.getClass()])) return true;

    const origin = req.headers.origin;
    if (origin && !parseOrigins(env().WEB_ORIGIN).includes(origin)) {
      throw new AppError('CSRF_INVALID', 403, '허용되지 않은 출처의 요청입니다');
    }

    const cookie: string | undefined = req.cookies?.[COOKIE_CSRF];
    const header = req.headers['x-csrf-token'];
    if (!cookie || typeof header !== 'string' || !safeEqual(cookie, header)) {
      throw new AppError('CSRF_INVALID', 403, '보안 토큰이 유효하지 않습니다. 페이지를 새로고침하세요');
    }
    return true;
  }
}
