# Automation Engine (LifeFlow)

> 상태: **Phase 4에서 구현 (2026-12-11).** 코드: `apps/api/src/modules/automation`, `core/scheduler`, `core/notifications`,
> 계약 `packages/contracts/src/automation.ts`. 화면: `apps/web/src/modules/automation/automation-page.tsx`.

## 1. 구성

| 엔진 | 구현 | 역할 |
| --- | --- | --- |
| Trigger Matcher | `AutomationEngine.onEvent` (Outbox Consumer `automation.trigger`), `runDueSchedules` (스케줄러 주기 작업) | 도메인 이벤트·정해진 시간을 켜진 규칙과 맞춰 조건을 평가하고 실행(run)을 만든다 |
| Rule Evaluator | `evaluateCondition`, `renderTemplate`, `resolveActions` (contracts, 순수 함수) | JSON 조건 평가·`{{값}}` 치환. eval·동적 코드 없음 |
| Scheduler | `SchedulerService` | 일일 작업(소비기한·결제일·유지보수 예정 → 이벤트)과 정해진 시간 규칙. `scheduler_runs` PK·`FOR UPDATE SKIP LOCKED`로 중복 실행 방지 |
| Action Executor | `AutomationActions` | 허용 목록의 액션만, 대상 모듈 서비스 공개 메서드로 실행 |
| Run Recorder | `automation_runs`, `automation_run_steps` | 실행·단계별 결과, 실패 원인, 건너뛴 이유 |

실행 흐름: 이벤트/스케줄 → (조건 참이면) `automation_runs` + 단계 행 생성(같은 트랜잭션) → Runner가 `PENDING` 실행을 SKIP LOCKED로 가져와
단계마다 **별도 트랜잭션에서 액션 + 단계 성공 기록**을 함께 커밋 → 전부 성공하면 `SUCCEEDED`.

## 2. 규칙 DSL (v1, 구현)

```json
{
  "version": 1,
  "trigger": { "type": "event", "event": "inventory.changed" },
  "condition": { "field": "crossedBelowMin", "op": "eq", "value": true },
  "actions": [
    { "type": "shopping.add_item", "params": { "name": "{{itemName}}", "quantity": 1, "linkItem": true } }
  ]
}
```

- **trigger**
  - `event`: 아래 트리거 이벤트 중 하나.
  - `schedule`: `{ frequency: daily|weekly|monthly, time: "HH:MM", weekday?: 0~6, day?: 1~31 }`. Workspace 시간대 기준이며, 그 달에 없는 날이면 말일에 실행한다.
    cron 문자열 대신 이 구조를 쓴다 (편집·검증이 쉽고 생활 일정에는 충분하다).
  - `manual`: 사람이 "지금 실행"을 누를 때.
- **condition**: 연산자 `eq, neq, gt, gte, lt, lte, contains, exists`, 결합자 `all`, `any`, `not`. 최대 3단계, 비교 10개까지.
  - `field`는 트리거 이벤트가 공개한 필드만 쓸 수 있다 (`AUTOMATION_TRIGGER_EVENTS[event].fields`). 필드 종류별로 허용 연산자와 값 종류를 검증한다.
  - 정해진 시간·직접 실행 규칙에는 조건을 둘 수 없다.
  - 값이 없으면 비교는 거짓이다 (`neq`, `exists`는 예외). 형 변환은 하지 않는다.
- **템플릿**: `{{필드}}`, `{{today}}` 값 치환만 한다. 금액은 천 단위로, 선택지는 이름으로 바꾼다. 치환 결과를 다시 해석하지 않는다.
  저장할 때 모르는 변수는 거부하고, 치환 뒤에는 길이 제한에 맞게 자른다.
- **actions** (허용 목록, 1~5개)

| type | 대상 모듈 | 동작 |
| --- | --- | --- |
| `notification.create` | (자동화) | 모든 멤버 또는 규칙 주인에게 앱 안 알림. 멱등 키는 단계 id |
| `tasks.create_task` | tasks | 할 일 생성 (마감 = 실행일 + N일, 담당 없음/규칙 주인) |
| `shopping.add_item` | shopping | 장보기 추가. 같은 물건이나 같은 이름이 이미 살 것 목록에 있으면 추가하지 않는다. 트리거에 `itemId`가 있으면 그 물건에 연결한다 |

**트리거 이벤트**

| 이벤트 | 필드 |
| --- | --- |
| `inventory.changed` | itemName, quantityAfter, delta, minQuantity, belowMin, crossedBelowMin, reason |
| `food.expiring` (매일 아침) | itemName, daysLeft, expiresOn, storage |
| `transaction.created` | kind, amount, merchant, category, categorySource(직접·기억·사전·AI 분류), occurredOn |
| `subscription.payment_due` (매일 아침) | name, amount, daysLeft, dueOn |
| `maintenance.due` (매일 아침) | name, daysLeft, dueOn |
| `maintenance.completed` | name, cost, doneOn, nextDueOn |
| `task.created`, `task.completed` | title |
| `vehicle.due` (매일 아침, Phase 6) | name, kind(정기 검사·보험), daysLeft, dueOn |
| `document.expiring` (매일 아침, Phase 6) | title, category, daysLeft, expiresOn |

