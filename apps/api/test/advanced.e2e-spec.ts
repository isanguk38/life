import { Readable } from 'node:stream';
import { INestApplication } from '@nestjs/common';
import { AUTOMATION_TEMPLATES, zonedTimeToUtc } from '@life-os/contracts';
import { OutboxProcessor } from '../src/core/events/outbox.processor';
import { SchedulerService } from '../src/core/scheduler/scheduler.service';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { AutomationEngine } from '../src/modules/automation/automation.engine';
import { StorageService } from '../src/modules/files/storage.service';
import { API, Client, createApp, enableModules, resetDb, sharedWorkspaceWith, signedUp, TINY_PNG } from './helpers';

/**
 * Phase 6 Advanced Modules 통합 테스트 (실제 PostgreSQL + S3 호환 저장소).
 * 건강 기록 비공개, 자동차 비용 → 재정·연비·주행거리 동시성, 문서 암호화·버전 동시성·다운로드 감사,
 * 배치도 낙관적 잠금, 나만의 모듈 칸 규칙, 템플릿 공개·설치, 일일 만료 검사, 캘린더 공개 범위를 검증한다.
 */
describe('Phase 6 Advanced Modules (e2e, real DB)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let outbox: OutboxProcessor;
  let engine: AutomationEngine;
  let scheduler: SchedulerService;
  let storage: StorageService;
  let owner: Client;
  let admin: Client;
  let member: Client;
  let viewer: Client;
  let outsider: Client;
  let ws: string;
  const p = (path: string) => `/workspaces/${ws}${path}`;
  const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10); // Asia/Seoul
  const plusDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
  const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n보증서 원문 내용 확인용\n%%EOF');
  const streamToBuffer = async (s: Readable) => {
    const chunks: Buffer[] = [];
    for await (const c of s) chunks.push(Buffer.from(c as Buffer));
    return Buffer.concat(chunks);
  };
  const upload = (client: Client, docId: string, buf: Buffer, name: string, type: string) =>
    client.agent.post(`${API}${p(`/documents/${docId}/versions`)}`).set('X-CSRF-Token', client.csrf).attach('file', buf, { filename: name, contentType: type });

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    outbox = app.get(OutboxProcessor);
    engine = app.get(AutomationEngine);
    scheduler = app.get(SchedulerService);
    storage = app.get(StorageService);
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

  describe('건강 (비공개 기본)', () => {
    beforeEach(async () => enableModules(owner, ws, ['health']));

    it('공유하지 않은 기록은 소유자를 포함해 누구에게도 보이지 않는다', async () => {
      const d = today();
      await member.post(p('/health/records'), { metric: 'WEIGHT', value: 70500, recordedOn: d }).expect(201);
      const shared = await member.post(p('/health/records'), { metric: 'STEPS', value: 8000, recordedOn: d, shared: true }).expect(201);

      const mine = await member.get(p('/health/records')).expect(200);
      expect(mine.body).toHaveLength(2);
      expect(mine.body.every((r: { mine: boolean }) => r.mine)).toBe(true);

      // 공간 소유자도 공유한 것만 본다
      const seen = await owner.get(p(`/health/records?userId=${member.userId}`)).expect(200);
      expect(seen.body.map((r: { id: string }) => r.id)).toEqual([shared.body.id]);
      const summary = await owner.get(p(`/health/summary?userId=${member.userId}`)).expect(200);
      expect(summary.body.sharedOnly).toBe(true);
      expect(summary.body.metrics.find((m: { metric: string }) => m.metric === 'WEIGHT').latest).toBeNull();
      expect(summary.body.metrics.find((m: { metric: string }) => m.metric === 'STEPS').latest.value).toBe(8000);

      const sharers = await owner.get(p('/health/sharers')).expect(200);
      expect(sharers.body.map((s: { userId: string }) => s.userId)).toEqual([member.userId]);

      // 감사 로그·활동에 남기지 않는다 (개인 건강 정보)
      expect(await prisma.auditLog.count({ where: { workspaceId: ws, action: { startsWith: 'health' } } })).toBe(0);
    });

    it('다른 사람 기록은 수정·삭제할 수 없고(404), 뷰어는 기록할 수 없다', async () => {
      const rec = await member.post(p('/health/records'), { metric: 'SLEEP', value: 420, recordedOn: today(), shared: true }).expect(201);
      await owner.patch(p(`/health/records/${rec.body.id}`), { shared: false }).expect(404);
      await admin.delete(p(`/health/records/${rec.body.id}`)).expect(404);
      await viewer.post(p('/health/records'), { metric: 'WATER', value: 300, recordedOn: today() }).expect(403);
      await outsider.get(p('/health/records')).expect(403);
      await member.patch(p(`/health/records/${rec.body.id}`), { shared: false }).expect(200);
      expect((await owner.get(p(`/health/records?userId=${member.userId}`)).expect(200)).body).toHaveLength(0);
      await member.delete(p(`/health/records/${rec.body.id}`)).expect(204);
    });

    it('범위를 벗어난 값은 거절한다', async () => {
      await member.post(p('/health/records'), { metric: 'WEIGHT', value: 10, recordedOn: today() }).expect(400);
    });
  });

  describe('자동차', () => {
    beforeEach(async () => enableModules(owner, ws, ['vehicle', 'finance']));

    it('비용은 재정 지출로 기록되고, 기록을 지우면 지출이 취소된다. 연비는 가득 주유 구간으로 계산한다', async () => {
      const car = await member.post(p('/vehicles'), { name: '우리 차', fuel: 'GASOLINE', odometer: 10000 }).expect(201);
      const id = car.body.id;
      await member.post(p(`/vehicles/${id}/logs`), { kind: 'FUEL', loggedOn: today(), odometer: 10000, fuelAmount: 40000, cost: 64000 }).expect(201);
      const second = await member.post(p(`/vehicles/${id}/logs`), { kind: 'FUEL', loggedOn: today(), odometer: 10500, fuelAmount: 40000, cost: 66000 }).expect(201);
      expect(second.body.transactionId).toBeTruthy();

      const tx = await prisma.transaction.findUnique({ where: { id: second.body.transactionId } });
      expect(tx).toMatchObject({ workspaceId: ws, amount: 66000n, kind: 'EXPENSE', sourceType: 'vehicle', voidedAt: null });

      const detail = await viewer.get(p(`/vehicles/${id}`)).expect(200);
      expect(detail.body.odometer).toBe(10500);
      expect(detail.body.averageEconomy).toBe(12.5);
      expect(detail.body.logs.find((l: { id: string }) => l.id === second.body.id).economy).toBe(12.5);
      expect(detail.body.costThisYear).toBe(130000);
      expect(detail.body.stats).toMatchObject({ distance: 500, totalCost: 130000, costPerKm: 260 });

      await member.delete(p(`/vehicles/${id}/logs/${second.body.id}`)).expect(204);
      expect((await prisma.transaction.findUnique({ where: { id: second.body.transactionId } }))!.voidedAt).not.toBeNull();
      await viewer.post(p(`/vehicles/${id}/logs`), { kind: 'SERVICE', loggedOn: today(), note: '세차' }).expect(403);
    });

    it('재정 모듈이 꺼져 있으면 비용은 기록에만 남는다', async () => {
      await owner.put(p('/modules/finance'), { enabled: false }).expect(200);
      const car = await member.post(p('/vehicles'), { name: '차', fuel: 'DIESEL' }).expect(201);
      const log = await member.post(p(`/vehicles/${car.body.id}/logs`), { kind: 'SERVICE', loggedOn: today(), cost: 120000, note: '엔진오일' }).expect(201);
      expect(log.body).toMatchObject({ cost: 120000, transactionId: null });
    });

    it('동시에 기록해도 주행거리는 가장 큰 값이 남는다', async () => {
      const car = await member.post(p('/vehicles'), { name: '경쟁', fuel: 'GASOLINE', odometer: 1000 }).expect(201);
      const odos = [1500, 3000, 2000, 2500, 1800];
      await Promise.all(odos.map((odometer) => member.post(p(`/vehicles/${car.body.id}/logs`), { kind: 'SERVICE', loggedOn: today(), odometer, note: `${odometer}` }).expect(201)));
      expect((await prisma.vehicle.findUnique({ where: { id: car.body.id } }))!.odometer).toBe(3000);
    });

    it('소모품 교체 주기는 유지보수 항목으로 만들고 자동차와 연결한다 (자동차는 유지보수에 의존)', async () => {
      const car = await member.post(p('/vehicles'), { name: '차', fuel: 'GASOLINE' }).expect(201);
      expect(await prisma.workspaceModule.findFirst({ where: { workspaceId: ws, moduleKey: 'maintenance', enabled: true } })).not.toBeNull();
      await viewer.post(p(`/vehicles/${car.body.id}/maintenance`), { name: '엔진오일', intervalUnit: 'MONTH', intervalCount: 6 }).expect(403);
      const rule = await member.post(p(`/vehicles/${car.body.id}/maintenance`), { name: '엔진오일', intervalUnit: 'MONTH', intervalCount: 6 }).expect(201);
      expect(rule.body.title).toContain('엔진오일');
      const detail = await member.get(p(`/vehicles/${car.body.id}`)).expect(200);
      expect(detail.body.maintenance.map((r: { id: string }) => r.id)).toEqual([rule.body.id]);
      expect(await prisma.maintenanceRule.count({ where: { workspaceId: ws } })).toBe(1);
    });

    it('다른 공간의 자동차는 404', async () => {
      const car = await member.post(p('/vehicles'), { name: '차', fuel: 'GASOLINE' }).expect(201);
      await enableModules(outsider, outsider.personalWorkspaceId, ['vehicle']);
      await outsider.get(`/workspaces/${outsider.personalWorkspaceId}/vehicles/${car.body.id}`).expect(404);
    });
  });

  describe('문서 (암호화 보관)', () => {
    beforeEach(async () => enableModules(owner, ws, ['documents']));

    it('저장소에는 암호문만 있고, 내려받으면 원문 + 감사 기록. 일반 파일 경로로는 열 수 없다', async () => {
      const doc = await member.post(p('/documents'), { title: '냉장고 보증서', category: 'WARRANTY' }).expect(201);
      const up = await upload(member, doc.body.id, PDF, '보증서.pdf', 'application/pdf').expect(201);
      expect(up.body).toMatchObject({ currentVersion: 1, latest: { version: 1, mimeType: 'application/pdf', size: PDF.length, fileName: '보증서.pdf' } });

      const file = await prisma.storedFile.findUnique({ where: { id: up.body.latest.fileId } });
      expect(file).toMatchObject({ purpose: 'document', encrypted: true });
      const raw = await streamToBuffer(await storage.get(file!.storageKey));
      expect(raw.equals(PDF)).toBe(false);
      expect(raw.includes(Buffer.from('%PDF'))).toBe(false);
      expect(raw.includes(Buffer.from('보증서 원문'))).toBe(false);

      const got = await viewer.get(p(`/documents/${doc.body.id}/download`)).buffer(true).expect(200);
      expect(Buffer.compare(got.body as Buffer, PDF)).toBe(0);
      expect(got.headers['content-disposition']).toMatch(/^attachment;/);
      expect(got.headers['cache-control']).toContain('no-store');
      expect(got.headers['x-content-type-options']).toBe('nosniff');
      const audit = await prisma.auditLog.findMany({ where: { workspaceId: ws, action: 'document.downloaded' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actorId: viewer.userId, entityId: doc.body.id });

      const detail = await member.get(p(`/documents/${doc.body.id}`)).expect(200);
      expect(detail.body.downloads).toEqual([expect.objectContaining({ byName: '보기', version: 1 })]);

      await member.get(p(`/files/${file!.id}/content`)).expect(404);
      await member.delete(p(`/files/${file!.id}`)).expect(404);
      await outsider.get(p(`/documents/${doc.body.id}/download`)).expect(403);
    });

    it('동시에 올려도 버전 번호가 겹치지 않는다', async () => {
      const doc = await member.post(p('/documents'), { title: '계약서', category: 'CONTRACT' }).expect(201);
      const results = await Promise.all([upload(member, doc.body.id, PDF, 'a.pdf', 'application/pdf'), upload(admin, doc.body.id, TINY_PNG, 'b.png', 'image/png'), upload(owner, doc.body.id, PDF, 'c.pdf', 'application/pdf')]);
      results.forEach((r) => expect(r.status).toBe(201));
      const versions = await prisma.documentVersion.findMany({ where: { documentId: doc.body.id }, orderBy: { version: 'asc' } });
      expect(versions.map((v) => v.version)).toEqual([1, 2, 3]);
      expect((await prisma.document.findUnique({ where: { id: doc.body.id } }))!.currentVersion).toBe(3);
      // 버전마다 받을 수 있다 (동시 업로드라 PNG가 몇 번째인지는 정해져 있지 않다)
      const files = await prisma.storedFile.findMany({ where: { id: { in: versions.map((v) => v.fileId) } } });
      const pngVersion = versions.find((v) => files.find((f) => f.id === v.fileId)!.mimeType === 'image/png')!.version;
      const png = await member.get(p(`/documents/${doc.body.id}/download?version=${pngVersion}`)).buffer(true).expect(200);
      expect(Buffer.compare(png.body as Buffer, TINY_PNG)).toBe(0);
    });

    it('허용하지 않는 형식은 내용으로 거절(415)하고, 뷰어는 올릴 수 없다', async () => {
      const doc = await member.post(p('/documents'), { title: '기타', category: 'OTHER' }).expect(201);
      await upload(member, doc.body.id, Buffer.from('<html>나쁜 파일</html>'), 'x.pdf', 'application/pdf').expect(415);
      await upload(viewer, doc.body.id, PDF, 'v.pdf', 'application/pdf').expect(403);
      expect(await prisma.storedFile.count({ where: { workspaceId: ws } })).toBe(0);
    });

    it('삭제하면 파일 행과 저장소 객체가 함께 지워진다', async () => {
      const doc = await member.post(p('/documents'), { title: '영수증', category: 'RECEIPT' }).expect(201);
      const up = await upload(member, doc.body.id, PDF, 'r.pdf', 'application/pdf').expect(201);
      const file = await prisma.storedFile.findUnique({ where: { id: up.body.latest.fileId } });
      await viewer.delete(p(`/documents/${doc.body.id}`)).expect(403);
      await member.delete(p(`/documents/${doc.body.id}`)).expect(204);
      expect(await prisma.storedFile.count({ where: { id: file!.id } })).toBe(0);
      await expect(storage.get(file!.storageKey).then(streamToBuffer)).rejects.toBeTruthy();
      await member.get(p(`/documents/${doc.body.id}`)).expect(404);
    });

    it('다른 공간 문서는 404', async () => {
      const doc = await member.post(p('/documents'), { title: '여권 사본', category: 'ID' }).expect(201);
      await enableModules(outsider, outsider.personalWorkspaceId, ['documents']);
      await outsider.get(`/workspaces/${outsider.personalWorkspaceId}/documents/${doc.body.id}`).expect(404);
      await outsider.get(`/workspaces/${outsider.personalWorkspaceId}/documents/${doc.body.id}/download`).expect(404);
    });
  });

  describe('일일 만료 검사 → 자동화', () => {
    it('문서 만료 30일 전·자동차 검사 7일 전 템플릿 규칙이 알림을 만든다 (하루 한 번)', async () => {
      await enableModules(owner, ws, ['documents', 'vehicle', 'automation']);
      const d = today();
      const tpl = (key: string) => AUTOMATION_TEMPLATES.find((t) => t.key === key)!.definition;
      await member.post(p('/automations'), { name: '문서 만료', definition: tpl('document-expiring') }).expect(201);
      await member.post(p('/automations'), { name: '자동차 만료', definition: tpl('vehicle-due') }).expect(201);
      await member.post(p('/documents'), { title: '자동차 보험 증권', category: 'INSURANCE', expiresOn: plusDays(d, 30) }).expect(201);
      await member.post(p('/documents'), { title: '먼 계약', category: 'CONTRACT', expiresOn: plusDays(d, 90) }).expect(201);
      await member.post(p('/vehicles'), { name: '우리 차', fuel: 'GASOLINE', inspectionDueOn: plusDays(d, 7) }).expect(201);

      const morning = zonedTimeToUtc(d, '08:00', 'Asia/Seoul');
      await Promise.all([scheduler.tick(morning), scheduler.tick(morning)]);
      expect(await prisma.outboxEvent.count({ where: { workspaceId: ws, type: 'document.expiring' } })).toBe(1);
      expect(await prisma.outboxEvent.count({ where: { workspaceId: ws, type: 'vehicle.due' } })).toBe(1);
      for (let i = 0; i < 3; i++) {
        await outbox.drain();
        await engine.drain();
      }
      const runs = await prisma.automationRun.findMany({ where: { workspaceId: ws }, select: { status: true } });
      expect(runs).toHaveLength(2);
      expect(runs.every((r) => r.status === 'SUCCEEDED')).toBe(true);
      expect(await prisma.notification.count({ where: { workspaceId: ws } })).toBeGreaterThanOrEqual(2);
    });
  });

  describe('배치도', () => {
    let room: string;
    beforeEach(async () => {
      await enableModules(owner, ws, ['space']);
      room = (await member.post(p('/spaces'), { name: '거실', kind: 'ROOM' }).expect(201)).body.id;
    });
    const shape = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: 'furniture', x: 10, y: 10, w: 100, h: 50, label: '소파', ...extra });

    it('처음 저장(version 0) → 다음은 받은 version으로. 낡은 version은 409', async () => {
      const empty = await viewer.get(p(`/spaces/${room}/layout`)).expect(200);
      expect(empty.body).toMatchObject({ version: 0, shapes: [] });
      const first = await member.put(p(`/spaces/${room}/layout`), { width: 500, height: 400, version: 0, shapes: [shape('a')] }).expect(200);
      expect(first.body.version).toBe(1);

      const [r1, r2] = await Promise.all([
        member.put(p(`/spaces/${room}/layout`), { width: 500, height: 400, version: 1, shapes: [shape('a'), shape('b')] }),
        admin.put(p(`/spaces/${room}/layout`), { width: 600, height: 400, version: 1, shapes: [] }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      const loser = r1.status === 409 ? r1 : r2;
      expect(loser.body.error.code).toBe('VERSION_CONFLICT');
      expect((await prisma.spaceLayout.findUnique({ where: { spaceId: room } }))!.version).toBe(2);

      // 처음 저장이 동시에 겹쳐도 한 명만 성공
      const other = (await member.post(p('/spaces'), { name: '방', kind: 'ROOM' }).expect(201)).body.id;
      const firsts = await Promise.all([1, 2, 3].map(() => member.put(p(`/spaces/${other}/layout`), { width: 300, height: 300, version: 0, shapes: [] })));
      expect(firsts.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      await viewer.put(p(`/spaces/${room}/layout`), { width: 500, height: 400, version: 2, shapes: [] }).expect(403);
    });

    it('물건 표시는 물건 모듈이 켜져 있고 이 공간의 물건이어야 한다. 물건 모듈이 꺼지면 이름을 내주지 않는다', async () => {
      const ghost = '00000000-0000-4000-8000-000000000001';
      await member.put(p(`/spaces/${room}/layout`), { width: 500, height: 400, version: 0, shapes: [shape('i', { kind: 'item', itemId: ghost })] }).expect(409);
      await enableModules(owner, ws, ['inventory']);
      await member.put(p(`/spaces/${room}/layout`), { width: 500, height: 400, version: 0, shapes: [shape('i', { kind: 'item', itemId: ghost })] }).expect(404);
      const item = await member.post(p('/items'), { name: '리모컨', kind: 'ASSET', spaceId: room }).expect(201);
      const saved = await member.put(p(`/spaces/${room}/layout`), { width: 500, height: 400, version: 0, shapes: [shape('i', { kind: 'item', itemId: item.body.id })] }).expect(200);
      expect(saved.body.itemNames).toEqual({ [item.body.id]: '리모컨' });

      await owner.put(p('/modules/inventory'), { enabled: false }).expect(200);
      const hidden = await member.get(p(`/spaces/${room}/layout`)).expect(200);
      expect(hidden.body.itemNames).toEqual({});
    });

    it('다른 공간의 장소 배치도는 404', async () => {
      await enableModules(outsider, outsider.personalWorkspaceId, ['space']);
      await outsider.get(`/workspaces/${outsider.personalWorkspaceId}/spaces/${room}/layout`).expect(404);
    });
  });

  describe('나만의 모듈', () => {
    beforeEach(async () => enableModules(owner, ws, ['custom']));
    const fields = [
      { label: '제목', type: 'text', required: true },
      { label: '평점', type: 'number' },
      { label: '상태', type: 'select', options: ['읽는 중', '다 읽음'] },
    ];

    it('서버가 칸 키를 만들고, 기록을 칸 정의로 검증한다. 칸 종류는 바꿀 수 없다', async () => {
      const mod = await member.post(p('/custom/modules'), { name: '독서 기록', fields }).expect(201);
      const [title, score, status] = mod.body.fields as { key: string }[];
      expect(title!.key).toMatch(/^f_[a-z0-9]{6}$/);

      const rec = await member.post(p(`/custom/modules/${mod.body.id}/records`), { data: { [title!.key]: '데미안', [score!.key]: 4.5, [status!.key]: '다 읽음', hacker: 'x' } }).expect(201);
      expect(rec.body.data).toEqual({ [title!.key]: '데미안', [score!.key]: 4.5, [status!.key]: '다 읽음' });
      const bad = await member.post(p(`/custom/modules/${mod.body.id}/records`), { data: { [title!.key]: '책', [status!.key]: '안 읽음' } }).expect(400);
      expect(bad.body.error.code).toBe('CUSTOM_RECORD_INVALID');
      await member.post(p(`/custom/modules/${mod.body.id}/records`), { data: {} }).expect(400);

      const changed = await member
        .patch(p(`/custom/modules/${mod.body.id}`), { version: mod.body.version, fields: [{ ...fields[0], key: title!.key }, { label: '평점', type: 'text', key: score!.key }] })
        .expect(400);
      expect(changed.body.error.code).toBe('CUSTOM_FIELD_CHANGE_INVALID');

      // 검색은 지금 칸 값만 본다
      const found = await viewer.get(p(`/custom/modules/${mod.body.id}/records?q=데미`)).expect(200);
      expect(found.body).toHaveLength(1);
      await viewer.post(p(`/custom/modules/${mod.body.id}/records`), { data: { [title!.key]: '뷰어' } }).expect(403);
    });

    it('정의 수정은 낙관적 잠금 (동시에 고치면 한 명만), 삭제는 관리자만', async () => {
      const mod = await member.post(p('/custom/modules'), { name: '식물', fields: [{ label: '이름', type: 'text' }] }).expect(201);
      const results = await Promise.all([
        member.patch(p(`/custom/modules/${mod.body.id}`), { version: 1, name: '반려식물' }),
        admin.patch(p(`/custom/modules/${mod.body.id}`), { version: 1, name: '화분' }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      await member.delete(p(`/custom/modules/${mod.body.id}`)).expect(403);
      await admin.delete(p(`/custom/modules/${mod.body.id}`)).expect(204);
      expect(await prisma.customModule.count({ where: { workspaceId: ws } })).toBe(0);
    });

    it('템플릿: 구조만 공개, 다른 공간에 새 키로 설치, 설치 수 동시 증가, 공개 중단은 작성자만', async () => {
      const mod = await admin.post(p('/custom/modules'), { name: '와인 목록', fields }).expect(201);
      const key = mod.body.fields[0].key as string;
      await admin.post(p(`/custom/modules/${mod.body.id}/records`), { data: { [key]: '비밀 와인 메모' } }).expect(201);
      await member.post(p('/custom/templates'), { moduleId: mod.body.id }).expect(403);
      const tpl = await admin.post(p('/custom/templates'), { moduleId: mod.body.id, description: '집에 있는 와인' }).expect(201);
      expect(JSON.stringify(tpl.body)).not.toContain('비밀 와인 메모');
      expect(tpl.body.fields[0]).not.toHaveProperty('key');
      // 다시 공개하면 같은 템플릿을 갱신한다
      const again = await admin.post(p('/custom/templates'), { moduleId: mod.body.id, description: '갱신' }).expect(201);
      expect(again.body.id).toBe(tpl.body.id);

      // 다른 사람의 개인 공간에 설치 (동시에 3번)
      const ows = outsider.personalWorkspaceId;
      await enableModules(outsider, ows, ['custom']);
      const list = await outsider.get(`/templates?q=와인`).expect(200);
      expect(list.body.map((t: { id: string }) => t.id)).toEqual([tpl.body.id]);
      const installs = await Promise.all(['A', 'B', 'C'].map((s) => outsider.post(`/workspaces/${ows}/custom/templates/${tpl.body.id}/install`, { name: `와인 ${s}` })));
      installs.forEach((r) => expect(r.status).toBe(201));
      expect((await prisma.moduleTemplate.findUnique({ where: { id: tpl.body.id } }))!.installCount).toBe(3);
      const installed = installs[0]!.body;
      expect(installed.fields.map((f: { label: string }) => f.label)).toEqual(['제목', '평점', '상태']);
      expect(installed.fields[0].key).not.toBe(key);
      expect(installed.recordCount).toBe(0);
      const dup = await outsider.post(`/workspaces/${ows}/custom/templates/${tpl.body.id}/install`, { name: '와인 A' }).expect(409);
      expect(dup.body.error.code).toBe('DUPLICATE_NAME');

      await outsider.delete(`/templates/${tpl.body.id}`).expect(404);
      await owner.delete(`/templates/${tpl.body.id}`).expect(404); // 공간 소유자도 작성자가 아니면 불가
      await admin.delete(`/templates/${tpl.body.id}`).expect(204);
      expect((await outsider.get('/templates').expect(200)).body).toHaveLength(0);
      await outsider.post(`/workspaces/${ows}/custom/templates/${tpl.body.id}/install`, { name: '와인 D' }).expect(404);
      // 설치한 모듈은 남는다
      expect(await prisma.customModule.count({ where: { workspaceId: ows } })).toBe(3);
    });
  });

  describe('캘린더 공개 범위 (Phase 5 누수 수정)', () => {
    it('보이지 않는 모듈의 일정은 캘린더에도 나오지 않는다. 자동차·문서 날짜가 함께 나온다', async () => {
      await enableModules(owner, ws, ['calendar', 'maintenance', 'documents', 'vehicle']);
      const d = today();
      await member.post(p('/maintenance'), { name: '비밀 점검', intervalUnit: 'MONTH', intervalCount: 1, nextDueOn: plusDays(d, 2) }).expect(201);
      await member.post(p('/documents'), { title: '보증서', category: 'WARRANTY', expiresOn: plusDays(d, 3) }).expect(201);
      await member.post(p('/vehicles'), { name: '차', fuel: 'GASOLINE', insuranceDueOn: plusDays(d, 4) }).expect(201);

      const range = `?from=${d}&to=${plusDays(d, 10)}`;
      const before = await member.get(p(`/calendar/agenda${range}`)).expect(200);
      const sources = before.body.map((e: { source: string }) => e.source);
      expect(sources).toEqual(expect.arrayContaining(['maintenance', 'document', 'vehicle']));

      await admin.patch(p('/modules/maintenance/visibility'), { minRole: 'ADMIN' }).expect(200);
      const after = await member.get(p(`/calendar/agenda${range}`)).expect(200);
      expect(after.body.some((e: { source: string }) => e.source === 'maintenance')).toBe(false);
      expect(JSON.stringify(after.body)).not.toContain('비밀 점검');
      const adminView = await admin.get(p(`/calendar/agenda${range}`)).expect(200);
      expect(adminView.body.some((e: { source: string }) => e.source === 'maintenance')).toBe(true);
    });
  });
});
