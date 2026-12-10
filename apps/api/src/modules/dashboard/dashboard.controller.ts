import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  ActivityPageDto,
  ActivityQuery,
  activityQuerySchema,
  DashboardDto,
  SaveDashboardInput,
  saveDashboardSchema,
} from '@life-os/contracts';
import { CurrentMember, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { AuditService } from '../../core/audit/audit.service';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { DashboardService } from './dashboard.service';

@ApiTags('dashboard')
@Controller('workspaces/:workspaceId')
@UseGuards(WorkspaceGuard)
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly audit: AuditService,
  ) {}

  @Get('dashboard')
  get(@CurrentMember() member: WorkspaceMemberContext): Promise<DashboardDto> {
    return this.dashboard.get(member);
  }

  /** 대시보드는 개인 화면이므로 VIEWER도 자신의 배치를 저장할 수 있다 */
  @Put('dashboard')
  @ApiZodBody(saveDashboardSchema)
  save(@CurrentMember() member: WorkspaceMemberContext, @Body(zod(saveDashboardSchema)) body: SaveDashboardInput): Promise<DashboardDto> {
    return this.dashboard.save(member, body);
  }

  @Get('activity')
  @ApiZodQuery(activityQuerySchema)
  activity(@CurrentMember() member: WorkspaceMemberContext, @Query(zod(activityQuerySchema)) query: ActivityQuery): Promise<ActivityPageDto> {
    return this.audit.listForWorkspace(member.workspaceId, query.limit, query.cursor);
  }
}
