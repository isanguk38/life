import type { EntityType } from './connected';

/**
 * 도메인 이벤트 카탈로그 (Phase 3~4) (docs/EVENT_SPEC.md). Outbox에 같은 트랜잭션으로 기록되고 워커가 Consumer에 전달한다.
 * payload는 이벤트 종류별로 고정한다. 하위 호환이 깨지면 schemaVersion을 올린다.
 */
export interface DomainEventPayloads {
  'transaction.created': { transactionId: string; kind: 'INCOME' | 'EXPENSE'; amount: number; merchant: string | null; occurredOn: string; sourceType: string | null; category: string | null; categorySource: 'MANUAL' | 'MEMORY' | 'DICTIONARY' | 'MODEL' | null };
  'transaction.updated': { transactionId: string; kind: 'INCOME' | 'EXPENSE'; amount: number; merchant: string | null; occurredOn: string; sourceType: string | null; category: string | null; categorySource: 'MANUAL' | 'MEMORY' | 'DICTIONARY' | 'MODEL' | null };
  'transaction.deleted': { transactionId: string };
  'item.deleted': { itemId: string };
  'space.deleted': { spaceId: string };
  'shopping.purchased': { shoppingItemId: string; transactionId: string | null; amount: number | null };
  'task.created': { taskId: string; title: string };
  'task.completed': { taskId: string; title: string; nextTaskId: string | null };
  'task.deleted': { taskId: string };
  'calendar_event.deleted': { eventId: string };
  'maintenance.completed': { ruleId: string; name: string; historyId: string; doneOn: string; nextDueOn: string; cost: number | null; transactionId: string | null };
  'maintenance_rule.deleted': { ruleId: string };
  'subscription.deleted': { subscriptionId: string };
  /** 재고 수량 변동 (Phase 4). belowMin: 변동 후 최소 수량 이하, crossedBelowMin: 이번 변동으로 처음 최소 수량 이하가 됨 */
  'inventory.changed': {
    itemId: string;
    itemName: string;
    delta: number;
    quantityAfter: number;
    minQuantity: number | null;
    reason: string;
    belowMin: boolean;
    crossedBelowMin: boolean;
  };
  /** 스케줄러 일일 작업 (Phase 4): 소비기한 7일 이내 식재료, 하루 한 번 배치마다 */
  'food.expiring': { batchId: string; itemId: string; itemName: string; expiresOn: string; daysLeft: number; storage: string };
  /** 스케줄러 일일 작업: 예정일이 7일 이내(지난 것 포함 30일까지)인 유지보수 */
  'maintenance.due': { ruleId: string; name: string; dueOn: string; daysLeft: number };
  /** 스케줄러 일일 작업: 7일 이내 결제 예정 구독 */
  'subscription.payment_due': { subscriptionId: string; name: string; amount: number; dueOn: string; daysLeft: number };
  /** 앱 안 알림 생성 (Phase 5) → 휴대폰 푸시 전송 Consumer. 같은 dedupeKey로 만든 사용자별 알림 */
  'notification.created': { dedupeKey: string; userIds: string[] };
}

export type DomainEventType = keyof DomainEventPayloads;

/** 엔티티 삭제 이벤트 → Life Graph가 연결을 정리할 엔티티 종류와 id 필드 */
export const ENTITY_DELETED_EVENTS: Partial<Record<DomainEventType, { entity: EntityType; idField: string }>> = {
  'transaction.deleted': { entity: 'transaction', idField: 'transactionId' },
  'item.deleted': { entity: 'item', idField: 'itemId' },
  'space.deleted': { entity: 'space', idField: 'spaceId' },
  'task.deleted': { entity: 'task', idField: 'taskId' },
  'calendar_event.deleted': { entity: 'calendar_event', idField: 'eventId' },
  'maintenance_rule.deleted': { entity: 'maintenance_rule', idField: 'ruleId' },
  'subscription.deleted': { entity: 'subscription', idField: 'subscriptionId' },
};

/** 재시도 한도 (넘으면 Dead Letter) */
export const OUTBOX_MAX_ATTEMPTS = 8;

/** n번째 실패 후 다음 시도까지 대기 (지수 백오프, 최대 10분) */
export function outboxBackoffMs(attempts: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempts - 1), 10 * 60 * 1000);
}
