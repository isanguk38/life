import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createHealthRecordSchema,
  healthRecordQuerySchema,
  HealthRecordDto,
  healthSummaryQuerySchema,
  HealthSummaryDto,
  updateHealthRecordSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { HealthLogService } from './health.service';

@ApiTags('health')
@Controller('workspaces/:workspaceId/health')
@UseGuards(WorkspaceGuard)
@RequireModule('health')
export class HealthLogController {
  constructor(private readonly health: HealthLogService) {}

  @Get('records')
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(healthRecordQuerySchema)) q: z.output<typeof healthRecordQuerySchema>): Promise<HealthRecordDto[]> {
    return this.health.list(m, q);
  }

  @Get('summary')
  summary(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(healthSummaryQuerySchema)) q: z.output<typeof healthSummaryQuerySchema>): Promise<HealthSummaryDto> {
    return this.health.summary(m, q);
  }

  @Get('sharers')
  sharers(@CurrentMember() m: WorkspaceMemberContext): Promise<{ userId: string; name: string }[]> {
    return this.health.sharers(m);
  }

  @Post('records')
  @RequireRole('MEMBER')
  @ApiZodBody(createHealthRecordSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createHealthRecordSchema)) body: z.output<typeof createHealthRecordSchema>): Promise<HealthRecordDto> {
    return this.health.create(m, body);
  }

  @Patch('records/:id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateHealthRecordSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateHealthRecordSchema)) body: z.output<typeof updateHealthRecordSchema>,
  ): Promise<HealthRecordDto> {
    return this.health.update(m, id, body);
  }

  @Delete('records/:id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.health.delete(m, id);
  }
}
