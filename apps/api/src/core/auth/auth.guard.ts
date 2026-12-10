import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Errors } from '../../common/app-error';
import { COOKIE_ACCESS } from '../../common/cookies';
import { AppRequest, IS_PUBLIC } from '../../common/request-context';
import { SessionService } from './session.service';

/**
 * 전역 인증 가드. access JWT 서명·만료를 확인하고, 세션이 폐기되지 않았는지 DB에서 확인한다.
 * → 로그아웃·세션 강제종료가 access token 만료를 기다리지 않고 즉시 반영된다.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AppRequest>();
    const token: string | undefined = req.cookies?.[COOKIE_ACCESS];
    if (!token) throw Errors.unauthenticated();

    let payload: { sub?: string; sid?: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw Errors.unauthenticated();
    }
    if (!payload.sub || !payload.sid) throw Errors.unauthenticated();
    if (!(await this.sessions.isActive(payload.sid, payload.sub))) throw Errors.unauthenticated();

    req.auth = { userId: payload.sub, sessionId: payload.sid };
    return true;
  }
}
