import { INestApplication } from '@nestjs/common';
import { OUTBOX_MAX_ATTEMPTS } from '@life-os/contracts';
import { OutboxProcessor } from '../src/core/events/outbox.processor';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { Client, createApp, enableModules, resetDb, sharedWorkspaceWith, signedUp } from './helpers';

/**
 * Phase 3 Connected Life 통합 테스트 (실제 PostgreSQL).
 * Outbox(같은 트랜잭션 기록·멱등 Consumer·재시도·DEAD·동시 워커), Life Graph(연결·정리·권한),
 * 할 일(반복·동시 완료), 일정(반복 펼치기·모듈 날짜 모으기), 유지보수(version 동시 완료·비용 → 지출),
 * 구독(거래 이벤트로 결제 자동 연결·해제), 통합 검색을 검증한다.
 */
describe('Phase 3 connected life (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let outbox: OutboxProcessor;
  let owner: Client;
  let member: Client;
  let viewer: Client;
  let outsider: Client;
  let ws: string;

  const p = (path: string) => `/workspaces/${ws}${path}`;
  const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10); // 기본 시간대 Asia/Seoul
  const plusDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    outbox = app.get(OutboxProcessor);
    await resetDb(prisma);
    owner = await signedUp(app, '소유자');
    member = await signedUp(app, '멤버');
    viewer = await signedUp(app, '뷰어');
    outsider = await signedUp(app, '외부인');
    ws = await sharedWorkspaceWith(owner, [
      { client: member, role: 'MEMBER' },
      { client: viewer, role: 'VIEWER' },
    ]);
    await enableModules(owner, ws, ['finance', 'inventory', 'tasks', 'calendar', 'maintenance', 'subscription']);
  });
  afterAll(async () => {
    await app.close();
  });

  describe('할 일', () => {
    it('VIEWER는 만들 수 없고, 멤버가 아닌 담당자는 거부한다', async () => {
      await viewer.post(p('/tasks'), { title: '청소' }).expect(403);
      const bad = await member.post(p('/tasks'), { title: '청소', assigneeId: outsider.userId }).expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_FAILED');
      const ok = await member.post(p('/tasks'), { title: '청소', assigneeId: owner.userId }).expect(201);
      expect(ok.body.assigneeName).toBe('소유자');
    });

    it('반복 할 일을 동시에 5번 완료해도 완료 1번, 다음 할 일 1개', async () => {
      const due = today();
      const t = await member.post(p('/tasks'), { title: '분리수거', dueOn: due, recurrence: 'WEEKLY' }).expect(201);
      const results = await Promise.all([owner, member, owner, member, owner].map((c) => c.post(p(`/tasks/${t.body.id}/complete`))));
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(results.filter((r) => !r.body.alreadyDone)).toHaveLength(1);
      const nexts = await prisma.task.findMany({ where: { previousId: t.body.id } });
      expect(nexts).toHaveLength(1);
      expect(nexts[0]!.dueOn!.toISOString().slice(0, 10)).toBe(plusDays(due, 7));
      const open = await member.get(p('/tasks?view=open')).expect(200);
      expect(open.body.filter((x: { title: string }) => x.title === '분리수거')).toHaveLength(1);
      const events = await prisma.outboxEvent.count({ where: { workspaceId: ws, type: 'task.completed', aggregateId: t.body.id } });
      expect(events).toBe(1);
    });

    it('완료 취소와 삭제', async () => {
      const t = await member.post(p('/tasks'), { title: '장 보기' }).expect(201);
      await member.post(p(`/tasks/${t.body.id}/complete`)).expect(200);
      const re = await member.post(p(`/tasks/${t.body.id}/reopen`)).expect(200);
      expect(re.body.status).toBe('OPEN');
      await member.delete(p(`/tasks/${t.body.id}`)).expect(204);
      await member.post(p(`/tasks/${t.body.id}/complete`)).expect(404);
    });

    it('검증에 실패한 요청은 이벤트를 남기지 않는다 (같은 트랜잭션)', async () => {
      const before = await prisma.outboxEvent.count({ where: { workspaceId: ws } });
      await member.post(p('/tasks'), { title: 'x', assigneeId: outsider.userId }).expect(400);
      expect(await prisma.outboxEvent.count({ where: { workspaceId: ws } })).toBe(before);
    });
  });

  describe('일정', () => {
    it('매주 반복 일정을 구간에서 펼치고, 할 일 마감·유지보수·구독 결제를 함께 보여준다', async () => {
      const start = today();
      await member.post(p('/calendar/events'), { title: '요가', startsOn: start, startTime: '19:00', endTime: '20:00', recurrence: 'WEEKLY' }).expect(201);
      await member.post(p('/tasks'), { title: '세금 내기', dueOn: plusDays(start, 3) }).expect(201);
      await member.post(p('/maintenance'), { name: '정수기 필터', intervalUnit: 'MONTH', intervalCount: 3, nextDueOn: plusDays(start, 5) }).expect(201);
      const day = Number(plusDays(start, 2).slice(8, 10));
      await member.post(p('/subscriptions'), { name: '음악', amount: 10900, billingDay: day }).expect(201);

      const res = await member.get(p(`/calendar/agenda?from=${start}&to=${plusDays(start, 20)}`)).expect(200);
      const yoga = res.body.filter((e: { title: string }) => e.title === '요가');
      expect(yoga.map((e: { startsOn: string }) => e.startsOn)).toEqual([start, plusDays(start, 7), plusDays(start, 14)]);
      const sources = new Set(res.body.map((e: { source: string }) => e.source));
      expect([...sources].sort()).toEqual(['event', 'maintenance', 'subscription', 'task']);
    });

    it('조회 구간은 62일까지, 끝이 시작보다 빠른 일정은 거부', async () => {
      await member.get(p(`/calendar/agenda?from=2026-01-01&to=2026-06-01`)).expect(400);
      await member.post(p('/calendar/events'), { title: 'x', startsOn: '2026-12-11', endsOn: '2026-12-10' }).expect(400);
    });

    it('끈 모듈의 날짜는 일정에 나오지 않는다', async () => {
      await owner.put(p('/modules/subscription'), { enabled: false }).expect(200);
      const start = today();
      const res = await member.get(p(`/calendar/agenda?from=${start}&to=${plusDays(start, 20)}`)).expect(200);
      expect(res.body.some((e: { source: string }) => e.source === 'subscription')).toBe(false);
      await owner.put(p('/modules/subscription'), { enabled: true }).expect(200);
    });
  });

  describe('유지보수', () => {
    it('같은 version으로 동시에 완료하면 1번만 반영되고 나머지는 409', async () => {
      const r = await member.post(p('/maintenance'), { name: '에어컨 청소', intervalUnit: 'MONTH', intervalCount: 1, basis: 'FIXED', nextDueOn: today() }).expect(201);
      const results = await Promise.all([owner, member, owner, member].map((c) => c.post(p(`/maintenance/${r.body.id}/complete`), { version: r.body.version })));
      expect(results.filter((x) => x.status === 200)).toHaveLength(1);
      expect(results.filter((x) => x.status === 409).every((x) => x.body.error.code === 'VERSION_CONFLICT')).toBe(true);
      expect(await prisma.maintenanceHistory.count({ where: { ruleId: r.body.id } })).toBe(1);
      const done = results.find((x) => x.status === 200)!;
      expect(done.body.nextDueOn > today()).toBe(true);
    });

    it('비용을 넣으면 재정 지출(출처 유지보수)이 생기고 재정 화면에서는 수정할 수 없다', async () => {
      const r = await member.post(p('/maintenance'), { name: '보일러 점검', intervalUnit: 'YEAR', intervalCount: 1 }).expect(201);
      const done = await member.post(p(`/maintenance/${r.body.id}/complete`), { version: r.body.version, cost: 55000, note: '기사 방문' }).expect(200);
      expect(done.body.lastDoneOn).toBe(today());
      const hist = await member.get(p(`/maintenance/${r.body.id}/history`)).expect(200);
      expect(hist.body[0]).toMatchObject({ cost: 55000, note: '기사 방문' });
      const txId = hist.body[0].transactionId as string;
      const tx = await prisma.transaction.findUniqueOrThrow({ where: { id: txId } });
      expect(tx.sourceType).toBe('maintenance');
      expect(Number(tx.amount)).toBe(55000);
      const blocked = await member.patch(p(`/finance/transactions/${txId}`), { amount: 1 }).expect(409);
      expect(blocked.body.error.message).toContain('유지보수');
    });

    it('VIEWER는 완료할 수 없다', async () => {
      const list = await viewer.get(p('/maintenance')).expect(200);
      await viewer.post(p(`/maintenance/${list.body[0].id}/complete`), { version: list.body[0].version }).expect(403);
    });
  });

  describe('구독 결제 자동 연결 (도메인 이벤트)', () => {
    let subId: string;
    let txId: string;

    it('결제한 곳·금액이 맞는 지출이 생기면 Consumer가 결제로 연결한다', async () => {
      await outbox.drain();
      const s = await member.post(p('/subscriptions'), { name: '넷플릭스', merchant: 'NETFLIX', amount: 17000, billingDay: 5 }).expect(201);
      subId = s.body.id;
      const t = await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 17000, occurredOn: today(), merchant: 'Netflix' }).expect(201);
      txId = t.body.id;
      // Outbox에 같은 트랜잭션으로 기록됨, 아직 처리 전
      expect(await prisma.subscriptionPayment.count({ where: { subscriptionId: subId } })).toBe(0);
      expect(await outbox.drain()).toBeGreaterThan(0);
      const pays = await member.get(p(`/subscriptions/${subId}/payments`)).expect(200);
      expect(pays.body).toHaveLength(1);
      expect(pays.body[0]).toMatchObject({ transactionId: txId, amount: 17000 });
      const links = await member.get(p(`/links?type=transaction&id=${txId}`)).expect(200);
      expect(links.body).toHaveLength(1);
      expect(links.body[0]).toMatchObject({ relation: 'pays', automatic: true, other: { type: 'subscription', id: subId, title: '넷플릭스' } });
      const list = await member.get(p('/subscriptions')).expect(200);
      expect(list.body.find((x: { id: string }) => x.id === subId).lastPaidAmount).toBe(17000);
    });

    it('같은 이벤트가 다시 전달돼도 결제는 1건 (Consumer 멱등)', async () => {
      await prisma.outboxEvent.updateMany({ where: { workspaceId: ws, aggregateId: txId }, data: { status: 'PENDING', nextAttemptAt: new Date() } });
      await outbox.drain();
      expect(await prisma.subscriptionPayment.count({ where: { subscriptionId: subId } })).toBe(1);
      expect(await prisma.entityLink.count({ where: { workspaceId: ws, sourceId: txId } })).toBe(1);
    });

    it('금액을 크게 바꾸면 연결이 풀리고, 되돌리면 다시 연결된다', async () => {
      await member.patch(p(`/finance/transactions/${txId}`), { amount: 40000 }).expect(200);
      await outbox.drain();
      expect(await prisma.subscriptionPayment.count({ where: { transactionId: txId } })).toBe(0);
      expect(await prisma.entityLink.count({ where: { workspaceId: ws, sourceId: txId } })).toBe(0);
      await member.patch(p(`/finance/transactions/${txId}`), { amount: 17500 }).expect(200);
      await outbox.drain();
      const pay = await prisma.subscriptionPayment.findUniqueOrThrow({ where: { transactionId: txId } });
      expect(Number(pay.amount)).toBe(17500);
    });

    it('거래를 지우면 결제 기록과 연결이 정리된다', async () => {
      await member.delete(p(`/finance/transactions/${txId}`)).expect(204);
      await outbox.drain();
      expect(await prisma.subscriptionPayment.count({ where: { transactionId: txId } })).toBe(0);
      expect(await prisma.entityLink.count({ where: { workspaceId: ws, OR: [{ sourceId: txId }, { targetId: txId }] } })).toBe(0);
    });

    it('반복 지출을 정기결제 후보로 찾는다', async () => {
      const t = today();
      const lastMonth = new Date(Date.parse(t) - 31 * 86_400_000).toISOString().slice(0, 10);
      for (const d of [t, lastMonth]) await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 14900, occurredOn: d, merchant: '유튜브' }).expect(201);
      const s = await member.get(p('/subscriptions/suggestions')).expect(200);
      expect(s.body.map((x: { merchant: string }) => x.merchant)).toContain('유튜브');
      expect(s.body.map((x: { merchant: string }) => x.merchant)).not.toContain('NETFLIX');
    });

    it('요약: 월 환산 합계와 2주 안 결제 예정', async () => {
      await member.post(p('/subscriptions'), { name: '클라우드', amount: 120000, cycle: 'YEARLY', billingDay: 1, billingMonth: 1 }).expect(201);
      const sum = await member.get(p('/subscriptions/summary')).expect(200);
      expect(sum.body.activeCount).toBeGreaterThanOrEqual(3);
      expect(sum.body.monthlyTotal).toBeGreaterThanOrEqual(17000 + 10000 + 10900);
    });
  });

  describe('Life Graph 연결', () => {
    let taskId: string;
    let itemId: string;

    beforeAll(async () => {
      taskId = (await member.post(p('/tasks'), { title: '청소기 필터 교체' }).expect(201)).body.id;
      itemId = (await member.post(p('/items'), { name: '무선 청소기', kind: 'ASSET' }).expect(201)).body.id;
    });

    it('할 일 ↔ 물건을 연결하고, 반대 방향으로 다시 만들어도 1개', async () => {
      const a = await member.post(p('/links'), { source: { type: 'task', id: taskId }, target: { type: 'item', id: itemId } }).expect(201);
      expect(a.body).toHaveLength(1);
      expect(a.body[0]).toMatchObject({ relation: 'related', automatic: false, other: { type: 'item', title: '무선 청소기', available: true } });
      await member.post(p('/links'), { source: { type: 'item', id: itemId }, target: { type: 'task', id: taskId } }).expect(201);
      const fromItem = await member.get(p(`/links?type=item&id=${itemId}`)).expect(200);
      expect(fromItem.body).toHaveLength(1);
      expect(fromItem.body[0].other).toMatchObject({ type: 'task', title: '청소기 필터 교체' });
    });

    it('VIEWER는 연결할 수 없고, 다른 공간의 엔티티와는 연결할 수 없다', async () => {
      await viewer.post(p('/links'), { source: { type: 'task', id: taskId }, target: { type: 'item', id: itemId } }).expect(403);
      await enableModules(outsider, outsider.personalWorkspaceId, ['tasks']);
      const ft = await outsider.post(`/workspaces/${outsider.personalWorkspaceId}/tasks`, { title: '남의 할 일' }).expect(201);
      await member.post(p('/links'), { source: { type: 'task', id: ft.body.id }, target: { type: 'item', id: itemId } }).expect(404);
      await outsider.get(p(`/links?type=task&id=${taskId}`)).expect(403);
    });

    it('꺼진 모듈의 엔티티는 제목 없이 표시되고, 물건을 지우면 연결이 정리된다', async () => {
      await owner.put(p('/modules/inventory'), { enabled: false }).expect(200);
      const hidden = await member.get(p(`/links?type=task&id=${taskId}`)).expect(200);
      expect(hidden.body[0].other).toMatchObject({ type: 'item', available: false });
      expect(hidden.body[0].other.title).not.toContain('청소기');
      await owner.put(p('/modules/inventory'), { enabled: true }).expect(200);

      await member.delete(p(`/items/${itemId}`)).expect(204);
      await outbox.drain();
      const after = await member.get(p(`/links?type=task&id=${taskId}`)).expect(200);
      expect(after.body).toHaveLength(0);
    });

    it('자동 연결(구독 결제)은 직접 해제할 수 없다', async () => {
      const s = await member.post(p('/subscriptions'), { name: '왓챠', merchant: '왓챠', amount: 7900, billingDay: 9 }).expect(201);
      const t = await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 7900, occurredOn: today(), merchant: '왓챠' }).expect(201);
      await outbox.drain();
      const links = await member.get(p(`/links?type=subscription&id=${s.body.id}`)).expect(200);
      expect(links.body[0].other.id).toBe(t.body.id);
      await member.delete(p(`/links/${links.body[0].id}`)).expect(400);
    });
  });

  describe('통합 검색', () => {
    it('켜진 모듈 전체에서 찾고, 끈 모듈은 제외한다', async () => {
      const res = await member.get(p(`/search?q=${encodeURIComponent('청소')}`)).expect(200);
      const types = new Set(res.body.hits.map((h: { type: string }) => h.type));
      expect(types.has('task')).toBe(true);
      expect(types.has('maintenance_rule')).toBe(true);
      await owner.put(p('/modules/tasks'), { enabled: false }).expect(200);
      const res2 = await member.get(p(`/search?q=${encodeURIComponent('청소')}`)).expect(200);
      expect(res2.body.hits.some((h: { type: string }) => h.type === 'task')).toBe(false);
      await owner.put(p('/modules/tasks'), { enabled: true }).expect(200);
    });

    it('다른 공간 사용자는 검색할 수 없다', async () => {
      await outsider.get(p('/search?q=a')).expect(403);
    });
  });

  describe('Outbox 처리', () => {
    it('Consumer가 실패하면 백오프로 재시도하고, 한도를 넘으면 DEAD → 관리자가 다시 시도', async () => {
      let fail = true;
      let handled = 0;
      outbox.register({
        name: 'test.flaky',
        handles: ['task.created'],
        handle: async (_tx, event) => {
          if ((event.payload as { title: string }).title !== 'FLAKY') return;
          if (fail) throw new Error('일시적 오류');
          handled++;
        },
      });
      await outbox.drain();
      const t = await member.post(p('/tasks'), { title: 'FLAKY' }).expect(201);
      await outbox.drain();
      let ev = await prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: t.body.id, type: 'task.created' } });
      expect(ev).toMatchObject({ status: 'PENDING', attempts: 1, lastError: '일시적 오류' });
      expect(ev.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
      // 같은 이벤트의 다른 Consumer(graph 등)는 영향 없음. 한도 직전으로 당겨 DEAD 만들기
      await prisma.outboxEvent.update({ where: { id: ev.id }, data: { attempts: OUTBOX_MAX_ATTEMPTS - 1, nextAttemptAt: new Date() } });
      await outbox.drain();
      ev = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: ev.id } });
      expect(ev.status).toBe('DEAD');

      await member.get(p('/events/stats')).expect(403);
      const stats = await owner.get(p('/events/stats')).expect(200);
      expect(stats.body.dead).toBeGreaterThanOrEqual(1);
      expect(stats.body.recentDead[0].id).toBe(ev.id);

      fail = false;
      await owner.post(p(`/events/${ev.id}/retry`)).expect(204);
      await outbox.drain();
      ev = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: ev.id } });
      expect(ev.status).toBe('PROCESSED');
      expect(handled).toBe(1);
      await owner.post(p(`/events/${ev.id}/retry`)).expect(404);
    });

    it('워커 3개가 동시에 처리해도 이벤트마다 Consumer는 정확히 1번 실행된다 (SKIP LOCKED + processed_events)', async () => {
      const seen = new Map<string, number>();
      outbox.register({
        name: 'test.counter',
        handles: ['task.created'],
        handle: async (_tx, event) => {
          seen.set(event.id, (seen.get(event.id) ?? 0) + 1);
        },
      });
      await outbox.drain();
      seen.clear();
      for (let i = 0; i < 30; i++) await member.post(p('/tasks'), { title: `동시 ${i}` }).expect(201);
      await Promise.all([outbox.drain(), outbox.drain(), outbox.drain()]);
      expect(seen.size).toBe(30);
      expect([...seen.values()].every((n) => n === 1)).toBe(true);
      const pending = await prisma.outboxEvent.count({ where: { workspaceId: ws, status: { in: ['PENDING', 'PROCESSING'] } } });
      expect(pending).toBe(0);
    });
  });
});
