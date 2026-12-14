import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { env } from '../src/infrastructure/env';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { REFRESH_RACE_GRACE_MS } from '../src/core/auth/session.service';
import { API, Client, cookieValue, createApp, PASSWORD, resetDb, signedUp, uniqueEmail } from './helpers';

describe('Auth (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  it('health check reports DB up', async () => {
    const res = await request(app.getHttpServer()).get(`${API}/health`).expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('signup creates user, personal workspace (OWNER), session and audit log', async () => {
    const email = uniqueEmail('signup');
    const c = await new Client(app).signup(email, '하나');
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.passwordHash).not.toContain(PASSWORD);
    expect(user.passwordHash.startsWith('$argon2id$')).toBe(true);

    const workspaces = await c.get('/workspaces').expect(200);
    expect(workspaces.body).toHaveLength(1);
    expect(workspaces.body[0]).toMatchObject({ type: 'PERSONAL', myRole: 'OWNER', memberCount: 1 });

    const me = await c.get('/me').expect(200);
    expect(me.body).toMatchObject({ email, displayName: '하나', lastWorkspaceId: c.personalWorkspaceId });
    expect(await prisma.auditLog.count({ where: { actorId: user.id, action: 'auth.signup' } })).toBe(1);
  });

  it('normalizes email and rejects duplicates with 409', async () => {
    const email = uniqueEmail('dup');
    await new Client(app).signup(email);
    const c2 = await new Client(app).init();
    const res = await c2.post('/auth/signup', { email: email.toUpperCase(), password: PASSWORD, displayName: 'x' }).expect(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('validates input (weak password → 400 with field issues)', async () => {
    const c = await new Client(app).init();
    const res = await c.post('/auth/signup', { email: 'not-an-email', password: 'short', displayName: '' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const paths = res.body.error.details.issues.map((i: { path: string }) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['email', 'password', 'displayName']));
  });

  it('rejects mutating requests without a valid CSRF token', async () => {
    const c = await new Client(app).init();
    const res = await c.agent.post(`${API}/auth/login`).send({ email: 'a@b.test', password: 'x' }).expect(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
    await c.agent.post(`${API}/auth/login`).set('X-CSRF-Token', 'wrong').send({}).expect(403);
  });

  it('rejects cross-origin mutating requests', async () => {
    const c = await new Client(app).init();
    const res = await c.agent
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', c.csrf)
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@b.test', password: 'x' })
      .expect(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('WEB_ORIGIN에 쉼표로 여러 주소를 두면 그 주소들만 허용 (공개 HTTPS + localhost)', async () => {
    const e = env() as { WEB_ORIGIN: string };
    const original = e.WEB_ORIGIN;
    e.WEB_ORIGIN = 'https://home.tail1234.ts.net, http://localhost:8080';
    try {
      const c = await new Client(app).init();
      const send = (origin: string) =>
        c.agent.post(`${API}/auth/login`).set('X-CSRF-Token', c.csrf).set('Origin', origin).send({ email: 'nobody@b.test', password: 'x' });
      // 허용된 주소는 CSRF를 통과해 로그인 검증까지 간다 (입력 오류·인증 실패는 403이 아님)
      expect((await send('https://home.tail1234.ts.net')).status).not.toBe(403);
      expect((await send('http://localhost:8080')).status).not.toBe(403);
      const evil = await send('https://home.tail1234.ts.net.evil.example');
      expect(evil.status).toBe(403);
      expect(evil.body.error.code).toBe('CSRF_INVALID');
    } finally {
      e.WEB_ORIGIN = original;
    }
  });

  it('login returns identical error for unknown email and wrong password', async () => {
    const email = uniqueEmail('login');
    await new Client(app).signup(email);
    const c = await new Client(app).init();
    const a = await c.post('/auth/login', { email, password: 'wrong-password-123' }).expect(401);
    const b = await c.post('/auth/login', { email: uniqueEmail('nobody'), password: 'wrong-password-123' }).expect(401);
    expect(a.body).toEqual(b.body);
    await c.post('/auth/login', { email, password: PASSWORD }).expect(200);
    await c.get('/me').expect(200);
  });

  it('protected routes require authentication', async () => {
    const res = await request(app.getHttpServer()).get(`${API}/me`).expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('logout invalidates the access token immediately (not after expiry)', async () => {
    const c = await signedUp(app);
    const meRes = await c.get('/me').expect(200);
    expect(meRes.body.id).toBe(c.userId);
    // access 쿠키 원문을 보관해 두었다가 로그아웃 후 재사용
    const login = await c.post('/auth/login', { email: meRes.body.email, password: PASSWORD }).expect(200);
    const access = cookieValue(login, 'lifeos_at')!;
    await c.post('/auth/logout').expect(200);
    await request(app.getHttpServer()).get(`${API}/me`).set('Cookie', `lifeos_at=${access}`).expect(401);
  });

  describe('refresh token rotation', () => {
    async function loginRaw() {
      const email = uniqueEmail('rt');
      await new Client(app).signup(email);
      const c = await new Client(app).init();
      const res = await c.post('/auth/login', { email, password: PASSWORD }).expect(200);
      return { c, refresh: cookieValue(res, 'lifeos_rt')!, csrf: c.csrf };
    }
    const refreshWith = (token: string, csrf: string) =>
      request(app.getHttpServer())
        .post(`${API}/auth/refresh`)
        .set('Cookie', [`lifeos_rt=${token}`, `lifeos_csrf=${csrf}`])
        .set('X-CSRF-Token', csrf);

    it('rotates the refresh token and stores only hashes', async () => {
      const { refresh, csrf } = await loginRaw();
      const res = await refreshWith(refresh, csrf).expect(200);
      const next = cookieValue(res, 'lifeos_rt')!;
      expect(next).toBeDefined();
      expect(next).not.toBe(refresh);
      expect(await prisma.session.count({ where: { refreshTokenHash: refresh } })).toBe(0);
    });

    it('treats reuse within the grace window as a race (409) and keeps the family alive', async () => {
      const { refresh, csrf } = await loginRaw();
      const first = await refreshWith(refresh, csrf).expect(200);
      const race = await refreshWith(refresh, csrf).expect(409);
      expect(race.body.error.code).toBe('REFRESH_RACE');
      await refreshWith(cookieValue(first, 'lifeos_rt')!, csrf).expect(200);
    });

    it('detects reuse of an old rotated token and revokes the whole family', async () => {
      const { refresh, csrf } = await loginRaw();
      const first = await refreshWith(refresh, csrf).expect(200);
      const newer = cookieValue(first, 'lifeos_rt')!;
      // 회전 시각을 유예 시간 이전으로 되돌려 "오래된 토큰 재사용"을 만든다
      await prisma.session.updateMany({
        where: { revokeReason: 'ROTATED', revokedAt: { not: null } },
        data: { revokedAt: new Date(Date.now() - REFRESH_RACE_GRACE_MS - 5000) },
      });
      const reuse = await refreshWith(refresh, csrf).expect(401);
      expect(reuse.body.error.code).toBe('REFRESH_INVALID');
      // 정상 사용자가 가진 최신 토큰도 함께 폐기됨
      await refreshWith(newer, csrf).expect(401);
      expect(await prisma.auditLog.count({ where: { action: 'auth.refresh_reuse_detected' } })).toBeGreaterThan(0);
    });
  });

  it('password change revokes other sessions but keeps the current one', async () => {
    const email = uniqueEmail('pw');
    const a = await new Client(app).signup(email);
    const b = await new Client(app).init();
    await b.post('/auth/login', { email, password: PASSWORD }).expect(200);
    await b.get('/me').expect(200);

    await a.post('/me/password', { currentPassword: PASSWORD, newPassword: 'another-strong-pass' }).expect(200);
    await a.get('/me').expect(200);
    await b.get('/me').expect(401);

    const wrong = await a.post('/me/password', { currentPassword: 'nope-nope-nope', newPassword: 'x'.repeat(12) }).expect(400);
    expect(wrong.body.error.code).toBe('PASSWORD_INCORRECT');
  });

  it('lists and revokes sessions (device logout)', async () => {
    const email = uniqueEmail('sess');
    const a = await new Client(app).signup(email);
    const b = await new Client(app).init();
    await b.post('/auth/login', { email, password: PASSWORD }).expect(200);

    const list = await a.get('/auth/sessions').expect(200);
    expect(list.body).toHaveLength(2);
    const other = list.body.find((s: { current: boolean }) => !s.current);
    await a.delete(`/auth/sessions/${other.id}`).expect(200);
    await b.get('/me').expect(401);
    await a.get('/me').expect(200);

    // 다른 사용자의 세션은 폐기할 수 없다
    const stranger = await signedUp(app);
    const mine = (await a.get('/auth/sessions').expect(200)).body[0];
    await stranger.delete(`/auth/sessions/${mine.id}`).expect(404);
  });

  describe('account deletion', () => {
    it('deletes the user with their personal workspace', async () => {
      const c = await signedUp(app);
      await c.delete('/me', { password: PASSWORD }).expect(200);
      expect(await prisma.user.count({ where: { id: c.userId } })).toBe(0);
      expect(await prisma.workspace.count({ where: { id: c.personalWorkspaceId } })).toBe(0);
      await c.get('/me').expect(401);
    });

    it('refuses while owning a shared workspace with other members', async () => {
      const owner = await signedUp(app);
      const member = await signedUp(app);
      const ws = await owner.post('/workspaces', { name: '가족', type: 'FAMILY' }).expect(201);
      const inv = await owner.post(`/workspaces/${ws.body.id}/invitations`, { role: 'MEMBER' }).expect(201);
      await member.post(`/invitations/${inv.body.token}/accept`).expect(200);

      const res = await owner.delete('/me', { password: PASSWORD }).expect(409);
      expect(res.body.error.code).toBe('ACCOUNT_OWNS_SHARED_WORKSPACES');
      await owner.delete('/me', { password: 'wrong-password' }).expect(400);
    });
  });
});
