import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/infrastructure/prisma.service';

export const API = '/api/v1';

export async function createApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  configureApp(app);
  await app.init();
  return { app, prisma: app.get(PrismaService) };
}

/** 모듈 카탈로그·마이그레이션 테이블을 제외한 모든 데이터 삭제 */
export async function resetDb(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE processed_events, audit_logs, dashboard_widgets, dashboards, workspace_modules, workspace_invitations, workspace_members, sessions, workspaces, users CASCADE',
  );
}

let seq = 0;
export const uniqueEmail = (prefix = 'user') => `${prefix}.${Date.now()}.${seq++}@example.test`;
export const PASSWORD = 'correct-horse-battery';

/** 쿠키·CSRF 토큰을 유지하는 테스트 클라이언트 (브라우저 한 개에 해당) */
export class Client {
  readonly agent: TestAgent;
  csrf = '';
  userId = '';
  personalWorkspaceId = '';

  constructor(private readonly app: INestApplication) {
    this.agent = request.agent(app.getHttpServer());
  }

  async init(): Promise<this> {
    const res = await this.agent.get(`${API}/auth/csrf`).expect(200);
    this.csrf = res.body.csrfToken;
    return this;
  }

  get(path: string) {
    return this.agent.get(API + path);
  }
  post(path: string, body?: object) {
    return this.agent.post(API + path).set('X-CSRF-Token', this.csrf).send(body ?? {});
  }
  put(path: string, body?: object) {
    return this.agent.put(API + path).set('X-CSRF-Token', this.csrf).send(body ?? {});
  }
  patch(path: string, body?: object) {
    return this.agent.patch(API + path).set('X-CSRF-Token', this.csrf).send(body ?? {});
  }
  delete(path: string, body?: object) {
    return this.agent.delete(API + path).set('X-CSRF-Token', this.csrf).send(body ?? {});
  }

  async signup(email = uniqueEmail(), displayName = '테스터'): Promise<this> {
    if (!this.csrf) await this.init();
    const res = await this.post('/auth/signup', { email, password: PASSWORD, displayName }).expect(201);
    this.personalWorkspaceId = res.body.workspaceId;
    const me = await this.get('/me').expect(200);
    this.userId = me.body.id;
    return this;
  }
}

export async function signedUp(app: INestApplication, name?: string): Promise<Client> {
  return new Client(app).signup(uniqueEmail(), name);
}

/** 응답의 Set-Cookie에서 특정 쿠키 값을 꺼낸다 */
export function cookieValue(res: request.Response, name: string): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const found = raw?.find((c) => c.startsWith(`${name}=`));
  return found?.split(';')[0]?.slice(name.length + 1);
}

/** 공유 공간을 만들고 다른 사용자를 지정 역할로 초대·가입시킨다 */
export async function sharedWorkspaceWith(
  owner: Client,
  others: { client: Client; role: 'ADMIN' | 'MEMBER' | 'VIEWER' }[],
): Promise<string> {
  const ws = await owner.post('/workspaces', { name: '우리 집', type: 'FAMILY' }).expect(201);
  for (const { client, role } of others) {
    const inv = await owner.post(`/workspaces/${ws.body.id}/invitations`, { role }).expect(201);
    await client.post(`/invitations/${inv.body.token}/accept`).expect(200);
  }
  return ws.body.id;
}

/** 모듈 켜기 (의존 모듈 포함) */
export async function enableModules(client: Client, workspaceId: string, keys: string[]): Promise<void> {
  for (const key of keys) {
    await client.put(`/workspaces/${workspaceId}/modules/${key}`, { enabled: true, includeDependencies: true }).expect(200);
  }
}

/** 1x1 PNG (매직 바이트 검사 통과용) */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
