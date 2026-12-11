import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createInvitationSchema,
  CreatedInvitationDto,
  CreateWorkspaceInput,
  createWorkspaceSchema,
  InvitationDto,
  InvitationPreviewDto,
  MemberDto,
  TransferOwnershipInput,
  transferOwnershipSchema,
  UpdateMemberInput,
  updateMemberSchema,
  UpdateWorkspaceInput,
  updateWorkspaceSchema,
  WorkspaceDto,
} from '@life-os/contracts';
import { z } from 'zod';
import { AuthUser, CurrentMember, CurrentUser, RequireRole, WorkspaceMemberContext } from '../../common/request-context';
import { ApiZodBody, zod } from '../../common/zod';
import { WorkspaceGuard } from '../permissions/workspace.guard';
import { InvitationsService } from './invitations.service';
import { WorkspacesService } from './workspaces.service';

@ApiTags('workspaces')
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<WorkspaceDto[]> {
    return this.workspaces.listForUser(user.userId);
  }

  @Post()
  @ApiZodBody(createWorkspaceSchema)
  create(@CurrentUser() user: AuthUser, @Body(zod(createWorkspaceSchema)) body: CreateWorkspaceInput): Promise<WorkspaceDto> {
    return this.workspaces.create(user.userId, body);
  }

  @Get(':workspaceId')
  @UseGuards(WorkspaceGuard)
  get(@CurrentMember() member: WorkspaceMemberContext): Promise<WorkspaceDto> {
    return this.workspaces.get(member);
  }

  @Patch(':workspaceId')
  @UseGuards(WorkspaceGuard)
  @RequireRole('ADMIN')
  @ApiZodBody(updateWorkspaceSchema)
  update(@CurrentMember() member: WorkspaceMemberContext, @Body(zod(updateWorkspaceSchema)) body: UpdateWorkspaceInput): Promise<WorkspaceDto> {
    return this.workspaces.update(member, body);
  }

  @Delete(':workspaceId')
  @UseGuards(WorkspaceGuard)
  @RequireRole('OWNER')
  async delete(@CurrentMember() member: WorkspaceMemberContext): Promise<{ ok: true }> {
    await this.workspaces.delete(member);
    return { ok: true };
  }

  @Get(':workspaceId/members')
  @UseGuards(WorkspaceGuard)
  members(@CurrentMember() member: WorkspaceMemberContext): Promise<MemberDto[]> {
    return this.workspaces.listMembers(member.workspaceId);
  }

  @Patch(':workspaceId/members/:userId')
  @UseGuards(WorkspaceGuard)
  @RequireRole('ADMIN')
  @ApiZodBody(updateMemberSchema)
  updateMember(
    @CurrentMember() member: WorkspaceMemberContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body(zod(updateMemberSchema)) body: UpdateMemberInput,
  ): Promise<MemberDto[]> {
    return this.workspaces.updateMember(member, userId, body);
  }

  /** 소유권 이전 (Phase 5): 현재 OWNER가 비밀번호 확인 후 다른 멤버에게. 나는 ADMIN이 된다 */
  @Post(':workspaceId/ownership')
  @HttpCode(200)
  @UseGuards(WorkspaceGuard)
  @RequireRole('OWNER')
  @ApiZodBody(transferOwnershipSchema)
  transferOwnership(
    @CurrentMember() member: WorkspaceMemberContext,
    @Body(zod(transferOwnershipSchema)) body: TransferOwnershipInput,
  ): Promise<MemberDto[]> {
    return this.workspaces.transferOwnership(member, body);
  }

  /** 멤버 제거(ADMIN 이상) 또는 본인 탈퇴(모든 역할) — 세부 규칙은 서비스에서 검증 */
  @Delete(':workspaceId/members/:userId')
  @UseGuards(WorkspaceGuard)
  async removeMember(
    @CurrentMember() member: WorkspaceMemberContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ): Promise<{ ok: true }> {
    await this.workspaces.removeMember(member, userId);
    return { ok: true };
  }
}

@ApiTags('workspaces')
@Controller('workspaces/:workspaceId/invitations')
@UseGuards(WorkspaceGuard)
@RequireRole('ADMIN')
export class WorkspaceInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  list(@CurrentMember() member: WorkspaceMemberContext): Promise<InvitationDto[]> {
    return this.invitations.listActive(member.workspaceId);
  }

  @Post()
  @ApiZodBody(createInvitationSchema)
  create(
    @CurrentMember() member: WorkspaceMemberContext,
    @Body(zod(createInvitationSchema)) body: z.output<typeof createInvitationSchema>,
  ): Promise<CreatedInvitationDto> {
    return this.invitations.create(member, body);
  }

  @Delete(':invitationId')
  async revoke(
    @CurrentMember() member: WorkspaceMemberContext,
    @Param('invitationId', new ParseUUIDPipe()) invitationId: string,
  ): Promise<{ ok: true }> {
    await this.invitations.revoke(member, invitationId);
    return { ok: true };
  }
}

const tokenSchema = z.string().min(20).max(100).regex(/^[A-Za-z0-9_-]+$/);

@ApiTags('invitations')
@Controller('invitations/:token')
export class InvitationAcceptController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  preview(@CurrentUser() user: AuthUser, @Param('token', zod(tokenSchema)) token: string): Promise<InvitationPreviewDto> {
    return this.invitations.preview(token, user.userId);
  }

  @Post('accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('token', zod(tokenSchema)) token: string): Promise<{ workspaceId: string }> {
    return this.invitations.accept(token, user.userId);
  }
}
