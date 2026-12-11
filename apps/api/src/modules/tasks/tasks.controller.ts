import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CompleteTaskResultDto, createTaskSchema, TaskDto, taskQuerySchema, updateTaskSchema } from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { TasksService } from './tasks.service';

@ApiTags('tasks')
@Controller('workspaces/:workspaceId/tasks')
@UseGuards(WorkspaceGuard)
@RequireModule('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @ApiZodQuery(taskQuerySchema)
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(taskQuerySchema)) q: z.output<typeof taskQuerySchema>): Promise<TaskDto[]> {
    return this.tasks.list(m, q);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createTaskSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createTaskSchema)) body: z.output<typeof createTaskSchema>): Promise<TaskDto> {
    return this.tasks.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateTaskSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateTaskSchema)) body: z.output<typeof updateTaskSchema>,
  ): Promise<TaskDto> {
    return this.tasks.update(m, id, body);
  }

  @Post(':id/complete')
  @RequireRole('MEMBER')
  @HttpCode(200)
  complete(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<CompleteTaskResultDto> {
    return this.tasks.complete(m, id);
  }

  @Post(':id/reopen')
  @RequireRole('MEMBER')
  @HttpCode(200)
  reopen(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<TaskDto> {
    return this.tasks.reopen(m, id);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.tasks.delete(m, id);
  }
}
