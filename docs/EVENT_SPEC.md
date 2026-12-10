# Domain Event Spec

> 상태: **설계 확정, 구현은 Phase 3.** Phase 1에는 이벤트 발행 코드가 없다.
> Phase 1의 감사 로그(`audit_logs`)는 이벤트와 별개이며 사람이 읽는 이력이다.

## 1. 봉투(Envelope)

```ts
interface DomainEvent<T> {
  id: string;            // UUID v4, 전역 고유 → Consumer 멱등 키
  type: string;          // 'inventory.depleted'
  schemaVersion: number; // payload 스키마 버전 (하위 호환 깨지면 +1)
  workspaceId: string;
  occurredAt: string;    // ISO-8601 UTC
  actor: { type: 'user' | 'automation' | 'system'; id: string | null };
  causationId?: string;  // 이 이벤트를 유발한 이벤트/자동화 실행 ID (순환 방지에 사용)
  correlationId: string; // 하나의 사용자 행동에서 파생된 이벤트 묶음
  payload: T;
}
```

## 2. 전달 보장

1. **Transactional Outbox**: 도메인 변경과 같은 트랜잭션에서 `outbox_events`에 INSERT.
2. **Relay**(worker): `SELECT ... FOR UPDATE SKIP LOCKED`로 미발행 이벤트를 가져와 BullMQ에 넣고 `published_at` 갱신.
3. 전달은 **at-least-once**. Consumer는 `processed_events(consumer, event_id)` unique 삽입으로 멱등 처리
   — 도메인 변경과 같은 트랜잭션에서 삽입하고, 충돌 시 처리 생략.
4. 재시도: 지수 백오프(최대 8회) → 실패 시 Dead Letter(`outbox_events.status = 'dead'`) + 관리 화면 노출.
5. 순서: 같은 aggregate의 이벤트는 `aggregate_id` 기준 순서 키로 순차 처리.

## 3. 이벤트 카탈로그 (v1)

| type | 발행 모듈 | payload 핵심 필드 |
| --- | --- | --- |
| item.created / item.updated / item.deleted | inventory | itemId, categoryId, spaceId |
| inventory.changed | inventory | inventoryId, delta, quantityAfter, reason |
| inventory.depleted | inventory | inventoryId, itemName |
| food.expiring | food (스케줄러) | batchId, expiresOn, daysLeft |
| shopping.purchased | shopping | listItemId, quantity, amount, currency, idempotencyKey |
| transaction.created | finance | transactionId, amount, currency, categoryId |
| budget.exceeded | finance | budgetId, ratio |
| subscription.payment_due | subscription (스케줄러) | subscriptionId, dueOn, amount |
| maintenance.completed / maintenance.due | maintenance | ruleId, completedAt / dueOn |
| task.completed | tasks | taskId |
| document.expiring | documents (스케줄러) | documentId, expiresOn |
| workspace.module_enabled / module_disabled | core | moduleKey |

## 4. 구매 완료 시나리오 정합성 (Phase 2~3)

**Phase 2 구현 (현재)**: Outbox가 아직 없으므로 Shopping 서비스가 Inventory·Food·Finance의 공개 서비스 메서드를
**같은 DB 트랜잭션**으로 호출한다 (다른 모듈 테이블 직접 접근은 하지 않음). 멱등성은 조건부 상태 갱신으로 보장한다.
취소는 반대 movement(PURCHASE_REVERT), 손대지 않은 배치 삭제 또는 수량 차감, 거래 `voided_at` 표시로 보정한다.
Phase 3에서 아래 이벤트 방식으로 교체한다.

**Phase 3 목표 설계**:

`shopping.purchased`는 클라이언트 Idempotency-Key와 함께 처리한다.

1. Shopping 서비스: `shopping_list_items` 상태를 `purchased`로 조건부 갱신 (`WHERE status = 'open'`), 0행이면 이미 처리됨 → 기존 결과 반환.
2. 같은 트랜잭션에서 outbox에 `shopping.purchased` 기록.
3. Finance Consumer: 이벤트 ID로 멱등 처리 후 `transactions` 생성 + `entity_links(transaction → shopping_item)`.
4. Inventory Consumer: 멱등 처리 후 재고 입고 movement.
5. 구매 취소: `shopping.purchase_reverted` 이벤트 → 각 Consumer가 **보정 레코드**(반대 movement, 지출 취소 표시)를 만든다. 원본 삭제 금지.
