import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { NotificationListDto, notificationQuerySchema } from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodQuery, zod } from '../../common/zod';
import { WorkspaceGuard } from '../permissions/workspace.guard';
import { NotificationsService } from './notifications.service';

/** 내 알림 (Workspace 멤버면 누구나, 자기 알림만) */
@ApiTags('notifications')
@Controller('workspaces/:workspaceId/notifications')
@UseGuards(WorkspaceGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiZodQuery(notificationQuerySchema)
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(notificationQuerySchema)) q: z.output<typeof notificationQuerySchema>): Promise<NotificationListDto> {
    return this.notifications.list(m.workspaceId, m.userId, q);
  }

  @Post('read-all')
  @HttpCode(200)
  async readAll(@CurrentMember() m: WorkspaceMemberContext): Promise<{ updated: number }> {
    return { updated: await this.notifications.markAllRead(m.workspaceId, m.userId) };
  }

  @Post(':notificationId/read')
  @HttpCode(204)
  async read(@CurrentMember() m: WorkspaceMemberContext, @Param('notificationId', ParseUUIDPipe) id: string): Promise<void> {
    await this.notifications.markRead(m.workspaceId, m.userId, id);
  }
}
