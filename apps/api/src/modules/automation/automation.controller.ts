import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  automationDryRunSchema,
  AutomationDryRunDto,
  AutomationRuleDto,
  AutomationRunDetailDto,
  AutomationRunDto,
  automationRunsQuerySchema,
  createAutomationSchema,
  updateAutomationSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { AutomationService } from './automation.service';

@ApiTags('automation')
@Controller('workspaces/:workspaceId/automations')
@UseGuards(WorkspaceGuard)
@RequireModule('automation')
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  @Get()
  list(@CurrentMember() m: WorkspaceMemberContext): Promise<AutomationRuleDto[]> {
    return this.automation.list(m.workspaceId);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createAutomationSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createAutomationSchema)) body: z.output<typeof createAutomationSchema>): Promise<AutomationRuleDto> {
    return this.automation.create(m, body);
  }

  /** 미리 실행: 조건 결과와 실행될 액션만 돌려주고 아무것도 바꾸지 않는다 */
  @Post('dry-run')
  @RequireRole('MEMBER')
  @HttpCode(200)
  @ApiZodBody(automationDryRunSchema)
  dryRun(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(automationDryRunSchema)) body: z.output<typeof automationDryRunSchema>): Promise<AutomationDryRunDto> {
    return this.automation.dryRun(m.workspaceId, body.definition, body.eventId);
  }

  @Get('runs')
  @ApiZodQuery(automationRunsQuerySchema)
  runs(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(automationRunsQuerySchema)) q: z.output<typeof automationRunsQuerySchema>): Promise<AutomationRunDto[]> {
    return this.automation.runs(m.workspaceId, q);
  }

  @Get('runs/:runId')
  run(@CurrentMember() m: WorkspaceMemberContext, @Param('runId', ParseUUIDPipe) runId: string): Promise<AutomationRunDetailDto> {
    return this.automation.run(m.workspaceId, runId);
  }

  @Post('runs/:runId/retry')
  @RequireRole('MEMBER')
  @HttpCode(200)
  retry(@CurrentMember() m: WorkspaceMemberContext, @Param('runId', ParseUUIDPipe) runId: string): Promise<AutomationRunDetailDto> {
    return this.automation.retry(m, runId);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateAutomationSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateAutomationSchema)) body: z.output<typeof updateAutomationSchema>,
  ): Promise<AutomationRuleDto> {
    return this.automation.update(m, id, body);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.automation.delete(m, id);
  }

  @Post(':id/run')
  @RequireRole('MEMBER')
  @HttpCode(200)
  runNow(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<AutomationRunDto> {
    return this.automation.runNow(m, id);
  }
}
