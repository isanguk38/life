import { Injectable } from '@nestjs/common';
import {
  AuditActions,
  canChangeMemberRole,
  canRemoveMember,
  CreateWorkspaceInput,
  MemberDto,
  TransferOwnershipInput,
  UpdateMemberInput,
  UpdateWorkspaceInput,
  WorkspaceDto,
} from '@life-os/contracts';
import type { Workspace, WorkspaceRole } from '@life-os/database';
import { AppError } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';

function toDto(w: Workspace, myRole: WorkspaceRole, memberCount: number): WorkspaceDto {
  return {
    id: w.id,
    name: w.name,
    type: w.type,
    timezone: w.timezone,
    currency: w.currency,
    version: w.version,
    myRole,
    memberCount,
    createdAt: w.createdAt.toISOString(),
  };
}

const forbiddenMemberChange = (reason: string) =>
  reason === 'OWNER_INVARIANT'
    ? new AppError('OWNER_INVARIANT', 409, '소유자의 역할은 바꾸거나 내보낼 수 없습니다')
    : new AppError('MEMBER_CHANGE_FORBIDDEN', 403, reason === 'SELF_CHANGE' ? '자신의 역할은 바꿀 수 없습니다' : '이 멤버를 변경할 권한이 없습니다');

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
  ) {}

  /** 가입 시 개인 공간 생성 (가입 트랜잭션 안에서 호출) */
  async createPersonal(tx: Tx, userId: string, displayName: string, timezone: string): Promise<Workspace> {
    const workspace = await tx.workspace.create({
      data: { name: `${displayName}의 공간`.slice(0, 40), type: 'PERSONAL', timezone, createdById: userId },
    });
    await tx.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role: 'OWNER' } });
    await this.audit.record(tx, {
      action: AuditActions.WORKSPACE_CREATED,
      workspaceId: workspace.id,
      actorId: userId,
      entityType: 'workspace',
      entityId: workspace.id,
      metadata: { type: 'PERSONAL' },
    });
    return workspace;
  }

  /** 다른 모듈이 쓰는 Workspace 기준값 (통화, 시간대) */
  async getSettings(workspaceId: string, db: Tx | PrismaService = this.prisma): Promise<{ currency: string; timezone: string }> {
    const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { currency: true, timezone: true } });
    if (!ws) throw new AppError('WORKSPACE_NOT_FOUND', 404, '공간을 찾을 수 없습니다');
    return ws;
  }

  async listForUser(userId: string): Promise<WorkspaceDto[]> {
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      include: { workspace: { include: { _count: { select: { members: true } } } } },
      orderBy: { joinedAt: 'asc' },
    });
    return memberships
      .map((m) => toDto(m.workspace, m.role, m.workspace._count.members))
      .sort((a, b) => Number(b.type === 'PERSONAL') - Number(a.type === 'PERSONAL'));
  }

  async create(userId: string, input: CreateWorkspaceInput): Promise<WorkspaceDto> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
      const workspace = await tx.workspace.create({
        data: { name: input.name, type: input.type, timezone: input.timezone ?? user.timezone, createdById: userId },
      });
      await tx.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role: 'OWNER' } });
      await this.audit.record(tx, {
        action: AuditActions.WORKSPACE_CREATED,
        workspaceId: workspace.id,
        actorId: userId,
        entityType: 'workspace',
        entityId: workspace.id,
        metadata: { type: input.type, name: input.name },
      });
      return toDto(workspace, 'OWNER', 1);
    });
  }

  async get(member: WorkspaceMemberContext): Promise<WorkspaceDto> {
    const w = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: member.workspaceId },
      include: { _count: { select: { members: true } } },
    });
    return toDto(w, member.role, w._count.members);
  }

  /** 낙관적 잠금: version이 일치할 때만 갱신 */
  async update(member: WorkspaceMemberContext, input: UpdateWorkspaceInput): Promise<WorkspaceDto> {
    const { version, ...changes } = input;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.workspace.updateMany({
        where: { id: member.workspaceId, version },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) {
        throw new AppError('WORKSPACE_VERSION_CONFLICT', 409, '다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도하세요');
      }
      await this.audit.record(tx, {
        action: AuditActions.WORKSPACE_UPDATED,
        workspaceId: member.workspaceId,
        actorId: member.userId,
        entityType: 'workspace',
        entityId: member.workspaceId,
        metadata: { fields: Object.keys(changes) },
      });
    });
    return this.get(member);
  }

  async delete(member: WorkspaceMemberContext): Promise<void> {
    const w = await this.prisma.workspace.findUniqueOrThrow({ where: { id: member.workspaceId } });
    if (w.type === 'PERSONAL') {
      throw new AppError('PERSONAL_WORKSPACE_RESTRICTED', 409, '개인 공간은 삭제할 수 없습니다 (계정 삭제 시 함께 삭제됩니다)');
    }
    await this.prisma.workspace.delete({ where: { id: w.id } });
  }

  async listMembers(workspaceId: string): Promise<MemberDto[]> {
    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: { displayName: true, email: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    return members.map((m) => ({
      userId: m.userId,
      displayName: m.user.displayName,
      email: m.user.email,
      role: m.role,
      joinedAt: m.joinedAt.toISOString(),
    }));
  }

  async updateMember(actor: WorkspaceMemberContext, targetUserId: string, input: UpdateMemberInput): Promise<MemberDto[]> {
    await this.prisma.$transaction(async (tx) => {
      const target = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: targetUserId } },
      });
      if (!target) throw new AppError('NOT_FOUND', 404, '멤버를 찾을 수 없습니다');
      const decision = canChangeMemberRole(actor, { userId: target.userId, role: target.role }, input.role);
      if (!decision.allowed) throw forbiddenMemberChange(decision.reason);
      if (target.role === input.role) return;
      // 조건부 갱신: 그 사이 다른 관리자가 역할을 바꿨다면 0행 → 충돌
      const { count } = await tx.workspaceMember.updateMany({
        where: { id: target.id, role: target.role },
        data: { role: input.role },
      });
      if (count === 0) throw new AppError('MEMBER_CHANGE_FORBIDDEN', 409, '멤버 정보가 방금 변경되었습니다. 새로고침하세요');
      await this.audit.record(tx, {
        action: AuditActions.MEMBER_ROLE_CHANGED,
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        entityType: 'member',
        entityId: targetUserId,
        metadata: { from: target.role, to: input.role },
      });
    });
    return this.listMembers(actor.workspaceId);
  }

  /**
   * 소유권 이전 (Phase 5, OWNER만). 비밀번호로 본인 확인 후 한 트랜잭션에서
   * 대상 → OWNER, 나 → ADMIN. 두 갱신 모두 조건부라 동시에 두 번 넘겨도 OWNER는 정확히 1명으로 남는다.
   */
  async transferOwnership(actor: WorkspaceMemberContext, input: TransferOwnershipInput): Promise<MemberDto[]> {
    if (input.userId === actor.userId) throw new AppError('OWNERSHIP_TARGET_INVALID', 400, '이미 소유자입니다');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { passwordHash: true } });
    if (!(await this.passwords.verify(user.passwordHash, input.password))) {
      throw new AppError('PASSWORD_INCORRECT', 400, '비밀번호가 맞지 않습니다');
    }
    await this.prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { type: true } });
      if (workspace.type === 'PERSONAL') throw new AppError('PERSONAL_WORKSPACE_RESTRICTED', 409, '개인 공간은 소유권을 넘길 수 없습니다');
      const target = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: input.userId } },
      });
      if (!target) throw new AppError('OWNERSHIP_TARGET_INVALID', 404, '이 공간의 멤버에게만 넘길 수 있습니다');
      // 1) 내가 아직 OWNER일 때만 ADMIN으로 (동시 이전·이미 넘긴 경우 0행)
      const demoted = await tx.workspaceMember.updateMany({
        where: { workspaceId: actor.workspaceId, userId: actor.userId, role: 'OWNER' },
        data: { role: 'ADMIN' },
      });
      if (demoted.count === 0) throw new AppError('OWNER_INVARIANT', 409, '이미 소유권이 바뀌었습니다. 새로고침하세요');
      // 2) 대상이 그 사이 나가지 않았을 때만 OWNER로
      const promoted = await tx.workspaceMember.updateMany({ where: { id: target.id }, data: { role: 'OWNER' } });
      if (promoted.count === 0) throw new AppError('OWNERSHIP_TARGET_INVALID', 409, '대상 멤버가 방금 나갔습니다');
      await this.audit.record(tx, {
        action: AuditActions.OWNERSHIP_TRANSFERRED,
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        entityType: 'member',
        entityId: input.userId,
        metadata: { from: actor.userId, to: input.userId, previousRole: target.role },
      });
    });
    return this.listMembers(actor.workspaceId);
  }

  /** 멤버 제거 또는 본인 탈퇴 */
  async removeMember(actor: WorkspaceMemberContext, targetUserId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { type: true } });
      const target = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: targetUserId } },
      });
      if (!target) throw new AppError('NOT_FOUND', 404, '멤버를 찾을 수 없습니다');
      if (workspace.type === 'PERSONAL') throw new AppError('OWNER_INVARIANT', 409, '개인 공간의 멤버는 변경할 수 없습니다');
      const decision = canRemoveMember(actor, { userId: target.userId, role: target.role });
      if (!decision.allowed) throw forbiddenMemberChange(decision.reason);
      // 대시보드는 dashboard 모듈 소유 데이터라 여기서 지우지 않는다 (재참여 시 그대로 복원).
      await tx.workspaceMember.delete({ where: { id: target.id } });
      const self = actor.userId === targetUserId;
      await this.audit.record(tx, {
        action: self ? AuditActions.MEMBER_LEFT : AuditActions.MEMBER_REMOVED,
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        entityType: 'member',
        entityId: targetUserId,
      });
    });
  }
}
