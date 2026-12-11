import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type PushConfigDto, type PushSubscriptionDto, type PushSubscriptionInput, pushSubscriptionSchema, pushUnsubscribeSchema } from '@life-os/contracts';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { PushService } from './push.service';

/** 휴대폰 알림(Web Push) 구독 — 사용자 단위 (공간과 무관) */
@ApiTags('push')
@Controller('me/push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get()
  async get(@CurrentUser() user: AuthUser): Promise<PushConfigDto & { subscriptions: PushSubscriptionDto[] }> {
    return { ...this.push.config(), subscriptions: await this.push.list(user.userId) };
  }

  @Post('subscriptions')
  @HttpCode(200)
  @ApiZodBody(pushSubscriptionSchema)
  subscribe(@CurrentUser() user: AuthUser, @Body(zod(pushSubscriptionSchema)) body: PushSubscriptionInput): Promise<PushSubscriptionDto[]> {
    return this.push.subscribe(user.userId, body);
  }

  /** 이 브라우저의 구독 해제 (endpoint로) */
  @Post('subscriptions/remove')
  @HttpCode(200)
  @ApiZodBody(pushUnsubscribeSchema)
  unsubscribe(@CurrentUser() user: AuthUser, @Body(zod(pushUnsubscribeSchema)) body: z.output<typeof pushUnsubscribeSchema>): Promise<PushSubscriptionDto[]> {
    return this.push.unsubscribe(user.userId, { endpoint: body.endpoint });
  }

  /** 다른 기기 구독 해제 (목록에서) */
  @Delete('subscriptions/:id')
  remove(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<PushSubscriptionDto[]> {
    return this.push.unsubscribe(user.userId, { id });
  }

  @Post('test')
  @HttpCode(200)
  test(@CurrentUser() user: AuthUser): Promise<{ sent: number; failed: number }> {
    return this.push.sendTest(user.userId);
  }
}
