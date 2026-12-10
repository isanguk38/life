# Database Design

원본: `packages/database/prisma/schema.prisma` (모델·컬럼별 `///` 주석 포함).
이 문서는 설계 의도와 정책을 설명한다.

## 1. 공통 규칙

- PK: UUID (`gen_random_uuid()` 대신 Prisma `uuid()`), 추측하기 어려운 식별자.
- 시간: `timestamptz` (UTC 저장, 표시 시 사용자/Workspace timezone 적용).
- 테이블·컬럼명 snake_case.
- 모든 도메인 데이터는 `workspace_id`를 가진다 (사용자 개인 설정·세션 제외).
- 금액: `BigInt` 최소 화폐 단위 + `currency` (ISO 4217). Phase 2 Finance부터 적용.
- 낙관적 잠금이 필요한 엔티티는 `version Int` 컬럼을 두고 `updateMany({ where: { id, version } })`로 갱신한다.

## 2. Phase 1 ERD

```
users 1──* sessions
users 1──* workspace_members *──1 workspaces
workspaces 1──* workspace_invitations
workspaces 1──* workspace_modules *──1 modules
workspaces 1──* dashboards *──1 users      (Workspace당 사용자별 1개)
dashboards 1──* dashboard_widgets
workspaces 1──* audit_logs *──0..1 users   (actor)
```

| 테이블 | 목적 | 주요 제약 |
| --- | --- | --- |
| users | 계정 | `email` unique(소문자 정규화) |
| sessions | refresh token 세션 | `refresh_token_hash` unique, `(user_id)`, `(family_id)` index |
| workspaces | 개인/가족/동거인/사용자 정의 공간 | `version` 낙관적 잠금 |
| workspace_members | 멤버십·역할 | `(workspace_id, user_id)` unique |
| workspace_invitations | 초대 링크 | `token_hash` unique, `used_count <= max_uses` 원자적 증가 |
| modules | 모듈 카탈로그 (코드 레지스트리에서 시작 시 동기화) | PK `key` |
| workspace_modules | Workspace별 모듈 활성화 상태 | PK `(workspace_id, module_key)` |
| dashboards | 사용자별 대시보드 | `(workspace_id, user_id)` unique, `version` |
| dashboard_widgets | 위젯 인스턴스와 배치(lg/sm) | `(dashboard_id)` index |
| audit_logs | 감사 로그 | `(workspace_id, created_at desc)` index |

## 3. 핵심 정책

### 3.1 소유권 전파와 삭제

| 삭제 대상 | 연쇄 동작 |
| --- | --- |
| user | sessions, memberships, dashboards CASCADE / audit_logs.actor SET NULL / invitations.created_by SET NULL |
| workspace | members, invitations, workspace_modules, dashboards, audit_logs CASCADE |
| dashboard | widgets CASCADE |

### 3.2 Owner 불변식

- Workspace마다 OWNER는 정확히 1명. OWNER 역할로의 변경·OWNER 제거·OWNER 탈퇴는 거부한다.
- 소유권 이전은 Phase 5에서 별도 트랜잭션 API로 제공한다.

### 3.3 모듈 활성화

- 비활성화는 `enabled=false`로만 표시한다. 모듈 데이터는 삭제하지 않는다.
- 의존성 검증과 연쇄 활성/비활성은 하나의 트랜잭션에서 수행한다.

### 3.4 대시보드 배치

- 위젯의 `layouts` JSON: `{ "lg": {x,y,w,h}, "sm": {x,y,w,h} }` — Zod로 검증 후 저장.
- 레이아웃 저장은 `version` 기반 낙관적 잠금. 충돌 시 409 `DASHBOARD_VERSION_CONFLICT`.

## 4. 이후 Phase 테이블 (예정)

| Phase | 테이블 |
| --- | --- |
| 2 | spaces, items, item_histories, item_categories, inventories, inventory_batches, inventory_movements, transactions, budgets, financial_accounts, transaction_categories, shopping_lists, shopping_list_items, files |
| 3 | entity_links, outbox_events, processed_events, calendar_events, recurrence_rules, tasks, task_histories, maintenance_rules, maintenance_histories, subscriptions, subscription_payments, idempotency_keys |
| 4 | automation_rules, automation_runs, automation_run_steps, notifications, notification_preferences |
| 5 | qr_codes, qr_access_logs, push_subscriptions |
| 6 | health_records, workout_records, vehicles, vehicle_maintenances, documents, document_versions, space_layouts, custom_module_definitions |

### 4.1 Phase 2 재고 정합성 설계 (선행 결정)

- `inventories.quantity`는 `inventory_movements` 합계와 같아야 한다. 수량 변경은 반드시 movement 삽입과 같은 트랜잭션에서
  `UPDATE inventories SET quantity = quantity - $n WHERE id = $id AND quantity >= $n` 원자적 갱신으로 수행한다 (음수 재고 방지).
- 공간 순환 참조 방지: 부모 변경 시 재귀 CTE로 조상 경로에 자신이 없는지 확인 (같은 트랜잭션, `SERIALIZABLE` 또는 행 잠금).

### 4.2 Phase 3 Life Graph

- `entity_links(workspace_id, source_type, source_id, target_type, target_id, relation, created_by, created_at)`,
  `(workspace_id, source_type, source_id, relation, target_type, target_id)` unique.
- 연결 생성 시 양쪽 엔티티 존재·동일 Workspace를 각 모듈 서비스로 검증한다. 엔티티 삭제 이벤트 수신 시 링크 정리.
