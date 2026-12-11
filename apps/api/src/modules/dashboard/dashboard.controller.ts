import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  actionPrefixesOfScope,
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
import { ModuleRegistryService } from '../../core/module-registry/module-registry.service';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { DashboardService } from './dashboard.service';

@ApiTags('dashboard')
@Controller('workspaces/:workspaceId')
@UseGuards(WorkspaceGuard)
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly audit: AuditService,
    private readonly modules: ModuleRegistryService,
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
  async activity(@CurrentMember() member: WorkspaceMemberContext, @Query(zod(activityQuerySchema)) query: ActivityQuery): Promise<ActivityPageDto> {
    // 볼 수 없는 모듈(공개 범위)의 활동은 빼고 보여 준다
    const hidden = (await this.modules.list(member.workspaceId, undefined, member.role)).filter((m) => !m.visible).flatMap((m) => actionPrefixesOfScope(m.key));
    return this.audit.listForWorkspace(member.workspaceId, query.limit, query.cursor, hidden);
  }
}
