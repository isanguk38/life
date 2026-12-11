import http, { type ClientRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { AUTOMATION_TEMPLATES, type LiveChangeDto } from '@life-os/contracts';
import { OutboxProcessor } from '../src/core/events/outbox.processor';
import { AutomationEngine } from '../src/modules/automation/automation.engine';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { API, Client, createApp, enableModules, PASSWORD, resetDb, sharedWorkspaceWith, signedUp } from './helpers';

/** 테스트 클라이언트(supertest agent)의 쿠키를 Cookie 헤더로 */
function cookieHeader(client: Client): string {
  const jar = (client.agent as unknown as { jar: { getCookies(info: unknown): { toValueString(): string } } }).jar;
  // cookiejar는 supertest(superagent)의 의존성이라 그쪽 경로에서 불러온다
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { CookieAccessInfo } = require(require.resolve('cookiejar', { paths: [require.resolve('superagent')] })) as { CookieAccessInfo: { All: unknown } };
  return jar.getCookies(CookieAccessInfo.All).toValueString();
}

/** SSE 연결을 열고 조건이 맞을 때까지(또는 시간 초과까지) 받은 신호를 모은다 */
function listen(server: Server, client: Client, ws: string, until: (events: LiveChangeDto[]) => boolean, timeoutMs = 6000) {
  const events: LiveChangeDto[] = [];
  const { port } = server.address() as AddressInfo;
  let req: ClientRequest | null = null;
  const done = new Promise<LiveChangeDto[]>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      req?.destroy();
      resolve(events);
    };
    const timer = setTimeout(finish, timeoutMs);
    req = http.get({ host: '127.0.0.1', port, path: `${API}/workspaces/${ws}/live`, headers: { Cookie: cookieHeader(client), Accept: 'text/event-stream' } }, (res) => {
      let buf = '';
      res.on('data', (chunk: Buffer) => {
        buf += chunk.toString();
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const line = buf.slice(0, i).split('\n').find((l) => l.startsWith('data:'));
          buf = buf.slice(i + 2);
          if (!line) continue;
          const ev = JSON.parse(line.slice(5)) as LiveChangeDto | { scope: 'ping' };
          if (ev.scope !== 'ping') events.push(ev as LiveChangeDto);
          if (until(events)) finish();
        }
      });
      res.on('error', () => undefined);
    });
    req.on('error', () => undefined);
  });
  return { done };
}

const ready = () => new Promise((r) => setTimeout(r, 700));

