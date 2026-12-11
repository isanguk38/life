import { INestApplication } from '@nestjs/common';
import { AUTOMATION_RUNS_PER_HOUR, AUTOMATION_TEMPLATES, zonedTimeToUtc } from '@life-os/contracts';
import { OutboxProcessor } from '../src/core/events/outbox.processor';
import { SchedulerService } from '../src/core/scheduler/scheduler.service';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { AutomationEngine } from '../src/modules/automation/automation.engine';
import { Client, createApp, enableModules, resetDb, sharedWorkspaceWith, signedUp } from './helpers';

/**
 * Phase 4 자동화 통합 테스트 (실제 PostgreSQL).
 * 규칙 검증·권한, 이벤트 트리거 → 실행 → 액션, 중복 전달 멱등, 동시 워커, 부분 실패 후 재시도(성공 단계 재실행 없음),
 * 작성자 권한 재확인, 순환 차단, 시간당 한도, 스케줄러 일일 작업·정해진 시간 규칙의 중복 실행 방지, Dry Run, 알림을 검증한다.
 */
describe('Phase 4 automation (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let outbox: OutboxProcessor;
  let engine: AutomationEngine;
  let scheduler: SchedulerService;
  let owner: Client;
  let member: Client;
  let viewer: Client;
  let outsider: Client;
  let ws: string;

  const p = (path: string) => `/workspaces/${ws}${path}`;
  const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10); // Asia/Seoul
  const plusDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
  const template = (key: string) => AUTOMATION_TEMPLATES.find((t) => t.key === key)!.definition;
  /** 이벤트 처리 → 실행 → (액션이 낸 이벤트) 처리를 몇 번 반복 */
  const pump = async (rounds = 3) => {
    for (let i = 0; i < rounds; i++) {
      await outbox.drain();
      await engine.drain();
    }
  };
  const manualNotify = (title: string, recipients: 'all' | 'owner' = 'all') => ({
    trigger: { type: 'manual' },
    actions: [{ type: 'notification.create', params: { recipients, title } }],
  });

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    outbox = app.get(OutboxProcessor);
    engine = app.get(AutomationEngine);
    scheduler = app.get(SchedulerService);
    await resetDb(prisma);
    owner = await signedUp(app, '소유자');
    member = await signedUp(app, '멤버');
    viewer = await signedUp(app, '뷰어');
    outsider = await signedUp(app, '외부인');
    ws = await sharedWorkspaceWith(owner, [
      { client: member, role: 'MEMBER' },
      { client: viewer, role: 'VIEWER' },
    ]);
    await enableModules(owner, ws, ['finance', 'inventory', 'food', 'tasks', 'calendar', 'maintenance', 'subscription']);
  });
  afterAll(async () => {
    await app.close();
  });

  describe('규칙 저장 검증과 권한', () => {
    it('자동화 모듈이 꺼져 있으면 403, 켜면 사용 가능', async () => {
      const res = await member.get(p('/automations')).expect(403);
      expect(res.body.error.code).toBe('MODULE_DISABLED');
      await enableModules(owner, ws, ['automation']);
      await member.get(p('/automations')).expect(200);
    });

    it('VIEWER·다른 공간 사용자는 만들 수 없다', async () => {
      await viewer.post(p('/automations'), { name: 'x', definition: manualNotify('x') }).expect(403);
      await outsider.post(p('/automations'), { name: 'x', definition: manualNotify('x') }).expect(403);
      await outsider.get(p('/automations')).expect(403);
    });

    it('트리거에 없는 필드·맞지 않는 값·모르는 템플릿 변수는 400', async () => {
      const bad = await member
        .post(p('/automations'), {
          name: '잘못된 규칙',
          definition: { trigger: { type: 'event', event: 'inventory.changed' }, condition: { field: 'amount', op: 'gt', value: 1 }, actions: [{ type: 'notification.create', params: { title: 'x' } }] },
        })
        .expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_FAILED');
      await member
        .post(p('/automations'), {
          name: '잘못된 템플릿',
          definition: { trigger: { type: 'event', event: 'inventory.changed' }, actions: [{ type: 'notification.create', params: { title: '{{amount}}' } }] },
        })
        .expect(400);
      await member.post(p('/automations'), { name: '없는 액션', definition: { trigger: { type: 'manual' }, actions: [{ type: 'shell.exec', params: {} }] } }).expect(400);
    });

    it('액션 대상 모듈(장보기)이 꺼져 있으면 409, 켜면 저장된다', async () => {
      const res = await member.post(p('/automations'), { name: '재고 부족 → 장보기', definition: template('low-stock-shopping') }).expect(409);
      expect(res.body.error).toMatchObject({ code: 'MODULE_DISABLED', details: { moduleKey: 'shopping' } });
      await enableModules(owner, ws, ['shopping']);
      const ok = await member.post(p('/automations'), { name: '재고 부족 → 장보기', definition: template('low-stock-shopping') }).expect(201);
      expect(ok.body).toMatchObject({ enabled: true, ownerName: '멤버', version: 0, lastRun: null });
      await member.post(p('/automations'), { name: '재고 부족 → 장보기', definition: template('low-stock-shopping') }).expect(409);
    });

    it('같은 버전으로 동시에 수정하면 한쪽만 성공 (409 VERSION_CONFLICT)', async () => {
      const rule = await member.post(p('/automations'), { name: '동시 수정', definition: manualNotify('a') }).expect(201);
      const [a, b] = await Promise.all([
        member.patch(p(`/automations/${rule.body.id}`), { version: 0, name: '동시 수정 A' }),
        owner.patch(p(`/automations/${rule.body.id}`), { version: 0, name: '동시 수정 B' }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      await member.delete(p(`/automations/${rule.body.id}`)).expect(204);
    });
  });

  describe('이벤트 트리거 → 실행', () => {
    let tissue: string;

    it('재고가 최소 수량 아래로 처음 떨어질 때만 장보기에 한 줄 추가', async () => {
      const item = await member.post(p('/items'), { name: '휴지', kind: 'CONSUMABLE', quantity: 3, unit: '롤', minQuantity: 2 }).expect(201);
      tissue = item.body.id;
      await member.post(p(`/items/${tissue}/movements`), { reason: 'CONSUME', delta: -1 }).expect(201); // 3 → 2 (처음 이하)
      await pump();
      let list = await member.get(p('/shopping/items')).expect(200);
      let rows = list.body.filter((s: { itemId: string; status: string }) => s.itemId === tissue && s.status === 'OPEN');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ name: '휴지', quantity: 1, unit: '롤' });

      await member.post(p(`/items/${tissue}/movements`), { reason: 'CONSUME', delta: -1 }).expect(201); // 2 → 1 (이미 이하)
      await member.post(p(`/items/${tissue}/movements`), { reason: 'STOCK_IN', delta: 5 }).expect(201); // 1 → 6
      await member.post(p(`/items/${tissue}/movements`), { reason: 'CONSUME', delta: -4 }).expect(201); // 6 → 2 (다시 처음 이하)
      await pump();
      list = await member.get(p('/shopping/items')).expect(200);
      rows = list.body.filter((s: { itemId: string; status: string }) => s.itemId === tissue && s.status === 'OPEN');
      expect(rows).toHaveLength(1); // 이미 목록에 있으면 새로 만들지 않음

      const runs = await member.get(p('/automations/runs')).expect(200);
      const mine = runs.body.filter((r: { ruleName: string }) => r.ruleName === '재고 부족 → 장보기');
      expect(mine).toHaveLength(2);
      expect(mine.every((r: { status: string }) => r.status === 'SUCCEEDED')).toBe(true);
      const detail = await member.get(p(`/automations/runs/${mine[0].id}`)).expect(200);
      expect(detail.body.steps[0]).toMatchObject({ actionType: 'shopping.add_item', status: 'SUCCEEDED', result: { skipped: 'already_on_list' } });
      expect(detail.body.context).toMatchObject({ itemName: '휴지', quantityAfter: 2, crossedBelowMin: true });
    });

    it('같은 이벤트가 다시 전달돼도 실행은 1번 ((rule, trigger_key) unique)', async () => {
      const event = await prisma.outboxEvent.findFirstOrThrow({
        where: { workspaceId: ws, type: 'inventory.changed', aggregateId: tissue },
        orderBy: { occurredAt: 'asc' },
        skip: 1, // 처음 이하가 된 소비 이벤트
      });
      const before = await prisma.automationRun.count({ where: { workspaceId: ws } });
      // processed_events 기록이 없어져 Consumer가 다시 받더라도
      await prisma.processedEvent.deleteMany({ where: { eventId: event.id, consumer: 'automation.trigger' } });
      await prisma.outboxEvent.update({ where: { id: event.id }, data: { status: 'PENDING', nextAttemptAt: new Date() } });
      await pump();
      expect(await prisma.automationRun.count({ where: { workspaceId: ws } })).toBe(before);
    });
  });

  describe('실행기 안전장치', () => {
    it('워커 3개가 동시에 실행해도 실행마다 한 번 (알림 중복 없음)', async () => {
      const rule = await member.post(p('/automations'), { name: '동시 실행', definition: manualNotify('동시 실행 알림') }).expect(201);
      for (let i = 0; i < 8; i++) await member.post(p(`/automations/${rule.body.id}/run`)).expect(200);
      await Promise.all([engine.drain(), engine.drain(), engine.drain()]);
      const runs = await prisma.automationRun.findMany({ where: { ruleId: rule.body.id } });
      expect(runs).toHaveLength(8);
      expect(runs.every((r) => r.status === 'SUCCEEDED')).toBe(true);
      // 이 공간 멤버 3명(소유자·멤버·뷰어) → 8 × 3
      expect(await prisma.notification.count({ where: { workspaceId: ws, title: '동시 실행 알림' } })).toBe(8 * 3);
    });

    it('부분 실패: 실패한 단계만 다시 시도하고 성공한 단계는 다시 실행하지 않는다', async () => {
      const rule = await member
        .post(p('/automations'), {
          name: '부분 실패',
          definition: {
            trigger: { type: 'manual' },
            actions: [
              { type: 'notification.create', params: { recipients: 'owner', title: '부분 실패 알림' } },
              { type: 'tasks.create_task', params: { title: '부분 실패 할 일', dueInDays: 1 } },
            ],
          },
        })
        .expect(201);
      await owner.put(p('/modules/tasks'), { enabled: false }).expect(200);
      const run = await member.post(p(`/automations/${rule.body.id}/run`)).expect(200);
      await engine.drain();
      let detail = await member.get(p(`/automations/runs/${run.body.id}`)).expect(200);
      expect(detail.body.status).toBe('FAILED'); // 모듈 꺼짐은 재시도해도 안 되므로 바로 실패
      expect(detail.body.steps.map((s: { status: string }) => s.status)).toEqual(['SUCCEEDED', 'FAILED']);
      expect(detail.body.steps[1].error).toContain('할 일 모듈이 꺼져');

      await owner.put(p('/modules/tasks'), { enabled: true }).expect(200);
      await viewer.post(p(`/automations/runs/${run.body.id}/retry`)).expect(403);
      await member.post(p(`/automations/runs/${run.body.id}/retry`)).expect(200);
      await engine.drain();
      detail = await member.get(p(`/automations/runs/${run.body.id}`)).expect(200);
      expect(detail.body.status).toBe('SUCCEEDED');
      expect(await prisma.notification.count({ where: { workspaceId: ws, title: '부분 실패 알림' } })).toBe(1);
      const tasks = await prisma.task.findMany({ where: { workspaceId: ws, title: '부분 실패 할 일' } });
      expect(tasks).toHaveLength(1);
      expect(tasks[0]!.dueOn!.toISOString().slice(0, 10)).toBe(plusDays(today(), 1));
      const retryAgain = await member.post(p(`/automations/runs/${run.body.id}/retry`)).expect(409);
      expect(retryAgain.body.error.code).toBe('AUTOMATION_RUN_NOT_RETRYABLE');
    });

    it('규칙 작성자가 VIEWER로 바뀌면 실행 직전에 건너뛴다 (권한 재확인)', async () => {
      const rule = await member.post(p('/automations'), { name: '권한 재확인', definition: manualNotify('권한 재확인 알림') }).expect(201);
      const run = await owner.post(p(`/automations/${rule.body.id}/run`)).expect(200);
      await owner.patch(p(`/members/${member.userId}`), { role: 'VIEWER' }).expect(200);
      await engine.drain();
      const detail = await owner.get(p(`/automations/runs/${run.body.id}`)).expect(200);
      expect(detail.body).toMatchObject({ status: 'SKIPPED', skipReason: 'owner_forbidden' });
      expect(await prisma.notification.count({ where: { workspaceId: ws, title: '권한 재확인 알림' } })).toBe(0);
      await owner.patch(p(`/members/${member.userId}`), { role: 'MEMBER' }).expect(200);
    });

    it('자동화가 만든 이벤트로 같은 규칙이 다시 돌면 멈춘다 (순환 차단)', async () => {
      const rule = await member
        .post(p('/automations'), {
          name: '할 일 후속',
          definition: { trigger: { type: 'event', event: 'task.created' }, condition: { field: 'title', op: 'contains', value: '순환' }, actions: [{ type: 'tasks.create_task', params: { title: '{{title}} 후속' } }] },
        })
        .expect(201);
      await member.post(p('/tasks'), { title: '순환 테스트' }).expect(201);
      await pump(5);
      const tasks = await prisma.task.findMany({ where: { workspaceId: ws, title: { startsWith: '순환 테스트' } }, orderBy: { createdAt: 'asc' } });
      expect(tasks.map((t) => t.title)).toEqual(['순환 테스트', '순환 테스트 후속']);
      const runs = await prisma.automationRun.findMany({ where: { ruleId: rule.body.id }, orderBy: { createdAt: 'asc' } });
      expect(runs.map((r) => r.status)).toEqual(['SUCCEEDED', 'SKIPPED']);
      expect(runs[1]!.skipReason).toBe('loop_detected');
      await member.patch(p(`/automations/${rule.body.id}`), { version: 0, enabled: false }).expect(200);
    });

    it(`규칙당 1시간에 ${AUTOMATION_RUNS_PER_HOUR}번을 넘으면 건너뛴다`, async () => {
      const rule = await member.post(p('/automations'), { name: '한도', definition: manualNotify('한도 알림') }).expect(201);
      await prisma.automationRun.createMany({
        data: Array.from({ length: AUTOMATION_RUNS_PER_HOUR }, (_, i) => ({
          workspaceId: ws,
          ruleId: rule.body.id,
          ruleName: '한도',
          triggerType: 'MANUAL' as const,
          triggerKey: `manual:seed-${i}`,
          context: {},
          status: 'SUCCEEDED' as const,
        })),
      });
      const run = await member.post(p(`/automations/${rule.body.id}/run`)).expect(200);
      expect(run.body).toMatchObject({ status: 'SKIPPED', skipReason: 'rate_limited' });
    });

    it('이벤트 규칙은 직접 실행할 수 없다', async () => {
      const rules = await member.get(p('/automations')).expect(200);
      const eventRule = rules.body.find((r: { name: string }) => r.name === '재고 부족 → 장보기');
      const res = await member.post(p(`/automations/${eventRule.id}/run`)).expect(400);
      expect(res.body.error.code).toBe('AUTOMATION_NOT_MANUAL');
    });
  });

  describe('스케줄러', () => {
    it('일일 작업은 확인이 동시에 겹쳐도 Workspace당 하루 한 번 → 소비기한·결제일·유지보수 규칙 실행', async () => {
      const d = today();
      await member.post(p('/automations'), { name: '소비기한 알림', definition: template('food-expiring') }).expect(201);
      await member.post(p('/automations'), { name: '결제 알림', definition: template('subscription-due') }).expect(201);
      await member.post(p('/automations'), { name: '유지보수 할 일', definition: template('maintenance-due-task') }).expect(201);
      await member.post(p('/food/batches'), { name: '두부', unit: '모', quantity: 1, storage: 'FRIDGE', expiresOn: plusDays(d, 3) }).expect(201);
      await member.post(p('/subscriptions'), { name: '영상', merchant: '영상', amount: 13900, billingDay: Number(plusDays(d, 1).slice(8, 10)) }).expect(201);
      await member.post(p('/maintenance'), { name: '보일러 점검', intervalUnit: 'MONTH', intervalCount: 6, nextDueOn: d }).expect(201);

      const morning = zonedTimeToUtc(d, '08:00', 'Asia/Seoul');
      const early = zonedTimeToUtc(d, '05:00', 'Asia/Seoul');
      expect((await scheduler.tick(early)).dailyRuns).toBe(0); // 현지 7시 전에는 돌지 않음
      const results = await Promise.all([scheduler.tick(morning), scheduler.tick(morning), scheduler.tick(morning)]);
      expect(results.reduce((s, r) => s + r.dailyRuns, 0)).toBe(3); // 일일 작업 3종 × 한 번
      expect((await scheduler.tick(morning)).dailyRuns).toBe(0);
      expect(await prisma.outboxEvent.count({ where: { workspaceId: ws, type: 'food.expiring' } })).toBe(1);

      await pump();
      const notes = await member.get(p('/notifications')).expect(200);
      const titles = notes.body.items.map((n: { title: string }) => n.title);
      expect(titles).toContain('두부 소비기한이 3일 남았어요');
      expect(titles).toContain('내일 영상 결제 (13,900원)');
      const food = notes.body.items.find((n: { title: string }) => n.title.startsWith('두부'));
      expect(food).toMatchObject({ body: `${plusDays(d, 3)}까지 · 냉장`, link: '/m/food', readAt: null });
      const task = await prisma.task.findFirst({ where: { workspaceId: ws, title: '보일러 점검' } });
      expect(task).toMatchObject({ assigneeId: member.userId, createdById: member.userId });
    });

    it('정해진 시간 규칙: 동시에 확인해도 회차당 한 번, 다음 실행 시각으로 넘어간다', async () => {
      const rule = await member
        .post(p('/automations'), {
          name: '매일 점검',
          definition: { trigger: { type: 'schedule', schedule: { frequency: 'daily', time: '09:00' } }, actions: [{ type: 'notification.create', params: { recipients: 'owner', title: '{{today}} 점검' } }] },
        })
        .expect(201);
      expect(new Date(rule.body.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      const slot = new Date(Date.now() - 60_000);
      await prisma.automationRule.update({ where: { id: rule.body.id }, data: { nextRunAt: slot } });
      const created = await Promise.all([engine.runDueSchedules(), engine.runDueSchedules(), engine.runDueSchedules()]);
      expect(created.reduce((s, n) => s + n, 0)).toBe(1);
      const runs = await prisma.automationRun.findMany({ where: { ruleId: rule.body.id } });
      expect(runs).toHaveLength(1);
      expect(runs[0]!.triggerKey).toBe(`schedule:${slot.toISOString()}`);
      const after = await prisma.automationRule.findUniqueOrThrow({ where: { id: rule.body.id } });
      expect(after.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
      await engine.drain();
      expect(await prisma.notification.count({ where: { userId: member.userId, title: { endsWith: ' 점검' } } })).toBe(1);
    });
  });

  describe('Dry Run', () => {
    it('조건 결과와 실행될 액션을 돌려주고 아무것도 바꾸지 않는다', async () => {
      const counts = async () =>
        Promise.all([prisma.automationRun.count(), prisma.notification.count(), prisma.shoppingItem.count(), prisma.task.count(), prisma.outboxEvent.count()]);
      const before = await counts();
      const recent = await member.post(p('/automations/dry-run'), { definition: template('low-stock-shopping') }).expect(200);
      expect(recent.body).toMatchObject({ source: 'event', matched: expect.any(Boolean) });
      expect(recent.body.actions[0]).toMatchObject({ type: 'shopping.add_item', available: true });

      const sample = await member.post(p('/automations/dry-run'), { definition: template('big-expense') }).expect(200);
      expect(sample.body).toMatchObject({ source: 'sample', matched: true });
      expect(sample.body.actions[0].params.title).toBe('큰 지출: 이마트 성수점 120,000원');
      expect(await counts()).toEqual(before);
      await viewer.post(p('/automations/dry-run'), { definition: template('big-expense') }).expect(403);
    });
  });

  describe('알림', () => {
    it('자기 알림만 보고, 읽음·모두 읽음 처리', async () => {
      const mine = await member.get(p('/notifications')).expect(200);
      expect(mine.body.unreadCount).toBeGreaterThan(0);
      const other = await prisma.notification.findFirstOrThrow({ where: { workspaceId: ws, userId: owner.userId } });
      await member.post(p(`/notifications/${other.id}/read`)).expect(404);
      const first = mine.body.items[0];
      await member.post(p(`/notifications/${first.id}/read`)).expect(204);
      const unread = await member.get(p('/notifications?unread=true')).expect(200);
      expect(unread.body.items.map((n: { id: string }) => n.id)).not.toContain(first.id);
      expect(unread.body.unreadCount).toBe(mine.body.unreadCount - 1);
      const all = await member.post(p('/notifications/read-all')).expect(200);
      expect(all.body.updated).toBe(mine.body.unreadCount - 1);
      expect((await member.get(p('/notifications')).expect(200)).body.unreadCount).toBe(0);
      expect((await owner.get(p('/notifications')).expect(200)).body.unreadCount).toBeGreaterThan(0);
      await outsider.get(p('/notifications')).expect(403);
    });
  });
});
