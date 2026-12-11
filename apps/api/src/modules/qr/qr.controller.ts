import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type CreateQrInput, createQrSchema, qrCodeParamSchema, qrListQuerySchema, type QrCodeDto, type QrResolveDto } from '@life-os/contracts';
import { z } from 'zod';
import { AuthUser, CurrentMember, CurrentUser, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { QrService } from './qr.service';

@ApiTags('qr')
@Controller('workspaces/:workspaceId/qr')
@UseGuards(WorkspaceGuard)
@RequireModule('qr')
export class QrController {
  constructor(private readonly qr: QrService) {}

  @Get()
  @ApiZodQuery(qrListQuerySchema)
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(qrListQuerySchema)) q: z.output<typeof qrListQuerySchema>): Promise<QrCodeDto[]> {
    return this.qr.list(m, q);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createQrSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createQrSchema)) body: CreateQrInput): Promise<QrCodeDto> {
    return this.qr.create(m, body);
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  async revoke(@CurrentMember() m: WorkspaceMemberContext, @Param('id', new ParseUUIDPipe()) id: string): Promise<{ ok: true }> {
    await this.qr.revoke(m, id);
    return { ok: true };
  }
}

/** QR 스캔: 공간을 모르는 상태에서 코드로 연다 (로그인 필요, 멤버십은 서비스에서 확인) */
@ApiTags('qr')
@Controller('qr/:code')
export class QrOpenController {
  constructor(private readonly qr: QrService) {}

  @Post('open')
  @HttpCode(200)
  open(@CurrentUser() user: AuthUser, @Param('code', zod(qrCodeParamSchema)) code: string): Promise<QrResolveDto> {
    return this.qr.open(user.userId, code);
  }
}