규칙을 저장할 때 Zod 스키마와 의미 검증(`definitionIssues`)을 함께 통과해야 한다.
트리거 이벤트를 내는 모듈과 액션 대상 모듈이 꺼져 있으면 409 `MODULE_DISABLED`로 거부한다.

## 3. 안전장치 (구현)

| 위험 | 대책 |
| --- | --- |
| 임의 코드 실행 | eval·Function·동적 SQL 없음. 허용 목록의 액션만 있고, 액션은 모듈 공개 메서드만 호출한다 |
| 권한 상승 | 규칙은 **마지막으로 저장한 사람(owner)** 권한으로 실행한다. 실행 직전마다 owner가 아직 멤버이고 MEMBER 이상인지 확인하고, 아니면 `SKIPPED owner_forbidden` |
| 중복 실행 | `automation_runs(rule_id, trigger_key)` unique. trigger_key는 `event:<id>`, `schedule:<회차>`, `manual:<uuid>` |
| 스케줄러 중복 | 일일 작업은 `scheduler_runs(job, workspace, 날짜)` PK를 작업과 같은 트랜잭션에서 먼저 넣는다. 정해진 시간 규칙은 `FOR UPDATE SKIP LOCKED`로 잡은 뒤 `next_run_at`을 다음 회차로 넘긴다. 놓친 회차는 한 번만 실행한다 |
| 순환 실행 | 자동화가 낸 이벤트(actor=automation)는 causation 깊이 3 이상이거나, 같은 correlation에서 이 규칙이 이미 돌았으면 `SKIPPED loop_detected` |
| 폭주 | 규칙당 1시간 30회(`AUTOMATION_RUNS_PER_HOUR`)를 넘으면 `SKIPPED rate_limited`. 액션마다 DB `statement_timeout` 5초, 트랜잭션 10초 |
| 부분 실패 | 단계 성공 기록이 액션과 같은 트랜잭션이라 성공한 단계는 재실행하지 않는다. 일시 오류는 지수 백오프(5초~30분)로 5회까지 재시도한다. 4xx 오류(모듈 꺼짐 등)는 바로 `FAILED`로 끝내고, 사람이 "실패한 단계부터 다시 시도"를 누른다 |
| 서버 종료 | `RUNNING`으로 5분 넘게 멈춘 실행은 다른 워커가 다시 가져간다. 멱등 키(단계 상태·알림 dedupe_key·장보기 중복 확인)로 안전하게 이어서 실행한다 |

## 4. Dry Run (구현)

`POST /automations/dry-run`는 조건 결과, 사용한 값(지정한 이벤트 → 같은 종류의 최근 실제 이벤트 → 예시 값 순), 채워진 액션, 액션별 모듈 사용 가능 여부를 돌려준다.
**쓰기는 하지 않는다** (e2e로 실행·알림·장보기·할 일·이벤트 수가 그대로인지 확인).

## 5. 편집기

React Flow 노드 편집기 대신 **WHEN → IF → THEN 단계형 폼**으로 구현했다. v1 규칙은 한 줄짜리 흐름(트리거 1개 → 조건 → 액션 목록)이라
노드 캔버스가 정보를 더하지 않고, 모바일 Bottom Sheet에서도 그대로 쓸 수 있기 때문이다.

- 트리거를 고르면 그 이벤트의 필드로 조건 값 목록이 바뀐다. 필드 종류에 맞는 연산자와 값 입력(숫자·금액·예/아니오·선택지)이 나온다.
- "값 넣기" 칩을 누르면 마지막으로 누른 입력칸에 `{{필드}}`를 넣는다.
- 템플릿 갤러리 9종: 재고 부족 → 장보기, 소비기한 3일 전 알림, 구독 결제 하루 전 알림, 유지보수 당일 → 할 일, 큰 지출 알림, 식비 3만 원 이상 알림(Phase 4.5 자동 분류와 함께), 매주 토요일 청소 할 일, 문서 만료 30일 전 알림, 자동차 검사·보험 7일 전 알림 (Phase 6).
- 편집기는 평평한 all/any 조건만 만든다. API로 만든 여러 단계 조건은 그대로 보존하고 "지우고 새로 만들기"만 제공한다.

## 5.1 Phase 5 연결

- `notification.create` 액션으로 만든 알림은 `notification.created` 이벤트로 **휴대폰 알림(Web Push)**까지 간다 (SHARED_LIFE §5). 벨은 실시간 신호로 바로 갱신된다.
- 규칙을 저장하는 사람이 트리거·액션 모듈을 볼 수 없으면(공개 범위) 403 `MODULE_RESTRICTED`.

## 6. 예정

- 알림 받기 설정(notification_preferences), 액션 추가(일정 만들기, 재고 조정, 지출 기록), 여러 단계 조건 편집 UI.
