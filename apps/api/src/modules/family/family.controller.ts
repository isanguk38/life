import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FamilyOverviewDto } from '@life-os/contracts';
import { CurrentMember, RequireModule, WorkspaceMemberContext } from '../../common/request-context';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { FamilyService } from './family.service';

@ApiTags('family')
@Controller('workspaces/:workspaceId/family')
@UseGuards(WorkspaceGuard)
@RequireModule('family')
export class FamilyController {
  constructor(private readonly family: FamilyService) {}

  @Get()
  overview(@CurrentMember() member: WorkspaceMemberContext): Promise<FamilyOverviewDto> {
    return this.family.overview(member);
  }
}
