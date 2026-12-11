import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createLinkSchema, EntityLinkDto, linkQuerySchema, OutboxStatsDto, searchQuerySchema, SearchResultDto } from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { WorkspaceGuard } from '../permissions/workspace.guard';
import { GraphService } from './graph.service';

@ApiTags('graph')
@Controller('workspaces/:workspaceId')
@UseGuards(WorkspaceGuard)
export class GraphController {
  constructor(private readonly graph: GraphService) {}

  /** 엔티티 하나의 연결 목록 */
  @Get('links')
  @ApiZodQuery(linkQuerySchema)
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(linkQuerySchema)) q: z.output<typeof linkQuerySchema>): Promise<EntityLinkDto[]> {
    return this.graph.list(m.workspaceId, q, m.role);
  }

  @Post('links')
  @RequireRole('MEMBER')
  @ApiZodBody(createLinkSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createLinkSchema)) body: z.output<typeof createLinkSchema>): Promise<EntityLinkDto[]> {
    return this.graph.create(m, body);
  }

  @Delete('links/:linkId')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('linkId', ParseUUIDPipe) linkId: string): Promise<void> {
    await this.graph.remove(m, linkId);
  }

  /** 통합 검색 (켜진 모듈 전체) */
  @Get('search')
  @ApiZodQuery(searchQuerySchema)
  search(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(searchQuerySchema)) q: z.output<typeof searchQuerySchema>): Promise<SearchResultDto> {
    return this.graph.search(m.workspaceId, q.q, q.limit, m.role);
  }

  /** 도메인 이벤트 처리 상태 (관리자) */
  @Get('events/stats')
  @RequireRole('ADMIN')
  stats(@CurrentMember() m: WorkspaceMemberContext): Promise<OutboxStatsDto> {
    return this.graph.outboxStats(m.workspaceId);
  }

  @Post('events/:eventId/retry')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async retry(@CurrentMember() m: WorkspaceMemberContext, @Param('eventId', ParseUUIDPipe) eventId: string): Promise<void> {
    await this.graph.retryDead(m.workspaceId, eventId);
  }
}
