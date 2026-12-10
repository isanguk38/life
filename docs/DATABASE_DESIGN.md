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

## 4. Phase 2 테이블 (구현됨)

| 테이블 | 소유 모듈 | 요점 |
| --- | --- | --- |
| financial_accounts | finance | 카드·통장 구분용. (workspace, name) unique, 보관(`archived_at`). 잔액은 관리하지 않음 (`opening_balance`는 미사용 0). 삭제 시 거래의 `account_id`는 NULL |
| transaction_categories | finance | (workspace, kind, name) unique. 기본 카테고리는 첫 조회 시 `createMany skipDuplicates`로 생성 |
| transactions | finance | `amount` BigInt > 0 + `currency`, `occurred_on` DATE, `source_type/source_id`(장보기 등 출처), `voided_at`(출처 취소 시 무효 표시, 삭제하지 않음) |
| budgets | finance | 카테고리당 하나 (`category_id` unique), 월 예산 |
| spaces | space | 자기 참조 트리(`parent_id`, onDelete Restrict), 최대 깊이 6, 자기 자신 부모 금지 CHECK |
| items | inventory | 종류 ASSET/CONSUMABLE/FOOD, `quantity` ≥ 0 CHECK, `min_quantity`, `purchase_price` BigInt, `image_file_id`, `version`(낙관적 잠금) |
| inventory_movements | inventory | `delta` ≠ 0 CHECK, 사유(STOCK_IN/CONSUME/DISCARD/ADJUST/PURCHASE/PURCHASE_REVERT), 출처 |
| food_batches | food | 구매 단위 배치: `initial_quantity`, `quantity` ≤ initial CHECK, `discarded_quantity`, 보관, 소비기한, 개봉일, 상태 |
| shopping_items | shopping | OPEN/PURCHASED, 구매 시 `purchase_amount`·`transaction_id`·`food_batch_id`·`stocked_quantity` 기록(취소 보정용) |
| files | files | `storage_key` unique (`workspaces/{ws}/{id}`), MIME·크기·용도 |

계획 대비 변경: `item_categories` → items.category 텍스트, `inventories`/`inventory_batches` → items.quantity + food_batches,
`shopping_lists`+`shopping_list_items` → shopping_items 단일 목록, `item_histories` → inventory_movements + audit_logs.

### 4.1 Phase 2 정합성 규칙

- **재고**: `items.quantity` = Σ `inventory_movements.delta`. 수량 변경은 `InventoryService.applyMovement` 하나뿐이며,
  감소는 `UPDATE ... WHERE quantity >= n` 조건부 갱신(0행 → 409 `INVENTORY_INSUFFICIENT`) + movement 삽입을 한 트랜잭션에서 한다.
- **식재료**: FOOD 물건의 수량 = ACTIVE 배치 수량 합계. FOOD 물건은 수동 입출고를 막는다(409 `ITEM_MANAGED_BY_FOOD`).
- **장소 트리**: 변경 시 `pg_advisory_xact_lock(hashtext('spaces:'+workspace))`로 Workspace 단위 직렬화 후 순환·깊이 검사.
- **장보기 구매/취소**: `OPEN→PURCHASED` 조건부 갱신(0행 → `alreadyProcessed`), 취소는 `purchased_at` 일치 조건으로 한 번만.
- 동시성 테스트: `apps/api/test/life-concurrency.e2e-spec.ts`.

## 5. 이후 Phase 테이블 (예정)

| Phase | 테이블 |
| --- | --- |
| 3 | entity_links, outbox_events, processed_events, calendar_events, recurrence_rules, tasks, task_histories, maintenance_rules, maintenance_histories, subscriptions, subscription_payments, idempotency_keys |
| 4 | automation_rules, automation_runs, automation_run_steps, notifications, notification_preferences |
| 5 | qr_codes, qr_access_logs, push_subscriptions |
| 6 | health_records, workout_records, vehicles, vehicle_maintenances, documents, document_versions, space_layouts, custom_module_definitions |

### 5.1 Phase 3 Life Graph

- `entity_links(workspace_id, source_type, source_id, target_type, target_id, relation, created_by, created_at)`,
  `(workspace_id, source_type, source_id, relation, target_type, target_id)` unique.
- 연결 생성 시 양쪽 엔티티 존재·동일 Workspace를 각 모듈 서비스로 검증한다. 엔티티 삭제 이벤트 수신 시 링크 정리.
