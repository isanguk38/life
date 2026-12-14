import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createVehicleLogSchema,
  createVehicleSchema,
  updateVehicleSchema,
  VehicleDetailDto,
  VehicleDto,
  VehicleLogDto,
  vehicleMaintenanceSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { VehicleService } from './vehicle.service';

const listQuery = z.object({ archived: z.enum(['true', 'false']).default('false') });

@ApiTags('vehicle')
@Controller('workspaces/:workspaceId/vehicles')
@UseGuards(WorkspaceGuard)
@RequireModule('vehicle')
export class VehicleController {
  constructor(private readonly vehicles: VehicleService) {}

  @Get()
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(listQuery)) q: z.output<typeof listQuery>): Promise<VehicleDto[]> {
    return this.vehicles.list(m.workspaceId, q.archived === 'true');
  }

  @Get(':id')
  detail(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<VehicleDetailDto> {
    return this.vehicles.detail(m.workspaceId, id);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createVehicleSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createVehicleSchema)) body: z.output<typeof createVehicleSchema>): Promise<VehicleDto> {
    return this.vehicles.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateVehicleSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateVehicleSchema)) body: z.output<typeof updateVehicleSchema>,
  ): Promise<VehicleDto> {
    return this.vehicles.update(m, id, body);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.vehicles.delete(m, id);
  }

  @Post(':id/logs')
  @RequireRole('MEMBER')
  @ApiZodBody(createVehicleLogSchema)
  addLog(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(createVehicleLogSchema)) body: z.output<typeof createVehicleLogSchema>,
  ): Promise<VehicleLogDto> {
    return this.vehicles.addLog(m, id, body);
  }

  @Delete(':id/logs/:logId')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async removeLog(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('logId', ParseUUIDPipe) logId: string,
  ): Promise<void> {
    await this.vehicles.deleteLog(m, id, logId);
  }

  @Post(':id/maintenance')
  @RequireRole('MEMBER')
  @ApiZodBody(vehicleMaintenanceSchema)
  addMaintenance(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(vehicleMaintenanceSchema)) body: z.output<typeof vehicleMaintenanceSchema>,
  ): Promise<{ id: string; title: string }> {
    return this.vehicles.addMaintenance(m, id, body);
  }
}
