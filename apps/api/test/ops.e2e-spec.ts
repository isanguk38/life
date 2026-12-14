import { INestApplication } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { env } from '../src/infrastructure/env';
import { PrismaService } from '../src/infrastructure/prisma.service';
import { decryptFile } from '../src/modules/files/file-crypto';
import { FilesService } from '../src/modules/files/files.service';
import { StorageService } from '../src/modules/files/storage.service';
import { API, Client, createApp, enableModules, resetDb, sharedWorkspaceWith, signedUp } from './helpers';

/** Phase 7 운영: 문서 키 교체, 준비 상태, 지표 */
describe('Phase 7 운영 (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Client;
  const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n키 교체 확인용 원문\n%%EOF');

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    await resetDb(prisma);
    owner = await signedUp(app, '운영자');
  });
  afterAll(async () => {
    await app.close();
  });

  it('문서 키 교체: 이전 키 문서도 열리고, 다시 암호화하면 새 키만으로 열린다. 다시 실행하면 건너뜀', async () => {
    const e = env();
    const original = { current: e.FILE_ENCRYPTION_KEY, previous: e.FILE_ENCRYPTION_KEY_PREVIOUS };
    expect(original.current).toBeDefined();
    try {
      const ws = owner.personalWorkspaceId;
      await enableModules(owner, ws, ['documents']);
      const doc = await owner.post(`/workspaces/${ws}/documents`, { title: '보험 증권', category: 'INSURANCE' }).expect(201);
      const up = await owner.agent
        .post(`${API}/workspaces/${ws}/documents/${doc.body.id}/versions`)
        .set('X-CSRF-Token', owner.csrf)
        .attach('file', PDF, { filename: 'policy.pdf', contentType: 'application/pdf' })
        .expect(201);
      const file = await prisma.storedFile.findUniqueOrThrow({ where: { id: up.body.latest.fileId } });
      const storage = app.get(StorageService);
      const oldKey = Buffer.from(original.current!, 'base64');
      const newKey = randomBytes(32);

      // 키를 바꾸고 이전 키를 PREVIOUS로: 아직 다시 암호화하지 않았어도 열린다
      e.FILE_ENCRYPTION_KEY = newKey.toString('base64');
      e.FILE_ENCRYPTION_KEY_PREVIOUS = original.current;
      const before = await owner.get(`/workspaces/${ws}/documents/${doc.body.id}/download`).buffer(true).expect(200);
      expect(Buffer.compare(before.body as Buffer, PDF)).toBe(0);

      const files = app.get(FilesService);
      const first = await files.reencryptDocuments();
      expect(first).toMatchObject({ rotated: 1, failed: 0 });
      const raw = await storage.getBuffer(file.storageKey);
      expect(decryptFile(raw, newKey).equals(PDF)).toBe(true);
      expect(() => decryptFile(raw, oldKey)).toThrow();
      expect(await files.reencryptDocuments()).toMatchObject({ rotated: 0, failed: 0 });

      // PREVIOUS를 지워도 열린다 (새 키만으로)
      e.FILE_ENCRYPTION_KEY_PREVIOUS = undefined;
      const after = await owner.get(`/workspaces/${ws}/documents/${doc.body.id}/download`).buffer(true).expect(200);
      expect(Buffer.compare(after.body as Buffer, PDF)).toBe(0);

      // 키를 잃은 경우: 열 수 없고 500 (내용을 추측해 돌려주지 않는다)
      e.FILE_ENCRYPTION_KEY = randomBytes(32).toString('base64');
      await owner.get(`/workspaces/${ws}/documents/${doc.body.id}/download`).expect(500);
    } finally {
      e.FILE_ENCRYPTION_KEY = original.current;
      e.FILE_ENCRYPTION_KEY_PREVIOUS = original.previous;
    }
  });

  it('준비 상태: 로그인 없이 숫자만, 밀린 이벤트가 있으면 degraded', async () => {
    const res = await request(app.getHttpServer()).get(`${API}/health/ready`).expect(200);
    expect(res.body).toMatchObject({ checks: { db: 'up', storage: 'up' }, outbox: { pending: expect.any(Number), dead: expect.any(Number) } });

    const ws = owner.personalWorkspaceId;
    const stale = await prisma.outboxEvent.create({
      data: {
        workspaceId: ws,
        type: 'task.created',
        aggregateType: 'task',
        aggregateId: ws,
        actorType: 'system',
        correlationId: ws,
        payload: {},
        nextAttemptAt: new Date(Date.now() - 10 * 60_000),
      },
    });
    try {
      const lagging = await request(app.getHttpServer()).get(`${API}/health/ready`).expect(200);
      expect(lagging.body).toMatchObject({ status: 'degraded', checks: { worker: 'lagging' } });
      expect(lagging.body.outbox.overdue).toBeGreaterThanOrEqual(1);
    } finally {
      await prisma.outboxEvent.delete({ where: { id: stale.id } });
    }
  });

  it('지표: 토큰이 없으면 꺼짐(404), 틀리면 401, 맞으면 Prometheus 형식 + 요청 수 증가', async () => {
    const e = env();
    const http = () => request(app.getHttpServer());
    e.METRICS_TOKEN = undefined;
    await http().get(`${API}/metrics`).expect(404);
    e.METRICS_TOKEN = randomBytes(24).toString('base64url');
    try {
      await http().get(`${API}/metrics`).expect(401);
      await http().get(`${API}/metrics`).set('Authorization', 'Bearer wrong-token-value-xxxxxxxx').expect(401);
      const auth = `Bearer ${e.METRICS_TOKEN}`;

      await owner.get('/me').expect(200);
      await owner.get('/me').expect(200);
      const res = await http().get(`${API}/metrics`).set('Authorization', auth).expect(200);
      expect(res.headers['content-type']).toContain('text/plain');
      expect(res.headers['cache-control']).toContain('no-store');
      const text = res.text;
      expect(text).toContain('# TYPE lifeos_http_requests_total counter');
      expect(text).toMatch(/lifeos_http_requests_total\{method="GET",route="\/api\/v1\/me",status="200"\} \d+/);
      expect(text).toContain('lifeos_db_up 1');
      expect(text).toMatch(/lifeos_outbox_events\{state="dead"\} \d+/);
      expect(text).toContain('lifeos_http_request_duration_seconds_bucket{le="+Inf",method="GET",route="/api/v1/me"}');
      // 라벨에 사용자·공간 id가 들어가지 않는다 (라우트 템플릿만)
      expect(text).not.toContain(owner.userId);
      expect(text).not.toContain(owner.personalWorkspaceId);

      const count = (t: string) => Number(/lifeos_http_requests_total\{method="GET",route="\/api\/v1\/me",status="200"\} (\d+)/.exec(t)?.[1]);
      const n1 = count(text);
      await owner.get('/me').expect(200);
      const n2 = count((await http().get(`${API}/metrics`).set('Authorization', auth).expect(200)).text);
      expect(n2).toBe(n1 + 1);
    } finally {
      e.METRICS_TOKEN = undefined;
    }
  });

  it('공간 내보내기: ADMIN 이상, 켜진 모듈만, 건강 기록은 본인 것만, 금액은 숫자, 감사 기록', async () => {
    const admin = await signedUp(app, '관리자');
    const member = await signedUp(app, '멤버');
    const outsider = await signedUp(app, '외부인');
    const ws = await sharedWorkspaceWith(owner, [
      { client: admin, role: 'ADMIN' },
      { client: member, role: 'MEMBER' },
    ]);
    const p = (path: string) => `/workspaces/${ws}${path}`;
    await enableModules(owner, ws, ['finance', 'health', 'inventory']);
    const t = await member.post(p('/finance/transactions'), { kind: 'EXPENSE', amount: 12345, occurredOn: '2026-12-01', merchant: '동네마트' }).expect(201);
    await member.post(p('/health/records'), { metric: 'STEPS', value: 8000, recordedOn: '2026-12-01', shared: true }).expect(201);
    await admin.post(p('/health/records'), { metric: 'WEIGHT', value: 70500, recordedOn: '2026-12-01' }).expect(201);

    await member.get(p('/export')).expect(403);
    await outsider.get(p('/export')).expect(403);

    const res = await admin.get(p('/export')).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="lifeos-export-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers['cache-control']).toContain('no-store');
    const doc = JSON.parse((res.body as Buffer).toString('utf8'));
    expect(doc).toMatchObject({ format: 'lifeos-export', version: 1, workspace: { id: ws }, exportedBy: { userId: admin.userId, role: 'ADMIN' } });
    expect(doc.modules).toEqual(expect.arrayContaining(['finance', 'health', 'inventory']));
    expect(doc.modules).not.toContain('vehicle'); // 꺼진 모듈
    expect(doc.data.vehicles).toBeUndefined();
    expect(doc.members.map((m: { displayName: string }) => m.displayName).sort()).toEqual(['관리자', '멤버', '운영자']);
    expect(JSON.stringify(doc.members)).not.toContain('@example.test'); // 다른 사람 이메일은 넣지 않는다

    const tx = doc.data.transactions.find((x: { id: string }) => x.id === t.body.id);
    expect(tx.amount).toBe(12345); // BigInt → 숫자
    expect(doc.counts.transactions).toBe(doc.data.transactions.length);
    // 건강: 내보낸 사람(관리자) 본인 기록만. 멤버가 공유한 기록도 넣지 않는다
    expect(doc.data.health_records).toHaveLength(1);
    expect(doc.data.health_records[0]).toMatchObject({ userId: admin.userId, metric: 'WEIGHT' });
    // 다른 공간 데이터가 섞이지 않는다
    expect(JSON.stringify(doc.data)).not.toContain(owner.personalWorkspaceId);

    const audit = await prisma.auditLog.findFirst({ where: { workspaceId: ws, action: 'workspace.exported' } });
    expect(audit).toMatchObject({ actorId: admin.userId });
  });
});
