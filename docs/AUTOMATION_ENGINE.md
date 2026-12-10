# Automation Engine (LifeFlow)

> 상태: **설계 확정, 구현은 Phase 4.** Phase 1에는 실행 코드가 없다.

## 1. 구성

| 엔진 | 역할 |
| --- | --- |
| Trigger Matcher | 도메인 이벤트·스케줄을 활성 규칙과 매칭 |
| Rule Evaluator | JSON DSL 조건을 순수 함수로 평가 (eval 금지) |
| Scheduler | cron/반복 일정 → `automation.scheduled` 트리거 생성, 분산 잠금으로 중복 실행 방지 |
| Action Executor | 허용 목록의 액션만 실행, 각 액션은 대상 모듈 서비스 호출 |
| Run Recorder | `automation_runs`, `automation_run_steps`에 결과·실패 원인 기록 |

## 2. 규칙 DSL (v1)

```json
{
  "version": 1,
  "trigger": { "type": "event", "event": "inventory.changed" },
  "condition": {
    "all": [
      { "field": "payload.quantityAfter", "op": "lte", "value": 0 }
    ]
  },
  "actions": [
    { "type": "shopping.add_item", "params": { "name": "{{payload.itemName}}", "quantity": 1 } }
  ]
}
```

- trigger.type: `event` | `schedule`(cron + timezone) | `manual`
- 조건 연산자: `eq, neq, gt, gte, lt, lte, contains, exists`, 결합자 `all`(AND), `any`(OR), `not`
- `field`는 이벤트 payload의 허용된 경로만 (이벤트별 JSON Schema로 검증)
- 템플릿 `{{ }}`는 값 치환만 지원 (표현식 평가 없음)
- 규칙 저장 시 Zod + 이벤트 스키마로 검증, 호환되지 않는 trigger/condition/action 조합 거부

## 3. 안전장치

| 위험 | 대책 |
| --- | --- |
| 임의 코드 실행 | eval/Function/동적 SQL 금지, 액션 허용 목록 |
| 권한 상승 | 실행 시점에 규칙 작성자의 현재 역할 재검증 (MEMBER 미만이면 실행 중단) |
| 중복 실행 | `automation_runs(rule_id, trigger_event_id)` unique |
| 순환 실행 | 이벤트 `causationId` 체인 깊이 ≤ 3, 같은 규칙이 같은 correlation에서 재트리거 금지 |
| 폭주 | 규칙당 분당/일당 실행 횟수 제한, 실행 시간 제한(액션당 5초, 전체 30초) |
| 부분 실패 | 액션별 결과 기록, 실패 액션만 재시도(백오프), 성공한 액션 재실행 금지(액션별 멱등 키) |
| 서버 종료 | BullMQ 작업 재전달 + 멱등 키로 안전 재실행 |

## 4. Dry Run

규칙과 샘플(또는 최근 실제) 이벤트로 조건 평가 결과와 실행될 액션 목록을 반환하되 어떤 쓰기도 하지 않는다.

## 5. 편집기

React Flow 기반 WHEN → IF → THEN 노드 편집기. 노드 연결 시 호환성 검사(이벤트 payload 필드 목록으로 조건 필드 자동완성).
템플릿 갤러리 제공(예: "재고 0 → 장보기 추가", "소비기한 3일 전 알림").
