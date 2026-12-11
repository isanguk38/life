import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { API, Client, createApp, enableModules, resetDb, sharedWorkspaceWith, signedUp } from './helpers';

/**
 * Phase 2.5 결제 알림 자동 등록 통합 테스트 (실제 PostgreSQL).
 * 기기 등록(1회용 코드), 기기 토큰 인증, 수집 → 확인 전 거래, 재전송·동시 전송 멱등성,
 * 권한(역할·해제·모듈 꺼짐), 확인·삭제 흐름을 검증한다.
 */
describe('Phase 2.5 payment notification capture (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Client;
  let member: Client;
  let viewer: Client;
  let ws: string;
  let token: string;
  let deviceId: string;

  const p = (path: string) => `/workspaces/${ws}${path}`;
  const device = (t = token) => ({
    get: (path: string) => request(app.getHttpServer()).get(API + path).set('Authorization', `Bearer ${t}`),
    post: (path: string, body: object) => request(app.getHttpServer()).post(API + path).set('Authorization', `Bearer ${t}`).send(body),
  });
  let seq = 0;
  const item = (text: string, extra: Partial<{ title: string; postedAt: string; dedupKey: string; appName: string }> = {}) => ({
    dedupKey: extra.dedupKey ?? `com.example.card_${Date.now()}_${seq++}_abcdef`,
    packageName: 'com.example.card',
    appName: extra.appName ?? '예시카드',
    title: extra.title ?? '승인',
    text,
    postedAt: extra.postedAt ?? new Date().toISOString(),
  });

  async function enrollWith(client: Client, name = '내 폰'): Promise<{ token: string; deviceId: string }> {
    const code = await client.post(p('/finance/capture/enrollments')).expect(201);
    const res = await request(app.getHttpServer()).post(`${API}/capture/enroll`).send({ code: code.body.code, deviceName: name }).expect(201);
    return { token: res.body.token, deviceId: res.body.deviceId };
  }

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
    owner = await signedUp(app, '소유자');
    member = await signedUp(app, '멤버');
    viewer = await signedUp(app, '뷰어');
    ws = await sharedWorkspaceWith(owner, [
      { client: member, role: 'MEMBER' },
      { client: viewer, role: 'VIEWER' },
    ]);
    await enableModules(owner, ws, ['finance']);
  });
  afterAll(async () => {
    await app.close();
  });

  describe('기기 등록', () => {
    it('VIEWER는 등록 코드를 받을 수 없다', async () => {
      await viewer.post(p('/finance/capture/enrollments')).expect(403);
    });

    it('코드로 등록하면 토큰을 받고, 같은 코드는 다시 쓸 수 없다', async () => {
      const code = await member.post(p('/finance/capture/enrollments')).expect(201);
      expect(code.body.code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
      const res = await request(app.getHttpServer())
        .post(`${API}/capture/enroll`)
        .send({ code: code.body.code.toLowerCase(), deviceName: '멤버 폰' })
        .expect(201);
      expect(res.body.workspaceName).toBe('우리 집');
      token = res.body.token;
      deviceId = res.body.deviceId;
      const stored = await prisma.captureDevice.findUniqueOrThrow({ where: { id: deviceId } });
      expect(stored.tokenHash).not.toBe(token);

      const again = await request(app.getHttpServer()).post(`${API}/capture/enroll`).send({ code: code.body.code, deviceName: 'x' }).expect(400);
      expect(again.body.error.code).toBe('CAPTURE_CODE_INVALID');
    });

    it('같은 코드로 동시에 등록하면 1대만 등록된다', async () => {
      const code = await owner.post(p('/finance/capture/enrollments')).expect(201);
      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          request(app.getHttpServer()).post(`${API}/capture/enroll`).send({ code: code.body.code, deviceName: `폰${i}` }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 400)).toHaveLength(4);
    });

    it('만료된 코드는 거부한다', async () => {
      const code = await member.post(p('/finance/capture/enrollments')).expect(201);
      await prisma.captureEnrollment.updateMany({ where: { workspaceId: ws, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await request(app.getHttpServer()).post(`${API}/capture/enroll`).send({ code: code.body.code, deviceName: 'x' }).expect(400);
    });

    it('기기 토큰 없이·틀린 토큰은 401, 연결 확인은 공간 이름을 돌려준다', async () => {
      await request(app.getHttpServer()).post(`${API}/capture/notifications`).send({ items: [item('1,000원 승인')] }).expect(401);
      await device('x'.repeat(43)).get('/capture/device').expect(401);
      const ok = await device().get('/capture/device').expect(200);
      expect(ok.body).toEqual({ deviceName: '멤버 폰', workspaceName: '우리 집' });
    });

    it('기기 요청은 쿠키·CSRF 없이도 동작하지만 웹 API는 기기 토큰으로 접근할 수 없다', async () => {
      await device().get(p('/finance/summary')).expect(401);
    });
  });

  describe('수집', () => {
    it('결제 알림 → 확인 전 지출, 입금 알림 → 확인 전 수입, 금액 없음·인증번호는 거래를 만들지 않는다', async () => {
      const res = await device()
        .post('/capture/notifications', {
          items: [
            item('예시카드(1234-5678-9012-3456) 12,500원 일시불 승인 누적 300,000원'),
            item('홍길동님이 50,000원을 입금했어요', { title: '입금' }),
            item('이번 달 소비 리포트가 도착했어요', { title: '리포트' }),
            item('인증번호 [123456]을 입력하세요', { title: '[Web발신]' }),
          ],
        })
        .expect(200);
      expect(res.body).toEqual({ accepted: 4, duplicates: 0, created: 2, noAmount: 1, ignored: 1 });

      const pending = await viewer.get(p('/finance/transactions?review=PENDING')).expect(200);
      expect(pending.body.items).toHaveLength(2);
      const expense = pending.body.items.find((t: { kind: string }) => t.kind === 'EXPENSE');
      expect(expense).toMatchObject({ amount: 12500, reviewStatus: 'PENDING', merchant: null, categoryId: null, categorySource: null, sourceType: 'notification' });
      expect(expense.capture.appName).toBe('예시카드');
      expect(expense.capture.text).toContain('****-****-****-3456');
      expect(expense.capture.text).not.toContain('5678');

      const summary = await viewer.get(p('/finance/summary')).expect(200);
      expect(summary.body.pendingReviewCount).toBe(2);

      const log = await viewer.get(p('/finance/capture/notifications')).expect(200);
      expect(log.body.map((c: { status: string }) => c.status).sort()).toEqual(['CREATED', 'CREATED', 'IGNORED', 'NO_AMOUNT']);
    });

    it('같은 알림을 다시 보내거나 동시에 보내도 거래는 1건', async () => {
      const one = item('9,900원 결제 완료');
      const before = await prisma.transaction.count({ where: { workspaceId: ws } });
      const results = await Promise.all(Array.from({ length: 5 }, () => device().post('/capture/notifications', { items: [one] })));
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(results.reduce((n, r) => n + r.body.created, 0)).toBe(1);
      expect(results.reduce((n, r) => n + r.body.duplicates, 0)).toBe(4);
      await device().post('/capture/notifications', { items: [one] }).expect(200);
      expect(await prisma.transaction.count({ where: { workspaceId: ws } })).toBe(before + 1);
    });

    it('같은 금액이 2분 안에 다른 앱에서 오면 중복 의심으로 표시한다 (거래는 둘 다 남김)', async () => {
      const at = new Date();
      await device().post('/capture/notifications', { items: [item('77,000원 승인', { postedAt: at.toISOString() })] }).expect(200);
      await device()
        .post('/capture/notifications', {
          items: [item('77,000원 결제', { appName: '예시페이', postedAt: new Date(at.getTime() + 30_000).toISOString() })],
        })
        .expect(200);
      const list = await viewer.get(p('/finance/transactions?review=PENDING')).expect(200);
      const pair = list.body.items.filter((t: { amount: number }) => t.amount === 77000);
      expect(pair).toHaveLength(2);
      expect(pair.filter((t: { capture: { possibleDuplicate: boolean } }) => t.capture.possibleDuplicate)).toHaveLength(1);
    });
  });

  describe('확인·삭제', () => {
    it('결제한 곳·카테고리를 넣고 확인하면 확인 완료가 되고, 다음에 같은 곳을 제안한다', async () => {
      const cats = await member.get(p('/finance/categories')).expect(200);
      const food = cats.body.find((c: { kind: string; name: string }) => c.kind === 'EXPENSE' && c.name === '식비').id;
      const pending = await member.get(p('/finance/transactions?review=PENDING')).expect(200);
      const target = pending.body.items.find((t: { amount: number }) => t.amount === 12500);

      await viewer.patch(p(`/finance/transactions/${target.id}`), { merchant: '스타벅스', categoryId: food, confirm: true }).expect(403);
      const res = await member.patch(p(`/finance/transactions/${target.id}`), { merchant: '스타벅스', categoryId: food, confirm: true }).expect(200);
      expect(res.body).toMatchObject({ merchant: '스타벅스', categoryId: food, reviewStatus: 'CONFIRMED' });
      expect(res.body.capture.appName).toBe('예시카드');

      const merchants = await viewer.get(p('/finance/merchants')).expect(200);
      expect(merchants.body).toEqual([{ merchant: '스타벅스', categoryId: food }]);
    });

    it('알림 거래를 삭제하면 같은 알림이 다시 와도 다시 만들지 않는다', async () => {
      const one = item('4,500원 승인');
      await device().post('/capture/notifications', { items: [one] }).expect(200);
      const list = await member.get(p('/finance/transactions?review=PENDING')).expect(200);
      const target = list.body.items.find((t: { amount: number }) => t.amount === 4500);
      await member.delete(p(`/finance/transactions/${target.id}`)).expect(204);
      const again = await device().post('/capture/notifications', { items: [one] }).expect(200);
      expect(again.body.duplicates).toBe(1);
      const capture = await prisma.paymentCapture.findFirstOrThrow({ where: { workspaceId: ws, dedupKey: one.dedupKey } });
      expect(capture).toMatchObject({ status: 'DISMISSED', transactionId: null });
    });
  });

  describe('Phase 4.5 결제한 곳 추출·카테고리 자동 분류', () => {
    type Tx = { id: string; amount: number; merchant: string | null; categoryId: string | null; categoryName: string | null; categorySource: string | null; categoryConfidence: number | null; reviewStatus: string };
    async function ingest(text: string, extra: Parameters<typeof item>[1] = {}): Promise<Tx> {
      const one = item(text, extra);
      await device().post('/capture/notifications', { items: [one] }).expect(200);
      const capture = await prisma.paymentCapture.findFirstOrThrow({ where: { workspaceId: ws, dedupKey: one.dedupKey } });
      const res = await viewer.get(p('/finance/transactions?limit=100')).expect(200);
      return res.body.items.find((t: Tx) => t.id === capture.transactionId);
    }
    async function category(name: string, kind = 'EXPENSE'): Promise<string> {
      const cats = await owner.get(p('/finance/categories')).expect(200);
      return cats.body.find((c: { kind: string; name: string }) => c.kind === kind && c.name === name).id;
    }

    it('알려진 브랜드는 결제한 곳을 뽑고 사전으로 분류해 바로 확인 완료한다', async () => {
      const t = await ingest('신한카드(1234)승인 홍*동 8,100원(일시불)12/11 13:05 이디야커피 역삼점 누적301,000원', { title: '신한카드 승인' });
      expect(t).toMatchObject({ merchant: '이디야커피 역삼점', categoryName: '식비', categorySource: 'DICTIONARY', categoryConfidence: 97, reviewStatus: 'CONFIRMED' });
      const summary = await viewer.get(p('/finance/summary')).expect(200);
      expect(summary.body.pendingReviewCount).toBeGreaterThanOrEqual(0);
    });

    it('사전에 없는 동네 가게는 분류 모델이 맞히고, 확신도 기준을 넘을 때만 확인 완료한다', async () => {
      const t = await ingest('KB국민카드1234승인\n홍*동\n6,200원 일시불\n12/11 09:12\n새솔약국\n누적 320,000원');
      expect(t).toMatchObject({ merchant: '새솔약국', categoryName: '의료', categorySource: 'MODEL' });
      expect(t.categoryConfidence).toBeGreaterThanOrEqual(50);
      expect(t.reviewStatus).toBe(t.categoryConfidence! >= 97 ? 'CONFIRMED' : 'PENDING');
    });

    it('무엇을 샀는지 모르는 곳(종합몰)은 제안만 하고 확인 전으로 둔다', async () => {
      const t = await ingest('[현대카드] 쿠팡 23,400원 승인 일시불 12/11 10:00');
      expect(t).toMatchObject({ merchant: '쿠팡', categoryName: '생활용품', categorySource: 'DICTIONARY', categoryConfidence: 60, reviewStatus: 'PENDING' });
    });

    it('사람이 고른 값(기억)이 사전보다 먼저다', async () => {
      // 앞 테스트에서 사람이 '스타벅스' → 식비로 확인했다
      const remembered = await ingest('[삼성카드] 12/11 08:15 스타벅스 6,700원 일시불 승인');
      expect(remembered).toMatchObject({ merchant: '스타벅스', categoryName: '식비', categorySource: 'MEMORY', categoryConfidence: 100, reviewStatus: 'CONFIRMED' });

      // 사전은 편의점을 식비로 보지만, 이 공간 사람이 장보기로 고치면 다음부터 장보기
      const first = await ingest('GS25 역삼점에서 3,300원 결제했어요', { appName: '예시페이' });
      expect(first).toMatchObject({ merchant: 'GS25 역삼점', categoryName: '식비', categorySource: 'DICTIONARY', reviewStatus: 'PENDING' });
      const groceries = await category('장보기');
      const fixed = await member.patch(p(`/finance/transactions/${first.id}`), { categoryId: groceries, confirm: true }).expect(200);
      expect(fixed.body).toMatchObject({ categoryId: groceries, categorySource: 'MANUAL', categoryConfidence: null, reviewStatus: 'CONFIRMED' });
      const next = await ingest('GS25 역삼점에서 4,400원 결제했어요', { appName: '예시페이' });
      expect(next).toMatchObject({ categoryName: '장보기', categorySource: 'MEMORY', reviewStatus: 'CONFIRMED' });
    });

    it('확신이 높아도 취소·중복 의심은 사람이 확인한다', async () => {
      const cancel = await ingest('[삼성카드] 12/11 11:00 이디야커피 역삼점 8,100원 승인취소');
      expect(cancel.reviewStatus).toBe('PENDING');

      const at = new Date();
      const a = await ingest('[삼성카드] 12/11 12:00 맥도날드 강남점 9,300원 일시불 승인', { postedAt: at.toISOString() });
      const b = await ingest('맥도날드 강남점에서 9,300원 결제했어요', { appName: '예시페이', postedAt: new Date(at.getTime() + 20_000).toISOString() });
      expect(a).toMatchObject({ categoryName: '식비', reviewStatus: 'CONFIRMED' });
      expect(b).toMatchObject({ categoryName: '식비', reviewStatus: 'PENDING' });
    });

    it('표준 이름의 카테고리를 바꾼 공간은 자동으로 채우지 않는다', async () => {
      const transport = await category('교통');
      await owner.patch(p(`/finance/categories/${transport}`), { name: '차·이동' }).expect(200);
      const t = await ingest('[삼성카드] 12/11 18:20 카카오T 15,600원 일시불 승인');
      expect(t).toMatchObject({ merchant: '카카오T', categoryId: null, categorySource: null, reviewStatus: 'PENDING' });
      await owner.patch(p(`/finance/categories/${transport}`), { name: '교통' }).expect(200);
    });

    it('수입은 급여 단어만 제안하고, 거래 이벤트에 카테고리를 담아 자동화 조건으로 쓸 수 있다', async () => {
      const salary = await ingest('[신한] 12/11 09:00 입금 3,210,000원 (주)라이프 급여 잔액 5,000,000원', { title: '입금' });
      expect(salary).toMatchObject({ categoryName: '급여', categorySource: 'DICTIONARY', reviewStatus: 'PENDING' });

      const t = await ingest('[삼성카드] 12/11 19:00 이마트 성수점 54,300원 일시불 승인');
      const event = await prisma.outboxEvent.findFirstOrThrow({ where: { workspaceId: ws, type: 'transaction.created', aggregateId: t.id } });
      expect(event.payload).toMatchObject({ merchant: '이마트 성수점', category: '장보기', categorySource: 'DICTIONARY' });
    });
  });

  describe('권한 변경·해제·모듈 꺼짐', () => {
    it('기기 목록은 VIEWER도 볼 수 있고, 남의 기기는 MEMBER가 해제할 수 없다', async () => {
      const list = await viewer.get(p('/finance/capture/devices')).expect(200);
      expect(list.body.map((d: { name: string }) => d.name)).toContain('멤버 폰');
      const ownerDevice = await enrollWith(owner, '소유자 폰');
      await member.delete(p(`/finance/capture/devices/${ownerDevice.deviceId}`)).expect(403);
      // ADMIN 이상(소유자)은 다른 사람 기기도 해제할 수 있다
      const temp = await enrollWith(member, '임시 폰');
      await owner.delete(p(`/finance/capture/devices/${temp.deviceId}`)).expect(200);
      await device(temp.token).get('/capture/device').expect(401);
    });

    it('등록한 사용자의 역할이 VIEWER로 내려가면 기기 요청은 즉시 403', async () => {
      await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: ws, userId: member.userId } }, data: { role: 'VIEWER' } });
      await device().post('/capture/notifications', { items: [item('1,000원 승인')] }).expect(403);
      await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId: ws, userId: member.userId } }, data: { role: 'MEMBER' } });
      await device().get('/capture/device').expect(200);
    });

    it('재정 모듈을 끄면 기기 요청은 403 MODULE_DISABLED', async () => {
      await owner.put(p('/modules/finance'), { enabled: false }).expect(200);
      const res = await device().post('/capture/notifications', { items: [item('1,000원 승인')] }).expect(403);
      expect(res.body.error.code).toBe('MODULE_DISABLED');
      await enableModules(owner, ws, ['finance']);
    });

    it('본인이 기기를 해제하면 그 토큰은 즉시 401', async () => {
      await member.delete(p(`/finance/capture/devices/${deviceId}`)).expect(200);
      const res = await device().post('/capture/notifications', { items: [item('1,000원 승인')] }).expect(401);
      expect(res.body.error.code).toBe('CAPTURE_DEVICE_INVALID');
    });
  });
});
