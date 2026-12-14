import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { LoginInput, LoginResult, loginSchema, MfaLoginInput, mfaLoginSchema, SessionDto, SignupInput, signupSchema } from '@life-os/contracts';
import type { Response } from 'express';
import { clearAuthCookies, COOKIE_CSRF, COOKIE_REFRESH, setAuthCookies, setCsrfCookie } from '../../common/cookies';
import { randomToken } from '../../common/crypto';
import { AppRequest, AuthUser, CurrentUser, Public } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { env } from '../../infrastructure/env';
import { AuthService } from './auth.service';
import { MfaService } from './mfa.service';
import { SessionService } from './session.service';

// limit은 함수로 지연 평가한다 (데코레이터 평가 시점에는 env가 아직 로드되지 않았을 수 있음)
const authLimit = () => ({ default: { limit: () => env().AUTH_RATE_LIMIT, ttl: 60_000 } });

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
  ) {}

  /** CSRF 토큰 발급 (이미 있으면 재사용) */
  @Public()
  @Get('csrf')
  csrf(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response): { csrfToken: string } {
    const existing: string | undefined = req.cookies?.[COOKIE_CSRF];
    const token = existing && existing.length >= 32 ? existing : randomToken(32);
    setCsrfCookie(res, token);
    return { csrfToken: token };
  }

  @Public()
  @Throttle(authLimit())
  @Post('signup')
  @ApiZodBody(signupSchema)
  async signup(
    @Body(zod(signupSchema)) body: SignupInput,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ workspaceId: string }> {
    const result = await this.auth.signup(body, req.headers['user-agent']);
    setAuthCookies(res, result);
    return { workspaceId: result.workspaceId };
  }

  @Public()
  @Throttle(authLimit())
  @Post('login')
  @HttpCode(200)
  @ApiZodBody(loginSchema)
  async login(
    @Body(zod(loginSchema)) body: LoginInput,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResult> {
    const result = await this.auth.login(body, req.headers['user-agent']);
    if ('challengeToken' in result) return { mfaRequired: true, challengeToken: result.challengeToken };
    setAuthCookies(res, result);
    return { ok: true };
  }

  /** 2단계 인증 코드 확인 (Phase 7). 확인 토큰당 5번, 5분 */
  @Public()
  @Throttle(authLimit())
  @Post('login/mfa')
  @HttpCode(200)
  @ApiZodBody(mfaLoginSchema)
  async loginMfa(
    @Body(zod(mfaLoginSchema)) body: MfaLoginInput,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    const tokens = await this.mfa.completeLogin(body.challengeToken, body.code, req.headers['user-agent']);
    setAuthCookies(res, tokens);
    return { ok: true };
  }

  @Public()
  @Throttle(authLimit())
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response): Promise<{ ok: true }> {
    try {
      const tokens = await this.sessions.rotate(req.cookies?.[COOKIE_REFRESH], req.headers['user-agent']);
      setAuthCookies(res, tokens);
      return { ok: true };
    } catch (error) {
      // 경합(REFRESH_RACE)은 다른 탭이 새 쿠키를 받았으므로 쿠키를 지우지 않는다.
      if ((error as { code?: string }).code === 'REFRESH_INVALID') clearAuthCookies(res);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response): Promise<{ ok: true }> {
    await this.auth.logout(user.userId, user.sessionId);
    clearAuthCookies(res);
    return { ok: true };
  }

  @Get('sessions')
  listSessions(@CurrentUser() user: AuthUser): Promise<SessionDto[]> {
    return this.sessions.listActive(user.userId, user.sessionId);
  }

  @Delete('sessions/:sessionId')
  async revokeSession(
    @CurrentUser() user: AuthUser,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ): Promise<{ ok: true }> {
    await this.auth.revokeSession(user.userId, sessionId);
    return { ok: true };
  }
}
