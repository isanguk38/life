import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { agendaQuerySchema, AgendaEntryDto, CalendarEventDto, createCalendarEventSchema, updateCalendarEventSchema } from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { CalendarService } from './calendar.service';

@ApiTags('calendar')
@Controller('workspaces/:workspaceId/calendar')
@UseGuards(WorkspaceGuard)
@RequireModule('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  /** 구간 일정: 직접 만든 일정(반복 펼침) + 할 일 마감 + 유지보수 예정 + 구독 결제 */
  @Get('agenda')
  agenda(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(agendaQuerySchema)) q: z.output<typeof agendaQuerySchema>): Promise<AgendaEntryDto[]> {
    return this.calendar.agenda(m.workspaceId, q.from, q.to, m.role);
  }

  @Get('events/:id')
  get(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<CalendarEventDto> {
    return this.calendar.get(m.workspaceId, id);
  }

  @Post('events')
  @RequireRole('MEMBER')
  @ApiZodBody(createCalendarEventSchema)
  create(
    @CurrentMember() m: WorkspaceMemberContext,
    @Body(zod(createCalendarEventSchema)) body: z.output<typeof createCalendarEventSchema>,
  ): Promise<CalendarEventDto> {
    return this.calendar.create(m, body);
  }

  @Patch('events/:id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateCalendarEventSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateCalendarEventSchema)) body: z.output<typeof updateCalendarEventSchema>,
  ): Promise<CalendarEventDto> {
    return this.calendar.update(m, id, body);
  }

  @Delete('events/:id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.calendar.delete(m, id);
  }
}
