import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { API, Client, createApp, enableModules, resetDb, sharedWorkspaceWith, signedUp, TINY_PNG } from './helpers';

/**
 * Phase 2 생활 모듈 통합 테스트 (실제 PostgreSQL + S3 호환 저장소).
 * 기능, 권한(역할·비멤버·모듈 꺼짐), 모듈 간 연동, Workspace 경계를 검증한다.
 */
describe('Phase 2 life modules (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Client;
  let member: Client;
  let viewer: Client;
  let outsider: Client;
  let ws: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
    owner = await signedUp(app, '소유자');
    member = await signedUp(app, '멤버');
    viewer = await signedUp(app, '뷰어');
    outsider = await signedUp(app, '외부인');
    ws = await sharedWorkspaceWith(owner, [
      { client: member, role: 'MEMBER' },
      { client: viewer, role: 'VIEWER' },
    ]);
  });
  afterAll(async () => {
    await app.close();
  });

  const p = (path: string) => `/workspaces/${ws}${path}`;

  describe('모듈 활성화 검사', () => {
    it('꺼진 모듈의 API는 403 MODULE_DISABLED', async () => {
      const res = await owner.get(p('/finance/summary')).expect(403);
      expect(res.body.error.code).toBe('MODULE_DISABLED');
      await owner.get(p('/items')).expect(403);
    });

    it('food를 켜면 의존 모듈 inventory도 함께 켜진다', async () => {
      await enableModules(owner, ws, ['finance', 'space', 'food', 'shopping']);
      const modules = await owner.get(p('/modules')).expect(200);
      const enabled = modules.body.filter((m: { enabled: boolean }) => m.enabled).map((m: { key: string }) => m.key);
      expect(enabled).toEqual(expect.arrayContaining(['finance', 'space', 'inventory', 'food', 'shopping']));
    });
  });

  describe('재정', () => {
    let expenseCat: string;
    let incomeCat: string;
    let account: string;

    it('처음 조회 시 기본 카테고리를 만든다 (중복 생성 없음)', async () => {
      const [a, b] = await Promise.all([owner.get(p('/finance/categories')), member.get(p('/finance/categories'))]);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(await prisma.transactionCategory.count({ where: { workspaceId: ws } })).toBe(a.body.length);
      expenseCat = a.body.find((c: { kind: string; name: string }) => c.kind === 'EXPENSE' && c.name === '식비').id;
      incomeCat = a.body.find((c: { kind: string }) => c.kind === 'INCOME').id;
    });

    it('계정을 만들고 같은 이름은 409', async () => {
      const res = await member.post(p('/finance/accounts'), { name: '생활비 통장', type: 'BANK' }).expect(201);
      account = res.body[0].id;
      expect(res.body[0]).toMatchObject({ currency: 'KRW', type: 'BANK', archived: false });
      expect(res.body[0]).not.toHaveProperty('balance');
      const dup = await member.post(p('/finance/accounts'), { name: '생활비 통장', type: 'CASH' }).expect(409);
      expect(dup.body.error.code).toBe('DUPLICATE_NAME');
    });

    it('거래를 기록하면 요약과 계정별 수입·지출에 반영된다', async () => {
      const today = new Date().toISOString().slice(0, 10);
      await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 12000, occurredOn: today, accountId: account, categoryId: expenseCat }).expect(201);
      await member.post(p('/finance/transactions'), { kind: 'INCOME', amount: 50000, occurredOn: today, accountId: account, categoryId: incomeCat }).expect(201);
      const month = today.slice(0, 7);
      const summary = await viewer.get(p(`/finance/summary?month=${month}`)).expect(200);
      expect(summary.body).toMatchObject({ income: 50000, expense: 12000, net: 38000 });
      expect(summary.body.byCategory[0]).toMatchObject({ name: '식비', expense: 12000 });
      expect(summary.body.byAccount).toEqual([{ accountId: account, income: 50000, expense: 12000 }]);
    });

    it('계정을 삭제해도 거래는 남고 계정 연결만 끊긴다', async () => {
      const temp = (await member.post(p('/finance/accounts'), { name: '삭제할 카드', type: 'CARD' }).expect(201)).body.find((a: { name: string }) => a.name === '삭제할 카드').id;
      const today = new Date().toISOString().slice(0, 10);
      const tx = (await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 3000, occurredOn: today, accountId: temp }).expect(201)).body;
      await viewer.delete(p(`/finance/accounts/${temp}`)).expect(403);
      const left = await member.delete(p(`/finance/accounts/${temp}`)).expect(200);
      expect(left.body.some((a: { id: string }) => a.id === temp)).toBe(false);
      const kept = await prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } });
      expect(kept.accountId).toBeNull();
      await member.delete(p(`/finance/transactions/${tx.id}`)).expect(204);
    });

    it('금액은 양의 정수만 받는다 (소수·0·음수 거부)', async () => {
      for (const amount of [12.5, 0, -100]) {
        const res = await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount, occurredOn: '2026-12-01' }).expect(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      }
    });

    it('종류가 다른 카테고리는 거부한다', async () => {
      const res = await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 100, occurredOn: '2026-12-01', categoryId: incomeCat }).expect(400);
      expect(res.body.error.code).toBe('CATEGORY_KIND_MISMATCH');
    });

    it('예산 설정 → 요약의 예산과 합계에 반영', async () => {
      const res = await member.put(p(`/finance/budgets/${expenseCat}`), { amount: 300000 }).expect(200);
      expect(res.body.find((c: { id: string }) => c.id === expenseCat).budget).toBe(300000);
      const summary = await viewer.get(p('/finance/summary')).expect(200);
      expect(summary.body.totalBudget).toBe(300000);
      const bad = await member.put(p(`/finance/budgets/${incomeCat}`), { amount: 1000 }).expect(400);
      expect(bad.body.error.code).toBe('CATEGORY_KIND_MISMATCH');
    });

    it('거래 목록은 월 필터와 커서 페이지네이션을 지원한다', async () => {
      for (let d = 1; d <= 5; d++) {
        await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: d * 1000, occurredOn: `2026-11-0${d}` }).expect(201);
      }
      const first = await viewer.get(p('/finance/transactions?month=2026-11&limit=2')).expect(200);
      expect(first.body.items.map((t: { occurredOn: string }) => t.occurredOn)).toEqual(['2026-11-05', '2026-11-04']);
      const second = await viewer.get(p(`/finance/transactions?month=2026-11&limit=2&cursor=${first.body.nextCursor}`)).expect(200);
      expect(second.body.items.map((t: { occurredOn: string }) => t.occurredOn)).toEqual(['2026-11-03', '2026-11-02']);
    });

    it('보관된 계정에는 새 거래를 추가할 수 없다', async () => {
      await member.patch(p(`/finance/accounts/${account}`), { archived: true }).expect(200);
      const res = await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 100, occurredOn: '2026-12-01', accountId: account }).expect(400);
      expect(res.body.error.code).toBe('ACCOUNT_ARCHIVED');
      await member.patch(p(`/finance/accounts/${account}`), { archived: false }).expect(200);
    });
  });

  describe('권한', () => {
    it('VIEWER는 조회만 가능, 쓰기는 403 ROLE_INSUFFICIENT', async () => {
      await viewer.get(p('/items')).expect(200);
      const res = await viewer.post(p('/items'), { name: '의자', kind: 'ASSET' }).expect(403);
      expect(res.body.error.code).toBe('ROLE_INSUFFICIENT');
      await viewer.post(p('/shopping/items'), { name: '우유' }).expect(403);
      await viewer.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 1, occurredOn: '2026-12-01' }).expect(403);
    });

    it('비멤버는 어떤 모듈 데이터도 볼 수 없다', async () => {
      for (const path of ['/items', '/spaces', '/food/batches', '/shopping/items', '/finance/summary']) {
        const res = await outsider.get(p(path));
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('WORKSPACE_FORBIDDEN');
      }
    });

    it('다른 Workspace의 장소·카테고리 ID를 참조할 수 없다 (404)', async () => {
      const own = outsider.personalWorkspaceId;
      await enableModules(outsider, own, ['space', 'finance']);
      const foreignSpace = await outsider.post(`/workspaces/${own}/spaces`, { name: '남의 집', kind: 'HOME' }).expect(201);
      const res = await member.post(p('/items'), { name: '책', kind: 'ASSET', spaceId: foreignSpace.body.id }).expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      const foreignCats = await outsider.get(`/workspaces/${own}/finance/categories`).expect(200);
      await member
        .post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 100, occurredOn: '2026-12-01', categoryId: foreignCats.body[0].id })
        .expect(404);
      // 다른 공간의 물건 ID로 직접 접근해도 보이지 않는다
      await enableModules(outsider, own, ['inventory']);
      const foreignItem = await outsider.post(`/workspaces/${own}/items`, { name: '비밀 물건', kind: 'ASSET' }).expect(201);
      await member.get(p(`/items/${foreignItem.body.id}`)).expect(404);
    });
  });

  describe('우리 집 (장소)', () => {
    let home: string;
    let kitchen: string;
    let cabinet: string;

    it('계층을 만들고 순환 이동을 거부한다', async () => {
      home = (await member.post(p('/spaces'), { name: '우리 집', kind: 'HOME' }).expect(201)).body.id;
      kitchen = (await member.post(p('/spaces'), { name: '주방', kind: 'ROOM', parentId: home }).expect(201)).body.id;
      cabinet = (await member.post(p('/spaces'), { name: '상부장', kind: 'FURNITURE', parentId: kitchen }).expect(201)).body.id;
      const res = await member.patch(p(`/spaces/${home}`), { parentId: cabinet }).expect(400);
      expect(res.body.error.code).toBe('SPACE_CYCLE');
      const self = await member.patch(p(`/spaces/${kitchen}`), { parentId: kitchen }).expect(400);
      expect(self.body.error.code).toBe('SPACE_CYCLE');
    });

    it('최대 깊이(6)를 넘으면 거부한다', async () => {
      let parent = cabinet; // 깊이 3
      for (let i = 4; i <= 6; i++) parent = (await member.post(p('/spaces'), { name: `칸${i}`, parentId: parent }).expect(201)).body.id;
      const res = await member.post(p('/spaces'), { name: '칸7', parentId: parent }).expect(400);
      expect(res.body.error.code).toBe('SPACE_DEPTH_EXCEEDED');
      // 하위 트리를 통째로 옮겨 깊이가 넘는 것도 거부
      const deep = await member.patch(p(`/spaces/${kitchen}`), { parentId: parent }).expect(400);
      expect(['SPACE_CYCLE', 'SPACE_DEPTH_EXCEEDED']).toContain(deep.body.error.code);
    });

    it('하위 장소가 있으면 삭제 거부, 삭제된 장소의 물건은 위치 없음이 된다', async () => {
      const res = await member.delete(p(`/spaces/${home}`)).expect(409);
      expect(res.body.error.code).toBe('SPACE_HAS_CHILDREN');
      const shelf = (await member.post(p('/spaces'), { name: '선반', parentId: home }).expect(201)).body.id;
      const item = await member.post(p('/items'), { name: '냄비', kind: 'ASSET', spaceId: shelf }).expect(201);
      expect(item.body.spaceName).toBe('선반');
      await member.delete(p(`/spaces/${shelf}`)).expect(204);
      const after = await member.get(p(`/items/${item.body.id}`)).expect(200);
      expect(after.body.spaceId).toBeNull();
    });
  });

  describe('물건·재고', () => {
    let tissue: string;

    it('처음 수량은 입고 이력으로 남는다', async () => {
      const res = await member.post(p('/items'), { name: '휴지', kind: 'CONSUMABLE', quantity: 3, unit: '롤', minQuantity: 2 }).expect(201);
      tissue = res.body.id;
      expect(res.body).toMatchObject({ quantity: 3, lowStock: false, version: 0 });
      const mv = await member.get(p(`/items/${tissue}/movements`)).expect(200);
      expect(mv.body).toHaveLength(1);
      expect(mv.body[0]).toMatchObject({ delta: 3, quantityAfter: 3, reason: 'STOCK_IN', actorName: '멤버' });
    });

    it('사용하면 줄고, 재고보다 많이 쓰면 409 (음수 재고 없음)', async () => {
      const used = await member.post(p(`/items/${tissue}/movements`), { reason: 'CONSUME', delta: -1 }).expect(201);
      expect(used.body).toMatchObject({ quantity: 2, lowStock: true });
      const over = await member.post(p(`/items/${tissue}/movements`), { reason: 'CONSUME', delta: -5 }).expect(409);
      expect(over.body.error).toMatchObject({ code: 'INVENTORY_INSUFFICIENT', details: { available: 2, requested: 5 } });
      const low = await viewer.get(p('/items?lowStock=true')).expect(200);
      expect(low.body.items.map((i: { id: string }) => i.id)).toContain(tissue);
    });

    it('동시에 같은 버전으로 수정하면 하나는 409 VERSION_CONFLICT', async () => {
      const [a, b] = await Promise.all([
        member.patch(p(`/items/${tissue}`), { version: 0, memo: 'A' }),
        owner.patch(p(`/items/${tissue}`), { version: 0, memo: 'B' }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
    });

    it('이름 검색과 종류 필터', async () => {
      const res = await viewer.get(p('/items?q=휴&kind=CONSUMABLE')).expect(200);
      expect(res.body.items).toHaveLength(1);
    });
  });

  describe('냉장고', () => {
    let batch: string;
    let itemId: string;

    it('새 식재료를 넣으면 FOOD 물건과 재고가 함께 생긴다', async () => {
      const res = await member.post(p('/food/batches'), { name: '우유', unit: '팩', quantity: 2, storage: 'FRIDGE', expiresOn: '2026-12-20' }).expect(201);
      batch = res.body.id;
      itemId = res.body.itemId;
      expect(res.body).toMatchObject({ name: '우유', quantity: 2, status: 'ACTIVE' });
      const item = await member.get(p(`/items/${itemId}`)).expect(200);
      expect(item.body).toMatchObject({ kind: 'FOOD', quantity: 2 });
    });

    it('식재료 수량은 물건 화면에서 직접 바꿀 수 없다', async () => {
      const res = await member.post(p(`/items/${itemId}/movements`), { reason: 'CONSUME', delta: -1 }).expect(409);
      expect(res.body.error.code).toBe('ITEM_MANAGED_BY_FOOD');
    });

    it('사용 → 남은 것 폐기 → 배치 종료, 재고 0', async () => {
      const used = await member.post(p(`/food/batches/${batch}/use`), { quantity: 1 }).expect(201);
      expect(used.body).toMatchObject({ quantity: 1, status: 'ACTIVE' });
      const discarded = await member.post(p(`/food/batches/${batch}/use`), { quantity: 1, discard: true }).expect(201);
      expect(discarded.body).toMatchObject({ quantity: 0, discardedQuantity: 1, status: 'DISCARDED' });
      const again = await member.post(p(`/food/batches/${batch}/use`), { quantity: 1 }).expect(409);
      expect(again.body.error.code).toBe('FOOD_BATCH_CLOSED');
      expect((await member.get(p(`/items/${itemId}`)).expect(200)).body.quantity).toBe(0);
      const closed = await viewer.get(p('/food/batches?status=CLOSED')).expect(200);
      expect(closed.body.map((b: { id: string }) => b.id)).toContain(batch);
    });

    it('기존 식재료에 배치를 추가할 수 있고, 식재료가 아닌 물건은 거부한다', async () => {
      await member.post(p('/food/batches'), { itemId, quantity: 1, storage: 'FREEZER' }).expect(201);
      expect((await member.get(p(`/items/${itemId}`)).expect(200)).body.quantity).toBe(1);
      const asset = await member.post(p('/items'), { name: '프라이팬', kind: 'ASSET' }).expect(201);
      await member.post(p('/food/batches'), { itemId: asset.body.id, quantity: 1, storage: 'FRIDGE' }).expect(400);
    });
  });

  describe('장보기 → 재고·냉장고·재정 연동', () => {
    let detergent: string;
    let eggs: string;

    beforeAll(async () => {
      detergent = (await member.post(p('/items'), { name: '세제', kind: 'CONSUMABLE', quantity: 0 }).expect(201)).body.id;
      eggs = (await member.post(p('/food/batches'), { name: '계란', quantity: 1, storage: 'FRIDGE' }).expect(201)).body.itemId;
    });

    it('구매 완료: 재고 입고 + 지출 기록(출처 표시) + 중복 요청은 부작용 없음', async () => {
      const added = await member.post(p('/shopping/items'), { itemId: detergent, quantity: 2 }).expect(201);
      expect(added.body).toMatchObject({ name: '세제', status: 'OPEN', itemKind: 'CONSUMABLE' });
      const id = added.body.id;

      const bought = await member.post(p(`/shopping/items/${id}/purchase`), { amount: 8900 }).expect(200);
      expect(bought.body.alreadyProcessed).toBe(false);
      expect(bought.body.item).toMatchObject({ status: 'PURCHASED', purchaseAmount: 8900, stockedQuantity: 2, purchasedByName: '멤버' });
      expect((await member.get(p(`/items/${detergent}`)).expect(200)).body.quantity).toBe(2);

      const tx = await prisma.transaction.findUniqueOrThrow({ where: { id: bought.body.item.transactionId } });
      expect(tx).toMatchObject({ kind: 'EXPENSE', amount: 8900n, sourceType: 'shopping_item', sourceId: id });

      const again = await member.post(p(`/shopping/items/${id}/purchase`), { amount: 8900 }).expect(200);
      expect(again.body.alreadyProcessed).toBe(true);
      expect((await member.get(p(`/items/${detergent}`)).expect(200)).body.quantity).toBe(2);
      expect(await prisma.transaction.count({ where: { sourceId: id } })).toBe(1);

      // 출처가 있는 거래는 재정 화면에서 지울 수 없다
      const del = await member.delete(p(`/finance/transactions/${tx.id}`)).expect(409);
      expect(del.body.error.code).toBe('TRANSACTION_MANAGED_BY_SOURCE');
      // 구매한 항목은 수정·삭제 불가
      await member.patch(p(`/shopping/items/${id}`), { quantity: 5 }).expect(409);
      await member.delete(p(`/shopping/items/${id}`)).expect(409);
    });

    it('구매 취소: 반대 movement + 지출 voided (원본 보존), 다시 구매 가능', async () => {
      const id = (await member.post(p('/shopping/items'), { itemId: detergent, quantity: 1 }).expect(201)).body.id;
      const bought = await member.post(p(`/shopping/items/${id}/purchase`), { amount: 5000 }).expect(200);
      const txId = bought.body.item.transactionId;
      expect((await member.get(p(`/items/${detergent}`)).expect(200)).body.quantity).toBe(3);

      const reverted = await member.post(p(`/shopping/items/${id}/revert`)).expect(200);
      expect(reverted.body).toMatchObject({ alreadyProcessed: false, item: { status: 'OPEN', transactionId: null } });
      expect((await member.get(p(`/items/${detergent}`)).expect(200)).body.quantity).toBe(2);
      const voided = await prisma.transaction.findUniqueOrThrow({ where: { id: txId } });
      expect(voided.voidedAt).not.toBeNull();
      const mv = await member.get(p(`/items/${detergent}/movements`)).expect(200);
      expect(mv.body[0]).toMatchObject({ reason: 'PURCHASE_REVERT', delta: -1 });

      expect((await member.post(p(`/shopping/items/${id}/revert`)).expect(200)).body.alreadyProcessed).toBe(true);
      await member.post(p(`/shopping/items/${id}/purchase`), {}).expect(200);
      expect((await member.get(p(`/items/${detergent}`)).expect(200)).body.quantity).toBe(3);
    });

    it('식재료를 사면 냉장고 배치로 들어가고, 이미 쓴 뒤에는 구매 취소가 거부된다', async () => {
      const id = (await member.post(p('/shopping/items'), { itemId: eggs, quantity: 10, unit: '알' }).expect(201)).body.id;
      const bought = await member.post(p(`/shopping/items/${id}/purchase`), { storage: 'FRIDGE', expiresOn: '2026-12-24' }).expect(200);
      const batchId = bought.body.item.foodBatchId;
      expect(batchId).toBeTruthy();
      const batches = await member.get(p('/food/batches')).expect(200);
      expect(batches.body.find((b: { id: string }) => b.id === batchId)).toMatchObject({ quantity: 10, fromShopping: true, expiresOn: '2026-12-24' });
      expect((await member.get(p(`/items/${eggs}`)).expect(200)).body.quantity).toBe(11);

      await member.post(p(`/food/batches/${batchId}/use`), { quantity: 3 }).expect(201);
      const res = await member.post(p(`/shopping/items/${id}/revert`)).expect(409);
      expect(res.body.error.code).toBe('INVENTORY_INSUFFICIENT');
      // 실패한 취소는 아무것도 바꾸지 않는다
      expect((await member.get(p('/shopping/items')).expect(200)).body.find((s: { id: string }) => s.id === id).status).toBe('PURCHASED');
      expect((await member.get(p(`/items/${eggs}`)).expect(200)).body.quantity).toBe(8);
    });

    it('손대지 않은 식재료 구매는 취소 시 배치가 사라지고 재고가 원래대로', async () => {
      const id = (await member.post(p('/shopping/items'), { itemId: eggs, quantity: 2 }).expect(201)).body.id;
      const bought = await member.post(p(`/shopping/items/${id}/purchase`), {}).expect(200);
      await member.post(p(`/shopping/items/${id}/revert`)).expect(200);
      expect(await prisma.foodBatch.findUnique({ where: { id: bought.body.item.foodBatchId } })).toBeNull();
      expect((await member.get(p(`/items/${eggs}`)).expect(200)).body.quantity).toBe(8);
    });

    it('재정 모듈이 꺼져 있으면 금액 기록은 409, 상태도 바뀌지 않는다', async () => {
      const solo = await signedUp(app, '혼자');
      const own = solo.personalWorkspaceId;
      await enableModules(solo, own, ['shopping']);
      const id = (await solo.post(`/workspaces/${own}/shopping/items`, { name: '건전지' }).expect(201)).body.id;
      const res = await solo.post(`/workspaces/${own}/shopping/items/${id}/purchase`, { amount: 3000 }).expect(409);
      expect(res.body.error).toMatchObject({ code: 'MODULE_DISABLED', details: { module: 'finance' } });
      const list = await solo.get(`/workspaces/${own}/shopping/items`).expect(200);
      expect(list.body[0].status).toBe('OPEN');
      // 금액 없이 구매는 가능 (연결 물건이 없으면 재고 반영 없음)
      const ok = await solo.post(`/workspaces/${own}/shopping/items/${id}/purchase`, {}).expect(200);
      expect(ok.body.item).toMatchObject({ status: 'PURCHASED', stockedQuantity: null, transactionId: null });
    });
  });

  describe('파일 (물건 사진)', () => {
    it('PNG 업로드 → 물건에 연결 → 멤버만 내려받을 수 있다', async () => {
      const up = await member.agent
        .post(`${API}${p('/files')}`)
        .set('X-CSRF-Token', member.csrf)
        .attach('file', TINY_PNG, { filename: '사진.png', contentType: 'image/png' })
        .expect(201);
      expect(up.body).toMatchObject({ mimeType: 'image/png', size: TINY_PNG.length, purpose: 'item_image' });

      const item = await member.post(p('/items'), { name: '액자', kind: 'ASSET', imageFileId: up.body.id }).expect(201);
      expect(item.body.imageFileId).toBe(up.body.id);

      const got = await viewer.get(p(`/files/${up.body.id}/content`)).buffer(true).expect(200);
      expect(got.headers['content-type']).toBe('image/png');
      expect(Buffer.compare(got.body as Buffer, TINY_PNG)).toBe(0);
      await outsider.get(p(`/files/${up.body.id}/content`)).expect(403);

      // 다른 Workspace의 파일은 연결할 수 없다
      const other = await outsider.agent
        .post(`${API}/workspaces/${outsider.personalWorkspaceId}/files`)
        .set('X-CSRF-Token', outsider.csrf)
        .attach('file', TINY_PNG, { filename: 'x.png', contentType: 'image/png' })
        .expect(201);
      await member.post(p('/items'), { name: '남의 사진', kind: 'ASSET', imageFileId: other.body.id }).expect(404);

      // 사진을 지우면 파일 행도 정리된다
      await member.patch(p(`/items/${item.body.id}`), { version: item.body.version, imageFileId: null }).expect(200);
      expect(await prisma.storedFile.findUnique({ where: { id: up.body.id } })).toBeNull();
    });

    it('Content-Type을 속인 비이미지 파일은 415, VIEWER 업로드는 403', async () => {
      const res = await member.agent
        .post(`${API}${p('/files')}`)
        .set('X-CSRF-Token', member.csrf)
        .attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'evil.png', contentType: 'image/png' })
        .expect(415);
      expect(res.body.error.code).toBe('FILE_TYPE_UNSUPPORTED');
      await viewer.agent
        .post(`${API}${p('/files')}`)
        .set('X-CSRF-Token', viewer.csrf)
        .attach('file', TINY_PNG, { filename: 'a.png', contentType: 'image/png' })
        .expect(403);
    });

    it('5MB를 넘으면 413 FILE_TOO_LARGE', async () => {
      const big = Buffer.concat([TINY_PNG, Buffer.alloc(5 * 1024 * 1024)]);
      const res = await member.agent
        .post(`${API}${p('/files')}`)
        .set('X-CSRF-Token', member.csrf)
        .attach('file', big, { filename: 'big.png', contentType: 'image/png' })
        .expect(413);
      expect(res.body.error.code).toBe('FILE_TOO_LARGE');
    });
  });

  it('모든 물건에서 재고 수량 = 이력 합계 (불변식)', async () => {
    const rows = await prisma.$queryRaw<{ id: string; quantity: number; total: bigint | null }[]>`
      SELECT i.id, i.quantity, SUM(m.delta) AS total FROM items i LEFT JOIN inventory_movements m ON m.item_id = i.id GROUP BY i.id`;
    for (const r of rows) expect(Number(r.total ?? 0)).toBe(r.quantity);
  });
});
