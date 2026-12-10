/// <reference types="multer" />
import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FILE_MAX_BYTES, filePurposeSchema, StoredFileDto } from '@life-os/contracts';
import { z } from 'zod';
import { CurrentMember, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { FilesService } from './files.service';

const uploadQuerySchema = z.object({ purpose: filePurposeSchema.default('item_image') });

/** 파일은 플랫폼 기능이라 특정 모듈 활성화와 무관하다. 다운로드도 매 요청 멤버십을 검증한다 (공개 URL 없음) */
@ApiTags('files')
@Controller('workspaces/:workspaceId/files')
@UseGuards(WorkspaceGuard)
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post()
  @RequireRole('MEMBER')
  @ApiConsumes('multipart/form-data')
  // 메모리 버퍼 + 크기 제한: 초과 시 multer가 413을 던진다
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: FILE_MAX_BYTES, files: 1 } }))
  upload(
    @CurrentMember() m: WorkspaceMemberContext,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Query(zod(uploadQuerySchema)) q: z.output<typeof uploadQuerySchema>,
  ): Promise<StoredFileDto> {
    return this.files.upload(m, file, q.purpose);
  }

  @Get(':id/content')
  @Header('Cache-Control', 'private, max-age=300')
  async content(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    const { file, stream } = await this.files.open(m.workspaceId, id);
    return new StreamableFile(stream, {
      type: file.mimeType,
      length: file.size,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    });
  }

  @Delete(':id')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.files.delete(m, id);
  }
}
