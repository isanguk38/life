import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { DomainEventPayloads, DomainEventType } from '@life-os/contracts';
import type { Prisma } from '@life-os/database';
import type { PrismaService, Tx } from '../../infrastructure/prisma.service';

export interface EventActor {
  type: 'user' | 'automation' | 'system';
  id: string | null;
}

/** 워커가 Consumer에 넘기는 이벤트 (EVENT_SPEC §1 봉투) */
export interface DomainEvent<T extends DomainEventType = DomainEventType> {
  id: string;
  type: T;
  schemaVersion: number;
  workspaceId: string;
  aggregateType: string;
  aggregateId: string;
  occurredAt: string;
  actor: EventActor;
  correlationId: string;
  causationId: string | null;
  payload: DomainEventPayloads[T];
}

export interface PublishOptions {
  actor?: EventActor;
  /** 이 이벤트를 일으킨 이벤트 (Consumer가 다른 이벤트를 낼 때) */
  causedBy?: Pick<DomainEvent, 'id' | 'correlationId'>;
}

/**
 * Transactional Outbox 발행. 반드시 도메인 변경과 **같은 트랜잭션(tx)**으로 기록한다 →
 * 변경이 롤백되면 이벤트도 없고, 커밋되면 이벤트도 반드시 남는다. 실제 전달은 OutboxProcessor가 한다.
 */
@Injectable()
export class EventsService {
  async publish<T extends DomainEventType>(
    tx: Tx,
    workspaceId: string,
    type: T,
    aggregate: { type: string; id: string },
    payload: DomainEventPayloads[T],
    options: PublishOptions = {},
  ): Promise<string> {
    const id = randomUUID();
    await tx.outboxEvent.create({
      data: {
        id,
        workspaceId,
        type,
        schemaVersion: 1,
        aggregateType: aggregate.type,
        aggregateId: aggregate.id,
        actorType: options.actor?.type ?? 'user',
        actorId: options.actor?.id ?? null,
        correlationId: options.causedBy?.correlationId ?? id,
        causationId: options.causedBy?.id ?? null,
        payload: payload as unknown as Prisma.InputJsonValue,
      },
    });
    return id;
  }

  /**
   * 이 이벤트가 몇 단계의 이벤트 연쇄 끝에 생겼는지 (사용자 행동 = 0). max를 넘으면 더 세지 않는다.
   * 자동화가 자기가 만든 이벤트로 계속 다시 도는 것을 막는 데 쓴다.
   */
  /** 상태 확인·지표용 (Phase 7): 처리 대기, 5분 넘게 밀린 것, 재시도 한도 초과 */
  async backlog(db: Tx | PrismaService, now = new Date()): Promise<{ pending: number; overdue: number; dead: number }> {
    const overdueBefore = new Date(now.getTime() - 5 * 60_000);
    const [pending, overdue, dead] = await Promise.all([
      db.outboxEvent.count({ where: { status: { in: ['PENDING', 'PROCESSING'] } } }),
      db.outboxEvent.count({ where: { status: { in: ['PENDING', 'PROCESSING'] }, nextAttemptAt: { lt: overdueBefore } } }),
      db.outboxEvent.count({ where: { status: 'DEAD' } }),
    ]);
    return { pending, overdue, dead };
  }

  async causationDepth(db: Tx | PrismaService, causationId: string | null, max: number): Promise<number> {
    let depth = 0;
    let cause = causationId;
    while (cause && depth <= max) {
      depth++;
      const parent = await db.outboxEvent.findUnique({ where: { id: cause }, select: { causationId: true } });
      cause = parent?.causationId ?? null;
    }
    return depth;
  }

  /** Dry Run용: 이 Workspace의 이벤트 payload (eventId가 있으면 그것, 없으면 같은 종류의 최근 이벤트) */
  async findPayload(
    db: Tx | PrismaService,
    workspaceId: string,
    type: string,
    eventId?: string,
  ): Promise<{ id: string; payload: Record<string, unknown> } | null> {
    const row = await db.outboxEvent.findFirst({
      where: { workspaceId, type, ...(eventId ? { id: eventId } : {}) },
      orderBy: { occurredAt: 'desc' },
      select: { id: true, payload: true },
    });
    return row ? { id: row.id, payload: (row.payload ?? {}) as Record<string, unknown> } : null;
  }
}
