# Domain Event Spec

> 상태: **Phase 3에서 구현 (2026-12-11).** 코드: `apps/api/src/core/events`, 카탈로그 `packages/contracts/src/events.ts`.
> 감사 로그(`audit_logs`)는 이벤트와 별개이며 사람이 읽는 이력이다.

## 1. 봉투(Envelope)

```ts
interface DomainEvent<T> {
  id: string;            // UUID v4, 전역 고유 → Consumer 멱등 키
  type: string;          // 'transaction.created'
  schemaVersion: number; // payload 스키마 버전 (하위 호환 깨지면 +1)
  workspaceId: string;
  aggregateType: string; // 'transaction'
  aggregateId: string;
  occurredAt: string;    // ISO-8601 UTC
  actor: { type: 'user' | 'automation' | 'system'; id: string | null };
  causationId: string | null; // 이 이벤트를 유발한 이벤트 ID (순환 방지에 사용)
  correlationId: string;      // 하나의 사용자 행동에서 파생된 이벤트 묶음 (첫 이벤트는 자기 id)
  payload: T;
}
```

payload 타입은 `DomainEventPayloads`(contracts)에 이벤트 종류별로 고정한다.

## 2. 전달 보장 (구현)

1. **Transactional Outbox**: 도메인 변경과 **같은 트랜잭션(tx)**에서 `EventsService.publish(tx, …)`로 `outbox_events`에 INSERT.
   변경이 롤백되면 이벤트도 없다 (e2e: 검증 실패 요청은 이벤트를 남기지 않음).
2. **Relay + Dispatch**(`OutboxProcessor`): `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING`으로
   `PENDING`(재시도 시각 도래) 또는 5분 넘게 멈춘 `PROCESSING` 이벤트를 20건씩 가져와 발생 순으로 Consumer에 전달한다.
   - Redis/BullMQ 대신 **PostgreSQL 폴링**으로 구현했다 (추가 인프라 없음). 1초마다(`WORKER_POLL_MS`) 돈다. `BACKGROUND_WORKER=inline`이면 API 프로세스 안에서,
     Compose 배포에서는 별도 워커(`node dist/worker.js`)에서 돈다. 여러 프로세스가 동시에 돌아도 SKIP LOCKED로 같은 이벤트를 나눠 갖지 않는다.
   - 테스트는 `BACKGROUND_WORKER=off`로 두고 `OutboxProcessor.drain()`을 직접 호출해 결과를 결정적으로 확인한다.
3. 전달은 **at-least-once**. Consumer마다 **별도 트랜잭션**에서 `processed_events(consumer, event_id)`를 먼저 넣고(이미 있으면 건너뜀) 처리한다
   → 처리 실패 시 기록도 롤백되어 재시도되고, 이미 성공한 Consumer는 재시도·중복 전달 때 건너뛴다.
4. 재시도: 실패하면 `attempts + 1`, 지수 백오프(1초 × 2^(n-1), 최대 10분). **8회** 실패하면 `status = DEAD`.
   관리자는 `GET /workspaces/:id/events/stats`로 확인하고 `POST /workspaces/:id/events/:eventId/retry`로 다시 시도한다.
5. 순서: 한 워커 안에서는 발생 순으로 처리하지만, 워커가 여러 개면 집계 단위 순서를 보장하지 않는다.
   그래서 Consumer는 **payload가 아니라 원본의 현재 상태를 다시 읽어** 판단하도록 만든다 (예: 구독 결제 연결).

## 3. 이벤트 카탈로그 (v1, 구현된 것)

