import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MODULE_REGISTRY, ModuleManifest, SetModuleInput, SetModuleResultDto, setModuleSchema, WorkspaceModuleDto } from '@life-os/contracts';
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
    return this.registry.list(member.workspaceId);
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
}
