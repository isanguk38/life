import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { DomainEventPayloads, DomainEventType } from '@life-os/contracts';
import type { Prisma } from '@life-os/database';
import type { Tx } from '../../infrastructure/prisma.service';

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
}
