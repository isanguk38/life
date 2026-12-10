import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  canInviteWithRole,
  createInvitationSchema,
  CreatedInvitationDto,
  InvitationDto,
  InvitationPreviewDto,
} from '@life-os/contracts';
import type { User, WorkspaceInvitation } from '@life-os/database';
import { z } from 'zod';
import { AppError } from '../../common/app-error';
import { randomToken, sha256 } from '../../common/crypto';
import { WorkspaceMemberContext } from '../../common/request-context';
import { isUniqueViolation, PrismaService } from '../../infrastructure/prisma.service';
import { AuditService } from '../audit/audit.service';

type CreateInvitation = z.output<typeof createInvitationSchema>;

function toDto(inv: WorkspaceInvitation & { createdBy: Pick<User, 'displayName'> | null }): InvitationDto {
  return {
    id: inv.id,
    role: inv.role,
    maxUses: inv.maxUses,
    usedCount: inv.usedCount,
    expiresAt: inv.expiresAt.toISOString(),
    createdAt: inv.createdAt.toISOString(),
    createdByName: inv.createdBy?.displayName ?? null,
  };
}

const expired = () => new AppError('INVITATION_EXPIRED', 410, '만료되었거나 취소된 초대입니다');

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(actor: WorkspaceMemberContext, input: CreateInvitation): Promise<CreatedInvitationDto> {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { type: true } });
    if (workspace.type === 'PERSONAL') {
      throw new AppError('PERSONAL_WORKSPACE_RESTRICTED', 409, '개인 공간에는 다른 사람을 초대할 수 없습니다. 가족·동거인 공간을 만들어 초대하세요');
    }
    if (!canInviteWithRole(actor.role, input.role)) {
      throw new AppError('INVITATION_ROLE_TOO_HIGH', 403, '자신보다 낮은 역할로만 초대할 수 있습니다');
    }
    const token = randomToken(32);
    return this.prisma.$transaction(async (tx) => {
      const inv = await tx.workspaceInvitation.create({
        data: {
          workspaceId: actor.workspaceId,
          tokenHash: sha256(token),
          role: input.role,
          maxUses: input.maxUses,
          expiresAt: new Date(Date.now() + input.expiresInHours * 3600_000),
          createdById: actor.userId,
        },
        include: { createdBy: { select: { displayName: true } } },
      });
      await this.audit.record(tx, {
        action: AuditActions.INVITATION_CREATED,
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        entityType: 'invitation',
        entityId: inv.id,
        metadata: { role: input.role, maxUses: input.maxUses },
      });
      return { ...toDto(inv), token };
    });
  }

  async listActive(workspaceId: string): Promise<InvitationDto[]> {
    const rows = await this.prisma.workspaceInvitation.findMany({
      where: {
        workspaceId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        usedCount: { lt: this.prisma.workspaceInvitation.fields.maxUses },
      },
      include: { createdBy: { select: { displayName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toDto);
  }

  async revoke(actor: WorkspaceMemberContext, invitationId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.workspaceInvitation.updateMany({
        where: { id: invitationId, workspaceId: actor.workspaceId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (count === 0) throw new AppError('NOT_FOUND', 404, '초대를 찾을 수 없습니다');
      await this.audit.record(tx, {
        action: AuditActions.INVITATION_REVOKED,
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        entityType: 'invitation',
        entityId: invitationId,
      });
    });
  }

  private async findUsable(token: string) {
    const inv = await this.prisma.workspaceInvitation.findUnique({
      where: { tokenHash: sha256(token) },
      include: { workspace: { select: { name: true, type: true } } },
    });
    if (!inv) throw new AppError('NOT_FOUND', 404, '초대를 찾을 수 없습니다');
    if (inv.revokedAt || inv.expiresAt <= new Date()) throw expired();
    if (inv.usedCount >= inv.maxUses) throw new AppError('INVITATION_EXHAUSTED', 409, '이미 사용된 초대입니다');
    return inv;
  }

  async preview(token: string, userId: string): Promise<InvitationPreviewDto> {
    const inv = await this.findUsable(token);
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: inv.workspaceId, userId } },
    });
    return {
      workspaceName: inv.workspace.name,
      workspaceType: inv.workspace.type,
      role: inv.role,
      expiresAt: inv.expiresAt.toISOString(),
      alreadyMember: !!member,
    };
  }

  /**
   * 초대 수락. used_count < max_uses 조건부 증가로 동시 수락 시에도 정원을 넘지 않으며,
   * 멤버십 unique 제약으로 중복 가입을 막는다 (실패 시 트랜잭션 전체 롤백).
   */
  async accept(token: string, userId: string): Promise<{ workspaceId: string }> {
    const inv = await this.findUsable(token);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.workspaceInvitation.updateMany({
          where: {
            id: inv.id,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            usedCount: { lt: tx.workspaceInvitation.fields.maxUses },
          },
          data: { usedCount: { increment: 1 } },
        });
        if (count === 0) throw new AppError('INVITATION_EXHAUSTED', 409, '이미 사용된 초대입니다');
        await tx.workspaceMember.create({ data: { workspaceId: inv.workspaceId, userId, role: inv.role } });
        await tx.user.update({ where: { id: userId }, data: { lastWorkspaceId: inv.workspaceId } });
        await this.audit.record(tx, {
          action: AuditActions.MEMBER_JOINED,
          workspaceId: inv.workspaceId,
          actorId: userId,
          entityType: 'member',
          entityId: userId,
          metadata: { role: inv.role, invitationId: inv.id },
        });
        return { workspaceId: inv.workspaceId };
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('ALREADY_MEMBER', 409, '이미 이 공간의 멤버입니다');
      throw error;
    }
  }
}
