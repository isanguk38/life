import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { API, Client, cookieValue, createApp, PASSWORD, resetDb, signedUp, uniqueEmail } from './helpers';

/**
 * 동시성 시나리오 (docs/TEST_PLAN.md §2 동시성). 실제 PostgreSQL에서 요청을 병렬로 보낸다.
 */
describe('Concurrency (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  const statuses = (results: request.Response[]) => results.map((r) => r.status).sort();

  it('5 concurrent signups with the same email → exactly one succeeds', async () => {
    const email = uniqueEmail('race');
    const clients = await Promise.all(Array.from({ length: 5 }, () => new Client(app).init()));
    const results = await Promise.all(
      clients.map((c) => c.post('/auth/signup', { email, password: PASSWORD, displayName: 'race' })),
    );
    expect(statuses(results)).toEqual([201, 409, 409, 409, 409]);
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    // 실패한 가입은 공간도 남기지 않는다 (트랜잭션 롤백)
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(await prisma.workspaceMember.count({ where: { userId: user.id } })).toBe(1);
  });

  it('same refresh token used concurrently → one rotation, others REFRESH_RACE, family intact', async () => {
    const email = uniqueEmail('rt-race');
    await new Client(app).signup(email);
    const c = await new Client(app).init();
    const login = await c.post('/auth/login', { email, password: PASSWORD }).expect(200);
    const token = cookieValue(login, 'lifeos_rt')!;

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app.getHttpServer())
          .post(`${API}/auth/refresh`)
          .set('Cookie', [`lifeos_rt=${token}`, `lifeos_csrf=${c.csrf}`])
          .set('X-CSRF-Token', c.csrf),
      ),
    );
    expect(statuses(results)).toEqual([200, 409, 409, 409, 409]);
    const winner = results.find((r) => r.status === 200)!;
    const familyActive = await prisma.session.count({
      where: { refreshTokenHash: { not: '' }, revokedAt: null, user: { email } },
    });
    expect(familyActive).toBe(2); // 가입 세션 1 + 회전된 새 세션 1
    expect(cookieValue(winner, 'lifeos_rt')).toBeDefined();
  });

  it('single-use invitation accepted by two users at once → exactly one joins', async () => {
    const owner = await signedUp(app);
    const ws = await owner.post('/workspaces', { name: '가족', type: 'FAMILY' }).expect(201);
    const inv = await owner.post(`/workspaces/${ws.body.id}/invitations`, { role: 'MEMBER', maxUses: 1 }).expect(201);
    const guests = await Promise.all(Array.from({ length: 4 }, () => signedUp(app)));

    const results = await Promise.all(guests.map((g) => g.post(`/invitations/${inv.body.token}/accept`)));
    expect(statuses(results)).toEqual([200, 409, 409, 409]);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.body.id } })).toBe(2);
    const row = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: inv.body.id } });
    expect(row.usedCount).toBe(1);
  });

  it('concurrent dashboard saves with the same version → one wins, others conflict', async () => {
    const c = await signedUp(app);
    const path = `/workspaces/${c.personalWorkspaceId}/dashboard`;
    const { body } = await c.get(path).expect(200);
    const results = await Promise.all(Array.from({ length: 4 }, () => c.put(path, { version: body.version, widgets: body.widgets })));
    expect(statuses(results)).toEqual([200, 409, 409, 409]);
    const after = await c.get(path).expect(200);
    expect(after.body.version).toBe(body.version + 1);
    expect(after.body.widgets).toHaveLength(body.widgets.length);
  });

  it('concurrent first dashboard loads create exactly one dashboard', async () => {
    const c = await signedUp(app);
    const results = await Promise.all(Array.from({ length: 5 }, () => c.get(`/workspaces/${c.personalWorkspaceId}/dashboard`)));
    expect(new Set(results.map((r) => r.status))).toEqual(new Set([200]));
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(await prisma.dashboard.count({ where: { userId: c.userId } })).toBe(1);
  });

  it('concurrent enable of the same module is idempotent (one row, one enable audit)', async () => {
    const c = await signedUp(app);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => c.put(`/workspaces/${c.personalWorkspaceId}/modules/finance`, { enabled: true })),
    );
    expect(new Set(results.map((r) => r.status))).toEqual(new Set([200]));
    expect(await prisma.workspaceModule.count({ where: { workspaceId: c.personalWorkspaceId, moduleKey: 'finance' } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { workspaceId: c.personalWorkspaceId, action: 'module.enabled' } })).toBe(1);
  });

  it('enabling a dependent while disabling its dependency concurrently never leaves a broken state', async () => {
    const c = await signedUp(app);
    const base = `/workspaces/${c.personalWorkspaceId}/modules`;
    await c.put(`${base}/inventory`, { enabled: true }).expect(200);
    for (let i = 0; i < 5; i++) {
      await Promise.all([c.put(`${base}/food`, { enabled: true }), c.put(`${base}/inventory`, { enabled: false })]);
      const rows = await prisma.workspaceModule.findMany({ where: { workspaceId: c.personalWorkspaceId } });
      const enabled = new Set(rows.filter((r) => r.enabled).map((r) => r.moduleKey));
      // 불변식: food가 켜져 있으면 inventory도 켜져 있어야 한다
      if (enabled.has('food')) expect(enabled.has('inventory')).toBe(true);
      // 다음 반복을 위해 초기화
      await c.put(`${base}/inventory`, { enabled: true, includeDependencies: true });
      await c.put(`${base}/food`, { enabled: false });
    }
  });
});
