import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createSubscriptionSchema,
  SubscriptionDto,
  SubscriptionPaymentDto,
  SubscriptionSuggestionDto,
  SubscriptionSummaryDto,
  updateSubscriptionSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { SubscriptionService } from './subscription.service';

@ApiTags('subscription')
@Controller('workspaces/:workspaceId/subscriptions')
@UseGuards(WorkspaceGuard)
@RequireModule('subscription')
export class SubscriptionController {
  constructor(private readonly subscriptions: SubscriptionService) {}

  @Get()
  list(@CurrentMember() m: WorkspaceMemberContext): Promise<SubscriptionDto[]> {
    return this.subscriptions.list(m.workspaceId);
  }

  @Get('summary')
  summary(@CurrentMember() m: WorkspaceMemberContext): Promise<SubscriptionSummaryDto> {
    return this.subscriptions.summary(m.workspaceId);
  }

  /** 재정 거래에서 찾은 정기결제 후보 */
  @Get('suggestions')
  suggestions(@CurrentMember() m: WorkspaceMemberContext): Promise<SubscriptionSuggestionDto[]> {
    return this.subscriptions.suggestions(m.workspaceId);
  }

  @Get(':id/payments')
  payments(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<SubscriptionPaymentDto[]> {
    return this.subscriptions.payments(m.workspaceId, id);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createSubscriptionSchema)
  create(
    @CurrentMember() m: WorkspaceMemberContext,
    @Body(zod(createSubscriptionSchema)) body: z.output<typeof createSubscriptionSchema>,
  ): Promise<SubscriptionDto> {
    return this.subscriptions.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateSubscriptionSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateSubscriptionSchema)) body: z.output<typeof updateSubscriptionSchema>,
  ): Promise<SubscriptionDto> {
    return this.subscriptions.update(m, id, body);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.subscriptions.delete(m, id);
  }
}
