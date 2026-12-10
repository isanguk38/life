import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { Client, createApp, enableModules, resetDb, sharedWorkspaceWith, signedUp } from './helpers';

/**
 * Phase 2 동시성 시나리오 (docs/TEST_PLAN.md). 실제 PostgreSQL에 요청을 병렬로 보낸다.
 * 두 사용자(소유자·멤버)가 같은 공간에서 동시에 조작하는 상황을 만든다.
 */
describe('Phase 2 concurrency (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: Client;
  let b: Client;
  let ws: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
    a = await signedUp(app, '가');
    b = await signedUp(app, '나');
    ws = await sharedWorkspaceWith(a, [{ client: b, role: 'MEMBER' }]);
    await enableModules(a, ws, ['finance', 'space', 'food', 'shopping']);
  });
  afterAll(async () => {
    await app.close();
  });

  const p = (path: string) => `/workspaces/${ws}${path}`;
  const count = (results: request.Response[], status: number) => results.filter((r) => r.status === status).length;
  const both = <T>(i: number, fn: (c: Client) => T) => fn(i % 2 === 0 ? a : b);

  it('재고 5개에 1개씩 12번 동시 사용 → 정확히 5번 성공, 재고 0, 음수 없음', async () => {
    const item = await a.post(p('/items'), { name: '물티슈', kind: 'CONSUMABLE', quantity: 5 }).expect(201);
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => both(i, (c) => c.post(p(`/items/${item.body.id}/movements`), { reason: 'CONSUME', delta: -1 }))),
    );
    expect(count(results, 201)).toBe(5);
    expect(count(results, 409)).toBe(7);
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.body.id } });
    expect(after.quantity).toBe(0);
    const sum = await prisma.inventoryMovement.aggregate({ where: { itemId: item.body.id }, _sum: { delta: true } });
    expect(sum._sum.delta).toBe(0);
  });

  it('같은 장보기 항목을 6번 동시에 구매 → 입고·지출은 한 번만', async () => {
    const item = await a.post(p('/items'), { name: '샴푸', kind: 'CONSUMABLE', quantity: 0 }).expect(201);
    const shop = await a.post(p('/shopping/items'), { itemId: item.body.id, quantity: 2 }).expect(201);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => both(i, (c) => c.post(p(`/shopping/items/${shop.body.id}/purchase`), { amount: 7000 }))),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.alreadyProcessed === false)).toHaveLength(1);
    expect((await prisma.item.findUniqueOrThrow({ where: { id: item.body.id } })).quantity).toBe(2);
    expect(await prisma.transaction.count({ where: { sourceId: shop.body.id } })).toBe(1);
    expect(await prisma.inventoryMovement.count({ where: { sourceId: shop.body.id } })).toBe(1);
  });

  it('구매 취소를 동시에 5번 → 보정은 한 번만', async () => {
    const item = await a.post(p('/items'), { name: '치약', kind: 'CONSUMABLE', quantity: 0 }).expect(201);
    const shop = await a.post(p('/shopping/items'), { itemId: item.body.id, quantity: 3 }).expect(201);
    await a.post(p(`/shopping/items/${shop.body.id}/purchase`), { amount: 4500 }).expect(200);
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => both(i, (c) => c.post(p(`/shopping/items/${shop.body.id}/revert`)))),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.alreadyProcessed === false)).toHaveLength(1);
    expect((await prisma.item.findUniqueOrThrow({ where: { id: item.body.id } })).quantity).toBe(0);
    expect(await prisma.inventoryMovement.count({ where: { itemId: item.body.id, reason: 'PURCHASE_REVERT' } })).toBe(1);
  });

  it('식재료 배치 4개를 두 사람이 동시에 1개씩 10번 사용 → 4번 성공, 배치·재고 일치', async () => {
    const batch = await a.post(p('/food/batches'), { name: '두부', quantity: 4, storage: 'FRIDGE' }).expect(201);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => both(i, (c) => c.post(p(`/food/batches/${batch.body.id}/use`), { quantity: 1 }))),
    );
    expect(count(results, 201)).toBe(4);
    expect(count(results, 409)).toBe(6);
    const after = await prisma.foodBatch.findUniqueOrThrow({ where: { id: batch.body.id } });
    expect(after).toMatchObject({ quantity: 0, status: 'CONSUMED' });
    expect((await prisma.item.findUniqueOrThrow({ where: { id: batch.body.itemId } })).quantity).toBe(0);
  });

  it('두 장소를 서로의 아래로 동시에 옮기기 → 하나만 성공, 순환 없음', async () => {
    const x = (await a.post(p('/spaces'), { name: 'X' }).expect(201)).body.id;
    const y = (await a.post(p('/spaces'), { name: 'Y' }).expect(201)).body.id;
    for (let round = 0; round < 5; round++) {
      // 매 라운드 둘 다 최상위로 되돌린 뒤 교차 이동
      await a.patch(p(`/spaces/${x}`), { parentId: null }).expect(200);
      await a.patch(p(`/spaces/${y}`), { parentId: null }).expect(200);
      const [r1, r2] = await Promise.all([a.patch(p(`/spaces/${x}`), { parentId: y }), b.patch(p(`/spaces/${y}`), { parentId: x })]);
      expect([r1.status, r2.status].sort()).toEqual([200, 400]);
      const rows = await prisma.space.findMany({ where: { id: { in: [x, y] } } });
      const parent = new Map(rows.map((r) => [r.id, r.parentId]));
      expect(parent.get(x) === y && parent.get(y) === x).toBe(false);
    }
  });

  it('재정 기본 카테고리를 여러 요청이 동시에 처음 조회 → 중복 없이 한 벌', async () => {
    const solo = await signedUp(app, '단독');
    const own = solo.personalWorkspaceId;
    await enableModules(solo, own, ['finance']);
    const results = await Promise.all(Array.from({ length: 6 }, () => solo.get(`/workspaces/${own}/finance/categories`)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    const total = await prisma.transactionCategory.count({ where: { workspaceId: own } });
    expect(results.every((r) => r.body.length === total)).toBe(true);
    const names = await prisma.transactionCategory.groupBy({ by: ['kind', 'name'], where: { workspaceId: own }, _count: true });
    expect(names.every((n) => n._count === 1)).toBe(true);
  });

  it('모든 물건에서 재고 수량 = 이력 합계, 활성 배치 합계 = 식재료 재고 (불변식)', async () => {
    const items = await prisma.$queryRaw<{ id: string; quantity: number; total: bigint | null }[]>`
      SELECT i.id, i.quantity, SUM(m.delta) AS total FROM items i LEFT JOIN inventory_movements m ON m.item_id = i.id GROUP BY i.id`;
    for (const r of items) expect(Number(r.total ?? 0)).toBe(r.quantity);
    const foods = await prisma.$queryRaw<{ quantity: number; batches: bigint | null }[]>`
      SELECT i.quantity, (SELECT SUM(b.quantity) FROM food_batches b WHERE b.item_id = i.id AND b.status = 'ACTIVE') AS batches
      FROM items i WHERE i.kind = 'FOOD'`;
    for (const f of foods) expect(Number(f.batches ?? 0)).toBe(f.quantity);
  });
});
