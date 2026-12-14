import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createCustomModuleSchema,
  CustomModuleDto,
  customRecordInputSchema,
  customRecordQuerySchema,
  CustomRecordDto,
  installTemplateSchema,
  ModuleTemplateDto,
  publishTemplateSchema,
  templateQuerySchema,
  updateCustomModuleSchema,
} from '@life-os/contracts';
import { z } from 'zod';
import { AuthUser, CurrentMember, CurrentUser, RequireModule, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../../core/permissions/workspace.guard';
import { CustomService } from './custom.service';

@ApiTags('custom')
@Controller('workspaces/:workspaceId/custom')
@UseGuards(WorkspaceGuard)
@RequireModule('custom')
export class CustomController {
  constructor(private readonly custom: CustomService) {}

  @Get('modules')
  list(@CurrentMember() m: WorkspaceMemberContext): Promise<CustomModuleDto[]> {
    return this.custom.listModules(m.workspaceId);
  }

  @Get('modules/:id')
  get(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<CustomModuleDto> {
    return this.custom.getModule(m.workspaceId, id);
  }

  @Post('modules')
  @RequireRole('MEMBER')
  @ApiZodBody(createCustomModuleSchema)
  create(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(createCustomModuleSchema)) body: z.output<typeof createCustomModuleSchema>): Promise<CustomModuleDto> {
    return this.custom.createModule(m, body);
  }

  @Patch('modules/:id')
  @RequireRole('MEMBER')
  @ApiZodBody(updateCustomModuleSchema)
  update(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(updateCustomModuleSchema)) body: z.output<typeof updateCustomModuleSchema>,
  ): Promise<CustomModuleDto> {
    return this.custom.updateModule(m, id, body);
  }

  /** 모듈 삭제는 기록까지 지우므로 관리자만 */
  @Delete('modules/:id')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async remove(@CurrentMember() m: WorkspaceMemberContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.custom.deleteModule(m, id);
  }

  @Get('modules/:id/records')
  records(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(zod(customRecordQuerySchema)) q: z.output<typeof customRecordQuerySchema>,
  ): Promise<CustomRecordDto[]> {
    return this.custom.listRecords(m.workspaceId, id, q);
  }

  @Post('modules/:id/records')
  @RequireRole('MEMBER')
  @ApiZodBody(customRecordInputSchema)
  createRecord(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zod(customRecordInputSchema)) body: z.output<typeof customRecordInputSchema>,
  ): Promise<CustomRecordDto> {
    return this.custom.createRecord(m, id, body.data);
  }

  @Patch('modules/:id/records/:recordId')
  @RequireRole('MEMBER')
  @ApiZodBody(customRecordInputSchema)
  updateRecord(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body(zod(customRecordInputSchema)) body: z.output<typeof customRecordInputSchema>,
  ): Promise<CustomRecordDto> {
    return this.custom.updateRecord(m, id, recordId, body.data);
  }

  @Delete('modules/:id/records/:recordId')
  @RequireRole('MEMBER')
  @HttpCode(204)
  async removeRecord(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('recordId', ParseUUIDPipe) recordId: string,
  ): Promise<void> {
    await this.custom.deleteRecord(m, id, recordId);
  }

  /** 템플릿으로 공개 (구조만). 공간 밖으로 내보내는 일이라 관리자만 */
  @Post('templates')
  @RequireRole('ADMIN')
  @ApiZodBody(publishTemplateSchema)
  publish(@CurrentMember() m: WorkspaceMemberContext, @Body(zod(publishTemplateSchema)) body: z.output<typeof publishTemplateSchema>): Promise<ModuleTemplateDto> {
    return this.custom.publish(m, body);
  }

  @Post('templates/:templateId/install')
  @RequireRole('ADMIN')
  @ApiZodBody(installTemplateSchema)
  install(
    @CurrentMember() m: WorkspaceMemberContext,
    @Param('templateId', ParseUUIDPipe) templateId: string,
    @Body(zod(installTemplateSchema)) body: z.output<typeof installTemplateSchema>,
  ): Promise<CustomModuleDto> {
    return this.custom.install(m, templateId, body);
  }
}

/** 템플릿 갤러리 (공간과 무관, 로그인 필요) */
@ApiTags('custom')
@Controller('templates')
export class TemplatesController {
  constructor(private readonly custom: CustomService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query(zod(templateQuerySchema)) q: z.output<typeof templateQuerySchema>): Promise<ModuleTemplateDto[]> {
    return this.custom.listTemplates(user, q);
  }

  @Delete(':id')
  @HttpCode(204)
  async unpublish(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.custom.unpublish(user, id);
  }
}
