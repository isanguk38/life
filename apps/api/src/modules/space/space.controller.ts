import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createSpaceSchema, SpaceDto, updateSpaceSchema } from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { SpaceService } from './space.service';

@ApiTags('space')
@Controller('workspaces/:workspaceId/spaces')
@UseGuards(WorkspaceGuard)
@RequireModule('space')
export class SpaceController {
  constructor(private readonly spaces: SpaceService) {}

  @Get()
  list(@CurrentMember() m: WorkspaceMemberContext): Promise<SpaceDto[]> {
    return this.spaces.list(m.workspaceId);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createSpaceSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createSpaceSchema)) body: z.output<typeof createSpaceSchema>): Promise<SpaceDto> {
    return this.spaces.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateSpaceSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateSpaceSchema)) body: z.output<typeof updateSpaceSchema>,
  ): Promise<SpaceDto> {
    return this.spaces.update(m, id, body);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.spaces.delete(m, id);
  }
}
