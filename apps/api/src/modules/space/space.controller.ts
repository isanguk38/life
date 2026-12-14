import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createSpaceSchema, saveLayoutSchema, SpaceDto, SpaceLayoutDto, updateSpaceSchema } from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { SpaceLayoutService } from './space-layout.service';
import { SpaceService } from './space.service';

@ApiTags('space')
@Controller('workspaces/:workspaceId/spaces')
@UseGuards(WorkspaceGuard)
@RequireModule('space')
export class SpaceController {
  constructor(
    private readonly spaces: SpaceService,
    private readonly layouts: SpaceLayoutService,
  ) {}

  /** 2D 배치도 (Phase 6). 저장한 적 없으면 기본 크기·빈 도형 + version 0 */
  @Get(':id/layout')
  layout(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<SpaceLayoutDto> {
    return this.layouts.get(m, id);
  }

  @Put(':id/layout')
  @RequireRole('MEMBER')
  @ApiZodBody(saveLayoutSchema)
  saveLayout(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(saveLayoutSchema)) body: z.output<typeof saveLayoutSchema>,
  ): Promise<SpaceLayoutDto> {
    return this.layouts.save(m, id, body);
  }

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
