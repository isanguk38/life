import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { DomainEventType, OUTBOX_MAX_ATTEMPTS, outboxBackoffMs } from '@life-os/contracts';
import { env } from '../../infrastructure/env';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import type { DomainEvent } from './events.service';

/** 이벤트 Consumer. handle은 Consumer 전용 트랜잭션 안에서 실행되고, 같은 이벤트는 한 번만 처리된다 */
export interface EventConsumer {
  /** 멱등 키의 일부 (processed_events.consumer). 바꾸면 이전 처리 기록과 연결이 끊긴다 */
  readonly name: string;
  readonly handles: readonly DomainEventType[];
  handle(tx: Tx, event: DomainEvent): Promise<void>;
}

interface ClaimedRow {
  id: string;
  workspace_id: string;
  type: string;
  schema_version: number;
  aggregate_type: string;
  aggregate_id: string;
  actor_type: string;
  actor_id: string | null;
  correlation_id: string;
  causation_id: string | null;
  payload: unknown;
  attempts: number;
  occurred_at: Date;
}

/** 처리 중(PROCESSING)으로 이 시간 넘게 멈춘 이벤트는 프로세스가 죽은 것으로 보고 다시 가져간다 */
const STALE_LOCK_SECONDS = 300;

/**
 * Outbox 릴레이 + 디스패처 (EVENT_SPEC §2).
 * - 가져가기: `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)` → 여러 워커가 동시에 돌아도 같은 이벤트를 나눠 갖지 않는다.
 * - 전달: at-least-once. Consumer마다 별도 트랜잭션에서 processed_events(consumer, event_id)를 먼저 넣고(이미 있으면 건너뜀) 처리한다
 *   → 처리 실패 시 기록도 롤백되어 재시도된다. 성공한 Consumer는 재시도 때 건너뛴다.
 * - 실패: 지수 백오프로 재시도, OUTBOX_MAX_ATTEMPTS회 넘으면 DEAD (관리 화면에서 확인·재시도).
 * - 순서: 발생 시각 순으로 가져와 한 워커 안에서는 차례로 처리한다. (워커 여러 개일 때 집계 단위 순서는 보장하지 않으며
 *   현재 Consumer는 순서에 의존하지 않도록 만든다.)
 */
@Injectable()
export class OutboxProcessor implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxProcessor.name);
  private readonly consumers: EventConsumer[] = [];
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private stopped = false;

  constructor(private readonly prisma: PrismaService) {}

  register(consumer: EventConsumer): void {
    if (this.consumers.some((c) => c.name === consumer.name)) throw new Error(`중복 Consumer 이름: ${consumer.name}`);
    this.consumers.push(consumer);
  }

  onApplicationBootstrap(): void {
    if (env().OUTBOX_WORKER !== 'inline') return;
    const tick = () => {
      if (this.stopped) return;
      this.running = this.drain(200)
        .catch((e: unknown) => this.logger.error(`Outbox 처리 오류: ${e instanceof Error ? e.message : String(e)}`))
        .finally(() => {
          this.running = null;
          if (!this.stopped) this.timer = setTimeout(tick, env().OUTBOX_POLL_MS);
        });
    };
    this.timer = setTimeout(tick, env().OUTBOX_POLL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  /** 지금 처리할 수 있는 이벤트를 모두 처리한다 (최대 maxBatches × 20건). 처리한 이벤트 수를 돌려준다 */
  async drain(maxBatches = 50): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const n = await this.processBatch(20);
      total += n;
      if (n < 20) break;
    }
    return total;
  }

  async processBatch(limit: number): Promise<number> {
    const rows = await this.prisma.$queryRaw<ClaimedRow[]>`
      UPDATE outbox_events SET status = 'PROCESSING', locked_at = now()
      WHERE id IN (
        SELECT id FROM outbox_events
        WHERE (status = 'PENDING' AND next_attempt_at <= now())
           OR (status = 'PROCESSING' AND locked_at < now() - make_interval(secs => ${STALE_LOCK_SECONDS}))
        ORDER BY occurred_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, workspace_id, type, schema_version, aggregate_type, aggregate_id, actor_type, actor_id,
                correlation_id, causation_id, payload, attempts, occurred_at`;
    rows.sort((a, b) => a.occurred_at.getTime() - b.occurred_at.getTime());
    for (const row of rows) await this.dispatch(row);
    return rows.length;
  }

  private async dispatch(row: ClaimedRow): Promise<void> {
    const event: DomainEvent = {
      id: row.id,
      type: row.type as DomainEventType,
      schemaVersion: row.schema_version,
      workspaceId: row.workspace_id,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      occurredAt: row.occurred_at.toISOString(),
      actor: { type: row.actor_type as DomainEvent['actor']['type'], id: row.actor_id },
      correlationId: row.correlation_id,
      causationId: row.causation_id,
      payload: row.payload as DomainEvent['payload'],
    };
    try {
      for (const consumer of this.consumers) {
        if (!consumer.handles.includes(event.type)) continue;
        await this.prisma.$transaction(async (tx) => {
          const claimed = await tx.processedEvent.createMany({ data: [{ consumer: consumer.name, eventId: event.id }], skipDuplicates: true });
          if (claimed.count === 0) return; // 이미 처리한 Consumer (재시도·중복 전달)
          await consumer.handle(tx, event);
        });
      }
      await this.prisma.outboxEvent.update({
        where: { id: event.id },
        data: { status: 'PROCESSED', processedAt: new Date(), lockedAt: null, lastError: null },
      });
    } catch (error) {
      const attempts = row.attempts + 1;
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
      const dead = attempts >= OUTBOX_MAX_ATTEMPTS;
      await this.prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: dead ? 'DEAD' : 'PENDING',
          attempts,
          lastError: message,
          lockedAt: null,
          nextAttemptAt: new Date(Date.now() + outboxBackoffMs(attempts)),
        },
      });
      this.logger.warn(`이벤트 처리 실패 ${event.type} (${event.id}) ${attempts}회${dead ? ' → DEAD' : ''}: ${message}`);
    }
  }
}
