import { INestApplication } from '@nestjs/common';
import { base32Decode, hotp, totpStep } from '../src/core/auth/totp';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { Client, cookieValue, createApp, PASSWORD, resetDb, uniqueEmail } from './helpers';

/** 지금 기준 d구간 뒤의 인증 앱 코드 */
const codeAt = (secret: string, d = 0) => hotp(base32Decode(secret), totpStep(Date.now()) + d);

describe('Phase 7 2단계 인증 (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  /** 가입 + 2단계 인증 켜기 → 사용자·비밀 키·복구 코드 */
  async function enrolled() {
    const email = uniqueEmail('mfa');
    const user = await new Client(app).signup(email);
    const setup = await user.post('/me/mfa/setup', { password: PASSWORD }).expect(200);
    const secret: string = setup.body.secret;
    const enable = await user.post('/me/mfa/enable', { code: codeAt(secret) }).expect(200);
    return { email, user, secret, recovery: enable.body.codes as string[] };
  }

  async function passwordStep(email: string) {
    const c = await new Client(app).init();
    const res = await c.post('/auth/login', { email, password: PASSWORD }).expect(200);
    return { c, res, token: res.body.challengeToken as string };
  }

  it('설정: 비밀번호 확인, 틀린 코드 거절, 켜면 복구 코드 8개·다른 기기 로그아웃', async () => {
    const email = uniqueEmail('mfa');
    const user = await new Client(app).signup(email);
    const otherDevice = await new Client(app).init();
    await otherDevice.post('/auth/login', { email, password: PASSWORD }).expect(200);
    await otherDevice.get('/me').expect(200);

    expect((await user.get('/me/mfa').expect(200)).body).toEqual({ enabled: false, enabledAt: null, recoveryCodesLeft: 0 });
    expect((await user.post('/me/mfa/setup', { password: 'wrong-password' }).expect(400)).body.error.code).toBe('PASSWORD_INCORRECT');
    expect((await user.post('/me/mfa/enable', { code: '123456' }).expect(409)).body.error.code).toBe('MFA_SETUP_MISSING');

    const setup = await user.post('/me/mfa/setup', { password: PASSWORD }).expect(200);
    expect(setup.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.body.otpauthUrl).toContain(`secret=${setup.body.secret}`);
    const wrong = String((Number(codeAt(setup.body.secret)) + 1) % 1_000_000).padStart(6, '0');
    expect((await user.post('/me/mfa/enable', { code: wrong }).expect(400)).body.error.code).toBe('MFA_CODE_INVALID');
    expect((await user.post('/me/mfa/enable', { code: 'abc' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');

    const enabled = await user.post('/me/mfa/enable', { code: codeAt(setup.body.secret) }).expect(200);
    expect(enabled.body.codes).toHaveLength(8);
    expect(new Set(enabled.body.codes).size).toBe(8);

    const status = await user.get('/me/mfa').expect(200);
    expect(status.body).toMatchObject({ enabled: true, recoveryCodesLeft: 8 });
    await user.get('/me').expect(200); // 지금 기기는 유지
    await otherDevice.get('/me').expect(401); // 다른 기기는 로그아웃

    // 비밀 키·복구 코드 원문은 DB와 응답 어디에도 다시 나오지 않는다
    const me = await user.get('/me').expect(200);
    expect(JSON.stringify(me.body)).not.toContain(setup.body.secret);
    const stored = await prisma.mfaRecoveryCode.findMany({ where: { userId: user.userId } });
    expect(stored.map((r) => r.codeHash)).not.toContain(enabled.body.codes[0]);
    expect((await user.post('/me/mfa/setup', { password: PASSWORD }).expect(409)).body.error.code).toBe('MFA_ALREADY_ENABLED');
  });

  it('로그인: 비밀번호만으로는 세션 없음 → 코드로 로그인, 같은 코드 재사용 거절, 실패 감사', async () => {
    const { email, user, secret } = await enrolled();
    const { c, res, token } = await passwordStep(email);
    expect(res.body).toEqual({ mfaRequired: true, challengeToken: expect.any(String) });
    expect(cookieValue(res, 'lifeos_at')).toBeUndefined();
    await c.get('/me').expect(401);

    expect((await c.post('/auth/login/mfa', { challengeToken: token, code: '000000' }).expect(401)).body.error.code).toBe('MFA_CODE_INVALID');
    const code = codeAt(secret, 1);
    await c.post('/auth/login/mfa', { challengeToken: token, code }).expect(200);
    expect((await c.get('/me').expect(200)).body.id).toBe(user.userId);

    // 다른 확인 토큰이라도 이미 쓴 30초 코드는 다시 못 쓴다
    const again = await passwordStep(email);
    expect((await again.c.post('/auth/login/mfa', { challengeToken: again.token, code }).expect(401)).body.error.code).toBe('MFA_CODE_INVALID');
    // 다 쓴 확인 토큰은 다시 못 쓴다
    expect((await c.post('/auth/login/mfa', { challengeToken: token, code: codeAt(secret, 1) }).expect(401)).body.error.code).toBe('MFA_CHALLENGE_INVALID');

    const audits = await prisma.auditLog.findMany({ where: { actorId: user.userId }, select: { action: true } });
    const actions = audits.map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.mfa_enabled', 'auth.mfa_failed', 'auth.login']));
  });

  it('확인 토큰: 5번 틀리면 맞는 코드도 거절, 만료되면 거절, 없는 토큰 401', async () => {
    const { email, secret } = await enrolled();
    const { c, token } = await passwordStep(email);
    for (let i = 0; i < 5; i++) await c.post('/auth/login/mfa', { challengeToken: token, code: '000000' }).expect(401);
    expect((await c.post('/auth/login/mfa', { challengeToken: token, code: codeAt(secret, 1) }).expect(401)).body.error.code).toBe('MFA_CHALLENGE_INVALID');

    const late = await passwordStep(email);
    await prisma.loginChallenge.updateMany({ where: { consumedAt: null, attempts: 0 }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await late.c.post('/auth/login/mfa', { challengeToken: late.token, code: codeAt(secret, 1) }).expect(401)).body.error.code).toBe('MFA_CHALLENGE_INVALID');

    expect((await c.post('/auth/login/mfa', { challengeToken: 'x'.repeat(43), code: '123456' }).expect(401)).body.error.code).toBe('MFA_CHALLENGE_INVALID');
  });

  it('동시성: 틀린 코드 10번 동시 → 시도는 정확히 5번까지만 센다', async () => {
    const { email } = await enrolled();
    const { c, token } = await passwordStep(email);
    const results = await Promise.all(Array.from({ length: 10 }, () => c.post('/auth/login/mfa', { challengeToken: token, code: '000000' })));
    const codes = results.map((r) => r.body.error.code).sort();
    expect(codes.filter((x) => x === 'MFA_CODE_INVALID')).toHaveLength(5);
    expect(codes.filter((x) => x === 'MFA_CHALLENGE_INVALID')).toHaveLength(5);
    const rows = await prisma.loginChallenge.findMany({ where: { consumedAt: null } });
    expect(Math.max(...rows.map((r) => r.attempts))).toBe(5);
  });

  it('동시성: 같은 확인 토큰·같은 코드로 동시에 보내도 로그인은 1번', async () => {
    const { email, user, secret } = await enrolled();
    const { c, token } = await passwordStep(email);
    const code = codeAt(secret, 1);
    const results = await Promise.all(Array.from({ length: 4 }, () => c.post('/auth/login/mfa', { challengeToken: token, code })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const logins = await prisma.auditLog.count({ where: { actorId: user.userId, action: 'auth.login' } });
    expect(logins).toBe(1);
  });

  it('복구 코드: 로그인에 한 번만, 동시에 써도 한 번, 다시 만들면 이전 코드 무효', async () => {
    const { email, user, secret, recovery } = await enrolled();
    const first = await passwordStep(email);
    await first.c.post('/auth/login/mfa', { challengeToken: first.token, code: recovery[0]!.toUpperCase() }).expect(200);
    expect((await user.get('/me/mfa').expect(200)).body.recoveryCodesLeft).toBe(7);
    const reuse = await passwordStep(email);
    await reuse.c.post('/auth/login/mfa', { challengeToken: reuse.token, code: recovery[0] }).expect(401);

    // 같은 복구 코드를 두 확인 토큰으로 동시에
    const [a, b] = await Promise.all([passwordStep(email), passwordStep(email)]);
    const both = await Promise.all([
      a.c.post('/auth/login/mfa', { challengeToken: a.token, code: recovery[1] }),
      b.c.post('/auth/login/mfa', { challengeToken: b.token, code: recovery[1] }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await user.get('/me/mfa').expect(200)).body.recoveryCodesLeft).toBe(6);

    expect((await user.post('/me/mfa/recovery-codes', { password: 'nope-nope', code: codeAt(secret, 1) }).expect(400)).body.error.code).toBe('PASSWORD_INCORRECT');
    const fresh = await user.post('/me/mfa/recovery-codes', { password: PASSWORD, code: codeAt(secret, 1) }).expect(200);
    expect(fresh.body.codes).toHaveLength(8);
    expect((await user.get('/me/mfa').expect(200)).body.recoveryCodesLeft).toBe(8);
    const old = await passwordStep(email);
    await old.c.post('/auth/login/mfa', { challengeToken: old.token, code: recovery[2] }).expect(401);
  });

  it('끄기: 비밀번호 + 코드가 필요하고, 끄면 비밀번호만으로 로그인', async () => {
    const { email, user, recovery } = await enrolled();
    expect((await user.post('/me/mfa/disable', { password: PASSWORD, code: '000000' }).expect(400)).body.error.code).toBe('MFA_CODE_INVALID');
    await user.post('/me/mfa/disable', { password: PASSWORD, code: recovery[0] }).expect(200);
    expect((await user.get('/me/mfa').expect(200)).body).toEqual({ enabled: false, enabledAt: null, recoveryCodesLeft: 0 });
    expect(await prisma.mfaRecoveryCode.count({ where: { userId: user.userId } })).toBe(0);
    const c = await new Client(app).init();
    expect((await c.post('/auth/login', { email, password: PASSWORD }).expect(200)).body).toEqual({ ok: true });
    await c.get('/me').expect(200);
    expect((await user.post('/me/mfa/disable', { password: PASSWORD, code: '123456' }).expect(409)).body.error.code).toBe('MFA_NOT_ENABLED');
  });

  it('로그인하지 않으면 설정 API 401, 틀린 비밀번호는 확인 토큰을 만들지 않음', async () => {
    const anon = await new Client(app).init();
    await anon.get('/me/mfa').expect(401);
    await anon.post('/me/mfa/setup', { password: PASSWORD }).expect(401);
    const { email } = await enrolled();
    const before = await prisma.loginChallenge.count();
    expect((await anon.post('/auth/login', { email, password: 'wrong-password' }).expect(401)).body.error.code).toBe('INVALID_CREDENTIALS');
    expect(await prisma.loginChallenge.count()).toBe(before);
  });
});
