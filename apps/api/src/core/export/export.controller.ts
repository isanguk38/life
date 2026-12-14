import { Controller, Get, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentMember, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { WorkspaceGuard } from '../permissions/workspace.guard';
import { ExportService } from './export.service';

@ApiTags('export')
@Controller('workspaces/:workspaceId/export')
@UseGuards(WorkspaceGuard)
export class ExportController {
  constructor(private readonly exports: ExportService) {}

  /** 공간 데이터 JSON 내려받기 (Phase 7). ADMIN 이상, 1분에 5번까지 */
  @Get()
  @RequireRole('ADMIN')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async download(@CurrentMember() member: WorkspaceMemberContext, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { fileName, body } = await this.exports.export(member);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(body);
  }
}
