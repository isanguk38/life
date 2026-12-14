import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  MfaConfirmInput,
  mfaConfirmSchema,
  MfaEnableInput,
  mfaEnableSchema,
  MfaPasswordInput,
  mfaPasswordSchema,
  MfaRecoveryCodesDto,
  MfaSetupDto,
  MfaStatusDto,
} from '@life-os/contracts';
import { AuthUser, CurrentUser } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { env } from '../../infrastructure/env';
import { MfaService } from './mfa.service';

// 비밀번호·코드를 받는 경로는 로그인과 같은 빈도 제한
const authLimit = () => ({ default: { limit: () => env().AUTH_RATE_LIMIT, ttl: 60_000 } });

/** 내 2단계 인증 설정 (Phase 7) */
@ApiTags('me')
@Controller('me/mfa')
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @Get()
  status(@CurrentUser() user: AuthUser): Promise<MfaStatusDto> {
    return this.mfa.status(user.userId);
  }

  @Post('setup')
  @HttpCode(200)
  @Throttle(authLimit())
  @ApiZodBody(mfaPasswordSchema)
  setup(@CurrentUser() user: AuthUser, @Body(zod(mfaPasswordSchema)) body: MfaPasswordInput): Promise<MfaSetupDto> {
    return this.mfa.setup(user.userId, body.password);
  }

  @Post('enable')
  @HttpCode(200)
  @Throttle(authLimit())
  @ApiZodBody(mfaEnableSchema)
  enable(@CurrentUser() user: AuthUser, @Body(zod(mfaEnableSchema)) body: MfaEnableInput): Promise<MfaRecoveryCodesDto> {
    return this.mfa.enable(user, body.code);
  }

  @Post('disable')
  @HttpCode(200)
  @Throttle(authLimit())
  @ApiZodBody(mfaConfirmSchema)
  async disable(@CurrentUser() user: AuthUser, @Body(zod(mfaConfirmSchema)) body: MfaConfirmInput): Promise<{ ok: true }> {
    await this.mfa.disable(user, body);
    return { ok: true };
  }

  @Post('recovery-codes')
  @HttpCode(200)
  @Throttle(authLimit())
  @ApiZodBody(mfaConfirmSchema)
  regenerate(@CurrentUser() user: AuthUser, @Body(zod(mfaConfirmSchema)) body: MfaConfirmInput): Promise<MfaRecoveryCodesDto> {
    return this.mfa.regenerate(user, body);
  }
}
