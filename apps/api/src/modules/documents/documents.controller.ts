/// <reference types="multer" />
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  createDocumentSchema,
  DOCUMENT_MAX_BYTES,
  DocumentDetailDto,
  DocumentDto,
  documentQuerySchema,
  updateDocumentSchema,
} from '@life-os/contracts';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentMember, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { DocumentsService } from './documents.service';

@ApiTags('documents')
@Controller('workspaces/:workspaceId/documents')
@UseGuards(WorkspaceGuard)
@RequireModule('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  list(@CurrentMember() m: WorkspaceMemberContext, @Query(zod(documentQuerySchema)) q: z.output<typeof documentQuerySchema>): Promise<DocumentDto[]> {
    return this.documents.list(m.workspaceId, q);
  }

  @Get(':id')
  detail(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<DocumentDetailDto> {
    return this.documents.detail(m.workspaceId, id);
  }

  @Post()
  @RequireRole('MEMBER')
  @ApiZodBody(createDocumentSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createDocumentSchema)) body: z.output<typeof createDocumentSchema>): Promise<DocumentDto> {
    return this.documents.create(m, body);
  }

  @Patch(':id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateDocumentSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateDocumentSchema)) body: z.output<typeof updateDocumentSchema>,
  ): Promise<DocumentDto> {
    return this.documents.update(m, id, body);
  }

  @Post(':id/versions')
  @RequireRole('MEMBER')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1 } }))
  addVersion(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<DocumentDto> {
    return this.documents.addVersion(m, id, file);
  }

  /** 다운로드 (VIEWER도 가능). 캐시하지 않는다 */
  @Get(':id/download')
  async download(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('version', new ParseIntPipe({ optional: true })) version: number | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { fileName, mimeType, body } = await this.documents.download(m, id, version ?? null);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(body, {
      type: mimeType,
      length: body.length,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    });
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.documents.delete(m, id);
  }
}
