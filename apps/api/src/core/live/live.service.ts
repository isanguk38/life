import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { getModule, type LiveChangeDto, liveScopeOfAction } from '@life-os/contracts';
import { Client } from 'pg';
import { Observable, Subscriber } from 'rxjs';
import { env } from '../../infrastructure/env';
import { PrismaService } from '../../infrastructure/prisma.service';
import { ModuleRegistryService } from '../module-registry/module-registry.service';
import type { WorkspaceRole } from '@life-os/database';

const CHANNEL = 'lifeos_live';
/** 연결마다 멤버십·역할·공개 범위를 다시 확인하는 간격 */
const RECHECK_MS = 60_000;
/** 프록시가 끊지 않도록 보내는 빈 신호 간격 */
const HEARTBEAT_MS = 25_000;

interface LiveClient {
  workspaceId: string;
  userId: string;
  /** 볼 수 없는 모듈 (공개 범위). 주기적으로 갱신 */
  hidden: Set<string>;
  out: Subscriber<{ data: LiveChangeDto | { scope: 'ping'; action: 'ping' } }>;
}

/**
 * 실시간 변경 알림 (Phase 5). DB 트리거가 커밋 시 NOTIFY 'lifeos_live' {w, a, to?}를 보내면
 * 이 프로세스의 LISTEN 연결 하나가 받아 그 공간의 SSE 연결들에 "범위 + action"만 전달한다 (데이터 내용 없음).
 * 화면은 신호를 받으면 해당 범위를 API로 다시 불러온다 → 권한 검사는 기존 API가 그대로 한다.
 * LISTEN 연결은 첫 SSE 클라이언트가 붙을 때 연다 (워커 프로세스는 열지 않는다).
 */
@Injectable()
export class LiveService implements OnApplicationShutdown {
  private readonly logger = new Logger(LiveService.name);
  private readonly clients = new Set<LiveClient>();
  private pg: Client | null = null;
  private connecting: Promise<void> | null = null;
  private closed = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleRegistryService,
  ) {}

  private async hiddenModules(workspaceId: string, role: WorkspaceRole): Promise<Set<string>> {
    const list = await this.modules.list(workspaceId, this.prisma, role);
    return new Set(list.filter((m) => !m.visible).map((m) => m.key));
  }

  private ensureListener(): Promise<void> {
    if (this.pg || this.closed) return Promise.resolve();
    this.connecting ??= (async () => {
      const client = new Client({ connectionString: env().DATABASE_URL });
      client.on('notification', (msg) => this.dispatch(msg.payload));
      client.on('error', (err) => {
        this.logger.warn(`실시간 LISTEN 연결 오류: ${err.message}`);
        this.pg = null;
        client.end().catch(() => undefined);
        // 연결이 남아 있으면 다시 연결 (EventSource는 스스로 다시 붙고, 붙을 때 전부 다시 불러온다)
        if (this.clients.size && !this.closed) setTimeout(() => void this.ensureListener(), 3_000);
      });
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
      this.pg = client;
      this.logger.log('실시간 동기화 LISTEN 시작');
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private dispatch(raw: string | undefined): void {
    if (!raw) return;
    let msg: { w?: string; a?: string; to?: string };
    try {
      msg = JSON.parse(raw) as typeof msg;
    } catch {
      return;
    }
    if (!msg.w || !msg.a) return;
    const scope = liveScopeOfAction(msg.a);
    for (const c of this.clients) {
      if (c.workspaceId !== msg.w) continue;
      if (msg.a === 'notification' && msg.to !== c.userId) continue; // 알림은 받는 사람에게만
      if (getModule(scope) && c.hidden.has(scope)) continue; // 볼 수 없는 모듈의 변경은 보내지 않는다
      c.out.next({ data: { scope, action: msg.a } });
    }
  }

  /** SSE 스트림. 멤버십은 WorkspaceGuard가 연결할 때 확인했고, 이후 RECHECK_MS마다 다시 확인한다 */
  stream(workspaceId: string, userId: string, role: WorkspaceRole): Observable<{ data: LiveChangeDto | { scope: 'ping'; action: 'ping' } }> {
    return new Observable((out) => {
      const client: LiveClient = { workspaceId, userId, hidden: new Set(), out };
      let stopped = false;
      void (async () => {
        try {
          client.hidden = await this.hiddenModules(workspaceId, role);
          await this.ensureListener();
          if (!stopped) this.clients.add(client);
        } catch (err) {
          out.error(err);
        }
      })();
      const heartbeat = setInterval(() => out.next({ data: { scope: 'ping', action: 'ping' } }), HEARTBEAT_MS);
      const recheck = setInterval(() => {
        void (async () => {
          const m = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { role: true } });
          if (!m) return out.complete(); // 내보내졌으면 끊는다
          client.hidden = await this.hiddenModules(workspaceId, m.role);
        })().catch(() => undefined);
      }, RECHECK_MS);
      return () => {
        stopped = true;
        clearInterval(heartbeat);
        clearInterval(recheck);
        this.clients.delete(client);
      };
    });
  }

  /** 테스트·상태 확인용 */
  connectionCount(): number {
    return this.clients.size;
  }

  async onApplicationShutdown(): Promise<void> {
    this.closed = true;
    for (const c of this.clients) c.out.complete();
    this.clients.clear();
    await this.pg?.end().catch(() => undefined);
  }
}