| type | 발행 | payload | Consumer |
| --- | --- | --- | --- |
| transaction.created / transaction.updated | finance (직접 입력·결제 알림·장보기·유지보수 비용·자동차 비용) | transactionId, kind, amount, merchant, occurredOn, sourceType, category(이름), categorySource | `subscription.payment-matcher` |
| transaction.deleted | finance | transactionId | `subscription.payment-matcher`, `graph.cleanup` |
| item.deleted / space.deleted | inventory / space | itemId / spaceId | `graph.cleanup` |
| task.created / task.completed / task.deleted | tasks | taskId, title, (nextTaskId) | `graph.cleanup`(deleted), `automation.trigger`(created·completed) |
| calendar_event.deleted | calendar | eventId | `graph.cleanup` |
| maintenance.completed | maintenance | ruleId, historyId, name, cost, doneOn, nextDueOn, transactionId | `automation.trigger` |
| inventory.changed | inventory (모든 재고 변동) | itemId, itemName, quantityAfter, delta, minQuantity, belowMin, crossedBelowMin, reason | `automation.trigger` |
| food.expiring | food 일일 작업 (7일 안) | batchId, itemId, itemName, daysLeft, expiresOn, storage | `automation.trigger` |
| subscription.payment_due | subscription 일일 작업 (7일 안) | subscriptionId, name, amount, daysLeft, dueOn | `automation.trigger` |
| maintenance.due | maintenance 일일 작업 (30일 지남 ~ 7일 안) | ruleId, name, daysLeft, dueOn | `automation.trigger` |
| maintenance_rule.deleted / subscription.deleted | maintenance / subscription | ruleId / subscriptionId | `graph.cleanup` |
| vehicle.due | vehicle 일일 작업 (검사·보험 만료 30일 안 ~ 7일 지남) | vehicleId, name, kind(inspection·insurance), dueOn, daysLeft | `automation.trigger` |
| document.expiring | documents 일일 작업 (만료 30일 안 ~ 7일 지남) | documentId, title, category, expiresOn, daysLeft | `automation.trigger` |
| vehicle.deleted / document.deleted | vehicle / documents | vehicleId / documentId | `graph.cleanup` |
| notification.created | notifications (앱 안 알림을 1건 이상 만든 트랜잭션) | dedupeKey, userIds | `push.deliver` |

**Consumer**
- `subscription.payment-matcher`: 지출 거래의 결제한 곳(공백·대소문자 무시)이 이용 중 구독과 같고 금액이 ±20% 안이면 `subscription_payments` + `entity_links(transaction → subscription, pays)`.
  거래가 수정되어 더 이상 맞지 않거나 삭제되면 연결을 푼다. 구독 모듈이 꺼져 있으면 아무것도 바꾸지 않는다.
- `graph.cleanup`: 삭제 이벤트의 엔티티가 들어간 `entity_links`를 모두 지운다.
- `push.deliver` (Phase 5): 받는 사람들의 **아직 안 읽은** 해당 알림을 다시 읽어 등록된 기기로 Web Push 발송. 404/410·5번 연속 실패 구독은 삭제. VAPID 미설정이면 아무것도 하지 않는다. 발송 실패는 다시 던지지 않는다.
- `automation.trigger`: 이벤트와 맞는 켜진 규칙의 조건을 평가해 실행을 만든다 (AUTOMATION_ENGINE §1). 실행 자체는 같은 워커의 Runner가 한다.

일일 작업 이벤트는 Workspace 시간대 아침 7시 이후 첫 tick에 공간마다 하루 한 번 낸다 (`scheduler_runs`). 자동화가 만든 변경의 이벤트는 actor가 automation이고 causation·correlation을 이어 받는다.

**예정**: budget.exceeded, workspace.module_enabled/disabled (해당 기능과 함께).

건강 기록은 개인 정보라 이벤트를 내지 않는다. 나만의 모듈·배치도도 Phase 6에서는 이벤트를 내지 않는다 (자동화 트리거는 예정).

## 4. 모듈 간 동기 연동과의 관계

장보기 구매 → 재고·냉장고·지출, 유지보수 비용 → 지출은 **같은 DB 트랜잭션 안의 공개 서비스 메서드 호출**을 유지한다.
사용자가 누른 순간 결과(입고 수량, 지출 기록)를 바로 보여줘야 하고, 취소 보정까지 한 트랜잭션으로 묶는 편이 단순하고 안전하기 때문이다.
멱등성은 조건부 상태 갱신으로 보장하고, 취소는 반대 movement·배치 정리·거래 `voided_at` 표시로 보정한다.

이벤트는 **결과를 기다릴 필요가 없는 파생 연동**(구독 결제 연결, 연결 정리, Phase 4 자동화 트리거)에 쓴다.
동기 연동으로 만든 거래도 `transaction.created`를 발행하므로 Consumer는 출처와 상관없이 같은 방식으로 반응한다.
