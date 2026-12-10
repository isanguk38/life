import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { createApp, resetDb, sharedWorkspaceWith, signedUp } from './helpers';

describe('Workspace, members, invitations, permissions (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  it('creates a shared workspace with the creator as OWNER', async () => {
    const owner = await signedUp(app);
    const res = await owner.post('/workspaces', { name: '동거 공간', type: 'HOUSEMATE' }).expect(201);
    expect(res.body).toMatchObject({ name: '동거 공간', type: 'HOUSEMATE', myRole: 'OWNER', memberCount: 1, version: 0 });
    const list = await owner.get('/workspaces').expect(200);
    expect(list.body.map((w: { type: string }) => w.type)).toEqual(['PERSONAL', 'HOUSEMATE']);
    await owner.post('/workspaces', { name: 'x', type: 'PERSONAL' }).expect(400);
  });

  it('denies non-members with 403 regardless of whether the workspace exists', async () => {
    const owner = await signedUp(app);
    const stranger = await signedUp(app);
    const a = await stranger.get(`/workspaces/${owner.personalWorkspaceId}`).expect(403);
    const b = await stranger.get(`/workspaces/00000000-0000-4000-8000-000000000000`).expect(403);
    expect(a.body).toEqual(b.body);
    await stranger.get(`/workspaces/not-a-uuid`).expect(404);
    await stranger.get(`/workspaces/${owner.personalWorkspaceId}/members`).expect(403);
    await stranger.get(`/workspaces/${owner.personalWorkspaceId}/dashboard`).expect(403);
  });

  it('applies optimistic locking on workspace updates', async () => {
    const owner = await signedUp(app);
    const wsId = owner.personalWorkspaceId;
    const ok = await owner.patch(`/workspaces/${wsId}`, { name: '새 이름', version: 0 }).expect(200);
    expect(ok.body).toMatchObject({ name: '새 이름', version: 1 });
    const stale = await owner.patch(`/workspaces/${wsId}`, { name: '옛 버전', version: 0 }).expect(409);
    expect(stale.body.error.code).toBe('WORKSPACE_VERSION_CONFLICT');
  });

  it('enforces role matrix: VIEWER/MEMBER cannot manage, ADMIN can', async () => {
    const owner = await signedUp(app);
    const admin = await signedUp(app);
    const member = await signedUp(app);
    const viewer = await signedUp(app);
    const wsId = await sharedWorkspaceWith(owner, [
      { client: admin, role: 'ADMIN' },
      { client: member, role: 'MEMBER' },
      { client: viewer, role: 'VIEWER' },
    ]);

    const members = await viewer.get(`/workspaces/${wsId}/members`).expect(200);
    expect(members.body).toHaveLength(4);

    for (const c of [viewer, member]) {
      const res = await c.patch(`/workspaces/${wsId}`, { name: 'x', version: 0 }).expect(403);
      expect(res.body.error.code).toBe('ROLE_INSUFFICIENT');
      await c.post(`/workspaces/${wsId}/invitations`, { role: 'VIEWER' }).expect(403);
      await c.put(`/workspaces/${wsId}/modules/finance`, { enabled: true }).expect(403);
    }
    await admin.patch(`/workspaces/${wsId}`, { name: '관리자 수정', version: 0 }).expect(200);
    await admin.delete(`/workspaces/${wsId}`).expect(403);
  });

  it('enforces member management rules', async () => {
    const owner = await signedUp(app);
    const admin = await signedUp(app);
    const admin2 = await signedUp(app);
    const member = await signedUp(app);
    const wsId = await sharedWorkspaceWith(owner, [
      { client: admin, role: 'ADMIN' },
      { client: admin2, role: 'ADMIN' },
      { client: member, role: 'MEMBER' },
    ]);

    // ADMIN은 다른 ADMIN을 바꾸거나 내보낼 수 없다
    await admin.patch(`/workspaces/${wsId}/members/${admin2.userId}`, { role: 'VIEWER' }).expect(403);
    await admin.delete(`/workspaces/${wsId}/members/${admin2.userId}`).expect(403);
    // ADMIN은 MEMBER를 VIEWER로 바꿀 수 있지만 ADMIN으로 올릴 수는 없다
    await admin.patch(`/workspaces/${wsId}/members/${member.userId}`, { role: 'ADMIN' }).expect(403);
    await admin.patch(`/workspaces/${wsId}/members/${member.userId}`, { role: 'VIEWER' }).expect(200);
    // OWNER 불변식
    const r1 = await owner.patch(`/workspaces/${wsId}/members/${admin.userId}`, { role: 'OWNER' }).expect(409);
    expect(r1.body.error.code).toBe('OWNER_INVARIANT');
    await admin.delete(`/workspaces/${wsId}/members/${owner.userId}`).expect(409);
    await owner.delete(`/workspaces/${wsId}/members/${owner.userId}`).expect(409);
    // 본인 역할 변경 금지
    await admin.patch(`/workspaces/${wsId}/members/${admin.userId}`, { role: 'MEMBER' }).expect(403);
    // 누구나(OWNER 제외) 탈퇴 가능
    await member.delete(`/workspaces/${wsId}/members/${member.userId}`).expect(200);
    await member.get(`/workspaces/${wsId}`).expect(403);

    const actions = await prisma.auditLog.findMany({ where: { workspaceId: wsId }, select: { action: true } });
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(['member.role_changed', 'member.left', 'member.joined']));
  });

  it('reflects role downgrade and removal on the very next request', async () => {
    const owner = await signedUp(app);
    const admin = await signedUp(app);
    const wsId = await sharedWorkspaceWith(owner, [{ client: admin, role: 'ADMIN' }]);

    await admin.post(`/workspaces/${wsId}/invitations`, { role: 'VIEWER' }).expect(201);
    await owner.patch(`/workspaces/${wsId}/members/${admin.userId}`, { role: 'VIEWER' }).expect(200);
    await admin.post(`/workspaces/${wsId}/invitations`, { role: 'VIEWER' }).expect(403);

    await owner.delete(`/workspaces/${wsId}/members/${admin.userId}`).expect(200);
    await admin.get(`/workspaces/${wsId}`).expect(403);
    await admin.get(`/workspaces/${wsId}/dashboard`).expect(403);
  });

  describe('invitations', () => {
    it('cannot invite into a personal workspace', async () => {
      const owner = await signedUp(app);
      const res = await owner.post(`/workspaces/${owner.personalWorkspaceId}/invitations`, { role: 'MEMBER' }).expect(409);
      expect(res.body.error.code).toBe('PERSONAL_WORKSPACE_RESTRICTED');
    });

    it('caps invitation role below the inviter', async () => {
      const owner = await signedUp(app);
      const admin = await signedUp(app);
      const wsId = await sharedWorkspaceWith(owner, [{ client: admin, role: 'ADMIN' }]);
      const res = await admin.post(`/workspaces/${wsId}/invitations`, { role: 'ADMIN' }).expect(403);
      expect(res.body.error.code).toBe('INVITATION_ROLE_TOO_HIGH');
      await owner.post(`/workspaces/${wsId}/invitations`, { role: 'OWNER' }).expect(400);
    });

    it('previews, accepts once, and stores only the token hash', async () => {
      const owner = await signedUp(app);
      const guest = await signedUp(app);
      const ws = await owner.post('/workspaces', { name: '가족', type: 'FAMILY' }).expect(201);
      const inv = await owner.post(`/workspaces/${ws.body.id}/invitations`, { role: 'MEMBER' }).expect(201);
      expect(await prisma.workspaceInvitation.count({ where: { tokenHash: inv.body.token } })).toBe(0);

      const preview = await guest.get(`/invitations/${inv.body.token}`).expect(200);
      expect(preview.body).toMatchObject({ workspaceName: '가족', role: 'MEMBER', alreadyMember: false });
      const accepted = await guest.post(`/invitations/${inv.body.token}/accept`).expect(200);
      expect(accepted.body.workspaceId).toBe(ws.body.id);
      const me = await guest.get('/me').expect(200);
      expect(me.body.lastWorkspaceId).toBe(ws.body.id);

      const again = await signedUp(app);
      const res = await again.post(`/invitations/${inv.body.token}/accept`).expect(409);
      expect(res.body.error.code).toBe('INVITATION_EXHAUSTED');
      const list = await owner.get(`/workspaces/${ws.body.id}/invitations`).expect(200);
      expect(list.body).toHaveLength(0);
    });

    it('rejects already-member, expired and revoked invitations', async () => {
      const owner = await signedUp(app);
      const ws = await owner.post('/workspaces', { name: '가족', type: 'FAMILY' }).expect(201);

      const own = await owner.post(`/workspaces/${ws.body.id}/invitations`, { role: 'MEMBER', maxUses: 2 }).expect(201);
      const r = await owner.post(`/invitations/${own.body.token}/accept`).expect(409);
      expect(r.body.error.code).toBe('ALREADY_MEMBER');
      // 실패한 수락은 사용 횟수를 소모하지 않는다 (트랜잭션 롤백)
      expect((await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: own.body.id } })).usedCount).toBe(0);

      const guest = await signedUp(app);
      const exp = await owner.post(`/workspaces/${ws.body.id}/invitations`, { role: 'VIEWER' }).expect(201);
      await prisma.workspaceInvitation.update({ where: { id: exp.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const e = await guest.post(`/invitations/${exp.body.token}/accept`).expect(410);
      expect(e.body.error.code).toBe('INVITATION_EXPIRED');

      const rev = await owner.post(`/workspaces/${ws.body.id}/invitations`, { role: 'VIEWER' }).expect(201);
      await owner.delete(`/workspaces/${ws.body.id}/invitations/${rev.body.id}`).expect(200);
      await guest.post(`/invitations/${rev.body.token}/accept`).expect(410);
    });
  });

  it('only OWNER can delete a shared workspace; personal cannot be deleted', async () => {
    const owner = await signedUp(app);
    const res = await owner.delete(`/workspaces/${owner.personalWorkspaceId}`).expect(409);
    expect(res.body.error.code).toBe('PERSONAL_WORKSPACE_RESTRICTED');
    const ws = await owner.post('/workspaces', { name: '임시', type: 'CUSTOM' }).expect(201);
    await owner.delete(`/workspaces/${ws.body.id}`).expect(200);
    expect(await prisma.workspace.count({ where: { id: ws.body.id } })).toBe(0);
  });
});