describe('Phase 5 Shared Life', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let outbox: OutboxProcessor;
  let engine: AutomationEngine;
  let server: Server;
  let owner: Client;
  let admin: Client;
  let member: Client;
  let viewer: Client;
  let outsider: Client;
  let ws: string;
  const p = (path: string) => `/workspaces/${ws}${path}`;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    outbox = app.get(OutboxProcessor);
    engine = app.get(AutomationEngine);
    await app.listen(0, '127.0.0.1');
    server = app.getHttpServer() as Server;
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    owner = await signedUp(app, '소유자');
    admin = await signedUp(app, '관리자');
    member = await signedUp(app, '멤버');
    viewer = await signedUp(app, '보기');
    outsider = await signedUp(app, '외부인');
    ws = await sharedWorkspaceWith(owner, [
      { client: admin, role: 'ADMIN' },
      { client: member, role: 'MEMBER' },
      { client: viewer, role: 'VIEWER' },
    ]);
  });

  describe('소유권 이전', () => {
    it('비밀번호를 확인하고 대상은 OWNER, 나는 ADMIN이 된다', async () => {
      await owner.post(p('/ownership'), { userId: member.userId, password: 'wrong-password' }).expect(400);
      await admin.post(p('/ownership'), { userId: member.userId, password: PASSWORD }).expect(403);
      await owner.post(p('/ownership'), { userId: outsider.userId, password: PASSWORD }).expect(404);
      await owner.post(p('/ownership'), { userId: owner.userId, password: PASSWORD }).expect(400);

      const res = await owner.post(p('/ownership'), { userId: member.userId, password: PASSWORD }).expect(200);
      const roles = Object.fromEntries((res.body as { userId: string; role: string }[]).map((m) => [m.userId, m.role]));
      expect(roles[member.userId]).toBe('OWNER');
      expect(roles[owner.userId]).toBe('ADMIN');
      // 역할 변경이 다음 요청부터 바로 반영: 이전 소유자는 공간을 지울 수 없고 새 소유자는 할 수 있다
      await owner.delete(p('')).expect(403);
      expect((await member.get(p('')).expect(200)).body.myRole).toBe('OWNER');
      const audit = await prisma.auditLog.count({ where: { workspaceId: ws, action: 'workspace.ownership_transferred' } });
      expect(audit).toBe(1);
    });

    it('개인 공간은 넘길 수 없다', async () => {
      await owner.post(`/workspaces/${owner.personalWorkspaceId}/ownership`, { userId: member.userId, password: PASSWORD }).expect(409);
    });

    it('동시에 두 사람에게 넘겨도 OWNER는 정확히 1명', async () => {
      const results = await Promise.all([
        owner.post(p('/ownership'), { userId: admin.userId, password: PASSWORD }),
        owner.post(p('/ownership'), { userId: member.userId, password: PASSWORD }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const owners = await prisma.workspaceMember.count({ where: { workspaceId: ws, role: 'OWNER' } });
      expect(owners).toBe(1);
    });
  });

  describe('모듈 공개 범위', () => {
    beforeEach(async () => {
      await enableModules(owner, ws, ['finance', 'tasks', 'automation']);
      await owner.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 9900, occurredOn: '2026-12-01', merchant: '비밀가게' }).expect(201);
    });

    it('관리자만 보게 하면 일반 멤버는 재정 API·검색·활동에서 제외되고, 되돌리면 바로 다시 보인다', async () => {
      await member.patch(p('/modules/finance/visibility'), { minRole: 'ADMIN' }).expect(403);
      await admin.patch(p('/modules/dashboard/visibility'), { minRole: 'ADMIN' }).expect(400);
      await admin.patch(p('/modules/finance/visibility'), { minRole: 'OWNER' }).expect(400);
      const set = await admin.patch(p('/modules/finance/visibility'), { minRole: 'ADMIN' }).expect(200);
      expect(set.body.find((m: { key: string }) => m.key === 'finance')).toMatchObject({ minRole: 'ADMIN', visible: true });

      const denied = await member.get(p('/finance/transactions')).expect(403);
      expect(denied.body.error.code).toBe('MODULE_RESTRICTED');
      await viewer.get(p('/finance/summary?month=2026-12')).expect(403);
      await admin.get(p('/finance/transactions')).expect(200);
      await owner.get(p('/finance/transactions')).expect(200);

      const mods = await member.get(p('/modules')).expect(200);
      expect(mods.body.find((m: { key: string }) => m.key === 'finance')).toMatchObject({ enabled: true, visible: false });
      const search = await member.get(p('/search?q=비밀')).expect(200);
      expect(JSON.stringify(search.body)).not.toContain('비밀가게');
      expect(JSON.stringify((await owner.get(p('/search?q=비밀')).expect(200)).body)).toContain('비밀가게');
      const activity = await member.get(p('/activity?limit=50')).expect(200);
      expect((activity.body.items as { action: string }[]).some((a) => a.action.startsWith('finance.'))).toBe(false);
      const ownerActivity = await owner.get(p('/activity?limit=50')).expect(200);
      expect((ownerActivity.body.items as { action: string }[]).some((a) => a.action.startsWith('finance.'))).toBe(true);

      // 볼 수 없는 모듈로 자동화 규칙을 만들 수 없다 (알림으로 새는 것 방지)
      const rule = AUTOMATION_TEMPLATES.find((t) => t.key === 'food-spending')!;
      const blocked = await member.post(p('/automations'), { name: rule.name, definition: rule.definition }).expect(403);
      expect(blocked.body.error.code).toBe('MODULE_RESTRICTED');
      await admin.post(p('/automations'), { name: rule.name, definition: rule.definition }).expect(201);

      await admin.patch(p('/modules/finance/visibility'), { minRole: 'VIEWER' }).expect(200);
      await member.get(p('/finance/transactions')).expect(200);
    });

    it('보기 전용 제외(MEMBER)면 VIEWER만 막힌다', async () => {
      await owner.patch(p('/modules/tasks/visibility'), { minRole: 'MEMBER' }).expect(200);
      await viewer.get(p('/tasks')).expect(403);
      await member.get(p('/tasks')).expect(200);
    });
  });

  describe('Life QR', () => {
    let itemId: string;
    beforeEach(async () => {
      await enableModules(owner, ws, ['space', 'qr']);
      itemId = (await member.post(p('/items'), { name: '공구함', kind: 'ASSET' }).expect(201)).body.id;
    });

    it('만들기는 같은 대상이면 같은 QR, 멤버는 열고 외부인은 404, 폐기하면 410', async () => {
      await viewer.post(p('/qr'), { targetType: 'item', targetId: itemId }).expect(403);
      const a = await member.post(p('/qr'), { targetType: 'item', targetId: itemId }).expect(201);
      const b = await admin.post(p('/qr'), { targetType: 'item', targetId: itemId }).expect(201);
      expect(b.body.id).toBe(a.body.id);
      expect(a.body.code).toMatch(/^[A-Za-z0-9_-]{16}$/);
      expect(a.body).toMatchObject({ label: '공구함', path: `/q/${a.body.code}`, revoked: false, targetAvailable: true });

      const opened = await viewer.post(`/qr/${a.body.code}/open`).expect(200);
      expect(opened.body).toMatchObject({ workspaceId: ws, targetType: 'item', targetId: itemId, path: `/m/inventory?item=${itemId}` });
      const denied = await outsider.post(`/qr/${a.body.code}/open`).expect(404);
      expect(denied.body.error.code).toBe('QR_NOT_FOUND');
      expect(JSON.stringify(denied.body)).not.toContain(ws);
      await outsider.post('/qr/AAAAAAAAAAAAAAAA/open').expect(404);
      await new Client(app).init().then((anon) => anon.post(`/qr/${a.body.code}/open`).expect(401));

      const listed = await owner.get(p('/qr')).expect(200);
      expect(listed.body[0]).toMatchObject({ openCount: 1 });
      const logs = await prisma.qrAccessLog.groupBy({ by: ['result'], where: { qrCodeId: a.body.id }, _count: { _all: true } });
      expect(Object.fromEntries(logs.map((l) => [l.result, l._count._all]))).toEqual({ opened: 1, denied: 1 });

      await member.delete(p(`/qr/${a.body.id}`)).expect(200);
      const gone = await viewer.post(`/qr/${a.body.code}/open`).expect(410);
      expect(gone.body.error.code).toBe('QR_REVOKED');
      const fresh = await member.post(p('/qr'), { targetType: 'item', targetId: itemId }).expect(201);
      expect(fresh.body.code).not.toBe(a.body.code);
    });

    it('장소 QR은 그 장소의 물건 목록으로, 공개 범위 밖이면 열리지 않는다', async () => {
      const space = (await owner.post(p('/spaces'), { name: '창고' }).expect(201)).body.id;
      const qr = await owner.post(p('/qr'), { targetType: 'space', targetId: space }).expect(201);
      expect((await member.post(`/qr/${qr.body.code}/open`).expect(200)).body.path).toBe(`/m/inventory?space=${space}`);
      await owner.patch(p('/modules/space/visibility'), { minRole: 'ADMIN' }).expect(200);
      const r = await member.post(`/qr/${qr.body.code}/open`).expect(403);
      expect(r.body.error.code).toBe('MODULE_RESTRICTED');
      expect((await member.get(p('/qr')).expect(200)).body).toHaveLength(0);
    });

    it('동시에 만들어도 쓰는 중인 QR은 1개', async () => {
      const results = await Promise.all(Array.from({ length: 5 }, () => member.post(p('/qr'), { targetType: 'item', targetId: itemId })));
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect(await prisma.qrCode.count({ where: { workspaceId: ws, revokedAt: null } })).toBe(1);
    });

    it('다른 공간의 물건으로는 만들 수 없다', async () => {
      await enableModules(outsider, outsider.personalWorkspaceId, ['inventory']);
      const foreign = (await outsider.post(`/workspaces/${outsider.personalWorkspaceId}/items`, { name: '남의 물건', kind: 'ASSET' }).expect(201)).body.id;
      await member.post(p('/qr'), { targetType: 'item', targetId: foreign }).expect(404);
    });
  });

  describe('가족 현황', () => {
    it('멤버별 남은 일·기한 지남·최근 완료를 센다', async () => {
      await enableModules(owner, ws, ['family']);
      await member.post(p('/tasks'), { title: '분리수거', assigneeId: member.userId, dueOn: '2020-01-01' }).expect(201);
      await member.post(p('/tasks'), { title: '빨래', assigneeId: member.userId }).expect(201);
      const done = (await owner.post(p('/tasks'), { title: '청소', assigneeId: owner.userId }).expect(201)).body.id;
      await owner.post(p(`/tasks/${done}/complete`)).expect(200);
      await owner.post(p('/tasks'), { title: '장보기' }).expect(201);

      const res = await viewer.get(p('/family')).expect(200);
      const byId = Object.fromEntries((res.body.members as { userId: string | null }[]).map((m) => [m.userId ?? 'none', m]));
      expect(res.body.tasksEnabled).toBe(true);
      expect(byId[member.userId]).toMatchObject({ openTasks: 2, overdueTasks: 1 });
      expect(byId[owner.userId]).toMatchObject({ openTasks: 0, completedThisWeek: 1 });
      expect(byId['none']).toMatchObject({ openTasks: 1 });
      await outsider.get(p('/family')).expect(403);

      await owner.patch(p('/modules/tasks/visibility'), { minRole: 'ADMIN' }).expect(200);
      const hidden = await member.get(p('/family')).expect(200);
      expect(hidden.body.tasksEnabled).toBe(false);
      expect(hidden.body.members.every((m: { openTasks: number }) => m.openTasks === 0)).toBe(true);
    });
  });

  describe('휴대폰 알림 (Web Push)', () => {
    const sub = (endpoint: string) => ({ endpoint, keys: { p256dh: 'BOr8xVq1uGQ9l2c3d4e5f6g7h8i9j0kLmN', auth: 'aBcDeFgHiJkLmN' }, label: 'Chrome · Android' });

    it('설정 상태, 구독·해제는 본인 것만, 같은 브라우저는 마지막 로그인 사용자로 옮긴다', async () => {
      const cfg = await member.get('/me/push').expect(200);
      if (!cfg.body.enabled) {
        await member.post('/me/push/subscriptions', sub('https://push.example.test/a')).expect(503);
        return;
      }
      expect(cfg.body.publicKey).toEqual(expect.any(String));
      await member.post('/me/push/subscriptions', { ...sub('http://push.example.test/a') }).expect(400);
      const list = await member.post('/me/push/subscriptions', sub('https://push.example.test/a')).expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).not.toHaveProperty('auth');
      expect(list.body[0]).not.toHaveProperty('p256dh');
      // 다른 사람의 구독은 지울 수 없다
      await viewer.delete(`/me/push/subscriptions/${list.body[0].id}`).expect(200);
      expect(await prisma.pushSubscription.count()).toBe(1);
      // 같은 브라우저에서 다른 계정이 켜면 옮겨진다 (행은 1개)
      await viewer.post('/me/push/subscriptions', sub('https://push.example.test/a')).expect(200);
      expect((await member.get('/me/push').expect(200)).body.subscriptions).toHaveLength(0);
      expect(await prisma.pushSubscription.count()).toBe(1);
      await viewer.post('/me/push/subscriptions/remove', { endpoint: 'https://push.example.test/a' }).expect(200);
      expect(await prisma.pushSubscription.count()).toBe(0);
    });

    it('앱 안 알림이 만들어지면 같은 트랜잭션에서 notification.created 이벤트를 남긴다', async () => {
      await enableModules(owner, ws, ['automation']);
      const rule = await owner.post(p('/automations'), {
        name: '공지',
        definition: { trigger: { type: 'manual' }, actions: [{ type: 'notification.create', params: { title: '쓰레기 버리는 날', recipients: 'all' } }] },
      }).expect(201);
      await owner.post(p(`/automations/${rule.body.id}/run`)).expect(200);
      await engine.drain();
      const ev = await prisma.outboxEvent.findFirst({ where: { workspaceId: ws, type: 'notification.created' } });
      expect(ev).not.toBeNull();
      expect((ev!.payload as { userIds: string[] }).userIds.sort()).toEqual([owner.userId, admin.userId, member.userId, viewer.userId].sort());
      await outbox.drain();
      expect(await prisma.outboxEvent.count({ where: { workspaceId: ws, type: 'notification.created', status: 'PROCESSED' } })).toBe(1);
    });
  });

  describe('실시간 동기화 (SSE)', () => {
    it('다른 멤버가 바꾸면 범위 신호가 오고, 볼 수 없는 모듈·남의 알림은 오지 않는다', async () => {
      await enableModules(owner, ws, ['shopping', 'finance']);
      await owner.patch(p('/modules/finance/visibility'), { minRole: 'ADMIN' }).expect(200);
      await outsider.get(p('/live')).expect(403);

      const memberStream = listen(server, member, ws, (e) => e.some((x) => x.scope === 'shopping'));
      const adminStream = listen(server, admin, ws, (e) => e.some((x) => x.scope === 'finance'));
      await ready();
      await owner.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 1000, occurredOn: '2026-12-02' }).expect(201);
      await owner.post(p('/shopping/items'), { name: '우유' }).expect(201);
      const [memberEvents, adminEvents] = await Promise.all([memberStream.done, adminStream.done]);
      expect(memberEvents.some((e) => e.scope === 'shopping' && e.action.startsWith('shopping.'))).toBe(true);
      expect(memberEvents.some((e) => e.scope === 'finance')).toBe(false);
      expect(adminEvents.some((e) => e.scope === 'finance')).toBe(true);
      // 데이터 내용은 보내지 않는다
      expect(JSON.stringify(memberEvents)).not.toContain('우유');
    });

    it('롤백된 변경은 신호가 없다', async () => {
      await enableModules(owner, ws, ['inventory']);
      const stream = listen(server, member, ws, () => false, 2500);
      await ready();
      // 존재하지 않는 장소로 물건 등록 → 404 (트랜잭션 롤백)
      await owner.post(p('/items'), { name: '책상', kind: 'ASSET', spaceId: '00000000-0000-4000-8000-000000000000' }).expect(404);
      const events = await stream.done;
      expect(events.filter((e) => e.scope === 'inventory')).toHaveLength(0);
    });
  });
});
