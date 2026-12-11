import { Body, Controller, Get, Param, Patch, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MODULE_REGISTRY, ModuleManifest, SetModuleInput, SetModuleResultDto, setModuleSchema, SetModuleVisibilityInput, setModuleVisibilitySchema, WorkspaceModuleDto } from '@life-os/contracts';
import { CurrentMember, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../permissions/workspace.guard';
import { ModuleRegistryService } from './module-registry.service';

@ApiTags('modules')
@Controller()
export class ModuleRegistryController {
  constructor(private readonly registry: ModuleRegistryService) {}

  @Get('modules')
  catalog(): readonly ModuleManifest[] {
    return MODULE_REGISTRY;
  }

  @Get('workspaces/:workspaceId/modules')
  @UseGuards(WorkspaceGuard)
  list(@CurrentMember() member: WorkspaceMemberContext): Promise<WorkspaceModuleDto[]> {
    return this.registry.list(member.workspaceId, undefined, member.role);
  }

  @Put('workspaces/:workspaceId/modules/:key')
  @UseGuards(WorkspaceGuard)
  @RequireRole('ADMIN')
  @ApiZodBody(setModuleSchema)
  set(
    @CurrentMember() member: WorkspaceMemberContext,
    @Param('key') key: string,
    @Body(zod(setModuleSchema)) body: SetModuleInput,
  ): Promise<SetModuleResultDto> {
    return this.registry.set(member, key, body);
  }

  /** 모듈 공개 범위 (Phase 5): 이 역할 이상만 모듈 데이터를 본다 */
  @Patch('workspaces/:workspaceId/modules/:key/visibility')
  @UseGuards(WorkspaceGuard)
  @RequireRole('ADMIN')
  @ApiZodBody(setModuleVisibilitySchema)
  setVisibility(
    @CurrentMember() member: WorkspaceMemberContext,
    @Param('key') key: string,
    @Body(zod(setModuleVisibilitySchema)) body: SetModuleVisibilityInput,
  ): Promise<WorkspaceModuleDto[]> {
    return this.registry.setVisibility(member, key, body);
  }
}
