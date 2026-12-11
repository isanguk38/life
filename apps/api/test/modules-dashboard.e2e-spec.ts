import { INestApplication } from '@nestjs/common';
import { DEFAULT_DASHBOARD } from '@life-os/contracts';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { createApp, resetDb, sharedWorkspaceWith, signedUp } from './helpers';

describe('Module registry & dashboard (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  it('syncs the registry to the modules table on startup', async () => {
    const rows = await prisma.module.findMany();
    expect(rows.find((m) => m.key === 'dashboard')).toMatchObject({ isCore: true, status: 'available' });
    expect(rows.find((m) => m.key === 'food')?.dependencies).toEqual(['inventory']);
  });

  it('new workspaces have only the core dashboard module enabled', async () => {
    const c = await signedUp(app);
    const res = await c.get(`/workspaces/${c.personalWorkspaceId}/modules`).expect(200);
    const enabled = res.body.filter((m: { enabled: boolean }) => m.enabled).map((m: { key: string }) => m.key);
    expect(enabled).toEqual(['dashboard']);
  });

  it('validates dependencies, supports includeDependencies and cascade, and is idempotent', async () => {
    const c = await signedUp(app);
    const base = `/workspaces/${c.personalWorkspaceId}/modules`;

    const missing = await c.put(`${base}/food`, { enabled: true }).expect(409);
    expect(missing.body.error).toMatchObject({ code: 'MODULE_DEPENDENCY_MISSING', details: { missing: ['inventory'] } });

    const ok = await c.put(`${base}/food`, { enabled: true, includeDependencies: true }).expect(200);
    expect(ok.body.enabled.sort()).toEqual(['food', 'inventory']);

    const again = await c.put(`${base}/food`, { enabled: true }).expect(200);
    expect(again.body.enabled).toEqual([]);

    const blocked = await c.put(`${base}/inventory`, { enabled: false }).expect(409);
    expect(blocked.body.error).toMatchObject({ code: 'MODULE_HAS_DEPENDENTS', details: { dependents: ['food'] } });

    const cascade = await c.put(`${base}/inventory`, { enabled: false, cascade: true }).expect(200);
    expect(cascade.body.disabled.sort()).toEqual(['food', 'inventory']);

    // 비활성화는 데이터(행) 삭제가 아니다
    const rows = await prisma.workspaceModule.findMany({ where: { workspaceId: c.personalWorkspaceId } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => !r.enabled && r.disabledAt)).toBe(true);

    const core = await c.put(`${base}/dashboard`, { enabled: false }).expect(400);
    expect(core.body.error.code).toBe('MODULE_CORE');
    await c.put(`${base}/unknown-module`, { enabled: true }).expect(404);

    const activity = await c.get(`/workspaces/${c.personalWorkspaceId}/activity?limit=50`).expect(200);
    expect(activity.body.items.filter((i: { action: string }) => i.action.startsWith('module.'))).toHaveLength(4);
  });

  it('creates the default dashboard lazily and saves layouts with optimistic locking', async () => {
    const c = await signedUp(app);
    const path = `/workspaces/${c.personalWorkspaceId}/dashboard`;

    const first = await c.get(path).expect(200);
    expect(first.body.version).toBe(0);
    expect(first.body.widgets.map((w: { type: string }) => w.type)).toEqual(DEFAULT_DASHBOARD.map((w) => w.type));

    const widgets = first.body.widgets.filter((w: { type: string }) => w.type !== 'core.activity');
    widgets[0].layouts.lg = { x: 0, y: 0, w: 12, h: 2 };
    const saved = await c.put(path, { version: 0, widgets }).expect(200);
    expect(saved.body.version).toBe(1);
    expect(saved.body.widgets).toHaveLength(3);
    expect(saved.body.widgets[0].id).toBe(widgets[0].id); // 자기 위젯 ID는 유지
    expect(saved.body.widgets[0].layouts.lg).toEqual({ x: 0, y: 0, w: 12, h: 2 });

    const stale = await c.put(path, { version: 0, widgets }).expect(409);
    expect(stale.body.error.code).toBe('DASHBOARD_VERSION_CONFLICT');
  });

  it('rejects invalid layouts, planned widgets and duplicate singletons', async () => {
    const c = await signedUp(app);
    const path = `/workspaces/${c.personalWorkspaceId}/dashboard`;
    const { body } = await c.get(path).expect(200);
    const layouts = { lg: { x: 0, y: 0, w: 4, h: 2 }, sm: { x: 0, y: 0, w: 2, h: 2 } };

    await c.put(path, { version: body.version, widgets: [{ type: 'core.welcome', layouts: { ...layouts, lg: { x: 10, y: 0, w: 4, h: 2 } } }] }).expect(400);
    const planned = await c.put(path, { version: body.version, widgets: [{ type: 'automation.runs', layouts }] }).expect(400);
    expect(planned.body.error.code).toBe('WIDGET_UNKNOWN');
    await c.put(path, { version: body.version, widgets: [{ type: 'core.welcome', layouts }, { type: 'core.welcome', layouts }] }).expect(400);
  });

  it('does not let a client adopt another dashboard widget id', async () => {
    const a = await signedUp(app);
    const b = await signedUp(app);
    const aDash = await a.get(`/workspaces/${a.personalWorkspaceId}/dashboard`).expect(200);
    const bDash = await b.get(`/workspaces/${b.personalWorkspaceId}/dashboard`).expect(200);
    const stolenId = aDash.body.widgets[0].id;
    const res = await b
      .put(`/workspaces/${b.personalWorkspaceId}/dashboard`, {
        version: bDash.body.version,
        widgets: [{ id: stolenId, type: 'core.welcome', layouts: aDash.body.widgets[0].layouts }],
      })
      .expect(200);
    expect(res.body.widgets[0].id).not.toBe(stolenId);
    const aAfter = await a.get(`/workspaces/${a.personalWorkspaceId}/dashboard`).expect(200);
    expect(aAfter.body.widgets.map((w: { id: string }) => w.id)).toContain(stolenId);
  });

  it('dashboards are per user; viewers can customize their own', async () => {
    const owner = await signedUp(app);
    const viewer = await signedUp(app);
    const wsId = await sharedWorkspaceWith(owner, [{ client: viewer, role: 'VIEWER' }]);
    const o = await owner.get(`/workspaces/${wsId}/dashboard`).expect(200);
    const v = await viewer.get(`/workspaces/${wsId}/dashboard`).expect(200);
    expect(o.body.id).not.toBe(v.body.id);
    await viewer.put(`/workspaces/${wsId}/dashboard`, { version: v.body.version, widgets: [] }).expect(200);
    const oAfter = await owner.get(`/workspaces/${wsId}/dashboard`).expect(200);
    expect(oAfter.body.widgets).toHaveLength(DEFAULT_DASHBOARD.length);
  });

  it('paginates activity with a cursor', async () => {
    const c = await signedUp(app);
    const base = `/workspaces/${c.personalWorkspaceId}`;
    for (const key of ['finance', 'space', 'inventory', 'calendar', 'tasks']) {
      await c.put(`${base}/modules/${key}`, { enabled: true }).expect(200);
    }
    const p1 = await c.get(`${base}/activity?limit=3`).expect(200);
    expect(p1.body.items).toHaveLength(3);
    expect(p1.body.nextCursor).toBeTruthy();
    const p2 = await c.get(`${base}/activity?limit=3&cursor=${p1.body.nextCursor}`).expect(200);
    const ids = new Set([...p1.body.items, ...p2.body.items].map((i: { id: string }) => i.id));
    expect(ids.size).toBe(p1.body.items.length + p2.body.items.length);
    expect(p1.body.items[0].actorName).toBe('테스터');
  });
});
