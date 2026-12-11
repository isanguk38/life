import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  completeMaintenanceSchema,
  createMaintenanceRuleSchema,
  MaintenanceHistoryDto,
  MaintenanceRuleDto,
  updateMaintenanceRuleSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { MaintenanceService } from './maintenance.service';

const listQuery = z.object({ archived: z.enum(['true', 'false']).default('false') });

@ApiTags('maintenance')
@Controller('workspaces/:workspaceId/maintenance')
@UseGuards(WorkspaceGuard)
@RequireModule('maintenance')
export class MaintenanceController {
  constructor(private readonly maintenance: MaintenanceService) {}

  @Get()
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(listQuery)) q: z.output<typeof listQuery>): Promise<MaintenanceRuleDto[]> {
    return this.maintenance.list(m.workspaceId, q.archived === 'true');
  }

  @Get(':id/history')
  history(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<MaintenanceHistoryDto[]> {
    return this.maintenance.history(m.workspaceId, id);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createMaintenanceRuleSchema)
  create(
    @CurrentMember() m: WorkspaceMemberContext,
    @Body(zod(createMaintenanceRuleSchema)) body: z.output<typeof createMaintenanceRuleSchema>,
  ): Promise<MaintenanceRuleDto> {
    return this.maintenance.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateMaintenanceRuleSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateMaintenanceRuleSchema)) body: z.output<typeof updateMaintenanceRuleSchema>,
  ): Promise<MaintenanceRuleDto> {
    return this.maintenance.update(m, id, body);
  }

  @Post(':id/complete')
  @RequireRole('MEMBER')
  @HttpCode(200)
  @ApiZodBody(completeMaintenanceSchema)
  complete(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(completeMaintenanceSchema)) body: z.output<typeof completeMaintenanceSchema>,
  ): Promise<MaintenanceRuleDto> {
    return this.maintenance.complete(m, id, body);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.maintenance.delete(m, id);
  }
}
