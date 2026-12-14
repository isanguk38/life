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
- 소유권 이전은 `POST /workspaces/:id/ownership` 한 트랜잭션에서 조건부 `updateMany` 2번(현재 OWNER 강등 → 대상 승격)으로 한다. 강등이 0행이면 409 (Phase 5).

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
| transactions | finance | `amount` BigInt > 0 + `currency`, `occurred_on` DATE, `source_type/source_id`(장보기·결제 알림 출처), `voided_at`(출처 취소 시 무효 표시, 삭제하지 않음), `merchant`(결제한 곳), `review_status`(CONFIRMED/PENDING, Phase 2.5) |
| budgets | finance | 카테고리당 하나 (`category_id` unique), 월 예산 |
| spaces | space | 자기 참조 트리(`parent_id`, onDelete Restrict), 최대 깊이 6, 자기 자신 부모 금지 CHECK |
| items | inventory | 종류 ASSET/CONSUMABLE/FOOD, `quantity` ≥ 0 CHECK, `min_quantity`, `purchase_price` BigInt, `image_file_id`, `version`(낙관적 잠금) |
| inventory_movements | inventory | `delta` ≠ 0 CHECK, 사유(STOCK_IN/CONSUME/DISCARD/ADJUST/PURCHASE/PURCHASE_REVERT), 출처 |
| food_batches | food | 구매 단위 배치: `initial_quantity`, `quantity` ≤ initial CHECK, `discarded_quantity`, 보관, 소비기한, 개봉일, 상태 |
| shopping_items | shopping | OPEN/PURCHASED, 구매 시 `purchase_amount`·`transaction_id`·`food_batch_id`·`stocked_quantity` 기록(취소 보정용) |
| files | files | `storage_key` unique (`workspaces/{ws}/{id}`), MIME·크기·용도 |
| capture_enrollments | finance (2.5) | 휴대폰 연결 1회용 코드. `code_hash` unique, `expires_at`(10분), `used_at`(조건부 updateMany로 1회) |
| capture_devices | finance (2.5) | 수집 기기. `token_hash` unique(SHA-256), 등록 사용자, `last_seen_at`, `revoked_at` |
| payment_captures | finance (2.5) | 수집한 알림 원본(마스킹)·결과. (workspace, `dedup_key`) unique, `status` CREATED/NO_AMOUNT/IGNORED/DISMISSED, `transaction_id` unique, `possible_duplicate_of_id`. CHECK: amount > 0, CREATED면 amount·kind 필수 |
| merchant_categories | finance (2.5) | 결제한 곳 → 카테고리 기억. (workspace, merchant) unique, 카테고리 삭제 시 함께 삭제 |

계획 대비 변경: `item_categories` → items.category 텍스트, `inventories`/`inventory_batches` → items.quantity + food_batches,
`shopping_lists`+`shopping_list_items` → shopping_items 단일 목록, `item_histories` → inventory_movements + audit_logs.

### 4.1 Phase 2 정합성 규칙

- **재고**: `items.quantity` = Σ `inventory_movements.delta`. 수량 변경은 `InventoryService.applyMovement` 하나뿐이며,
  감소는 `UPDATE ... WHERE quantity >= n` 조건부 갱신(0행 → 409 `INVENTORY_INSUFFICIENT`) + movement 삽입을 한 트랜잭션에서 한다.
- **식재료**: FOOD 물건의 수량 = ACTIVE 배치 수량 합계. FOOD 물건은 수동 입출고를 막는다(409 `ITEM_MANAGED_BY_FOOD`).
- **장소 트리**: 변경 시 `pg_advisory_xact_lock(hashtext('spaces:'+workspace))`로 Workspace 단위 직렬화 후 순환·깊이 검사.
- **장보기 구매/취소**: `OPEN→PURCHASED` 조건부 갱신(0행 → `alreadyProcessed`), 취소는 `purchased_at` 일치 조건으로 한 번만.
- 동시성 테스트: `apps/api/test/life-concurrency.e2e-spec.ts`.
- **결제 알림 (2.5)**: 알림 1건 = 트랜잭션 1개(수집 기록 + 거래). 같은 알림 동시 전송은 `(workspace_id, dedup_key)` unique 위반으로 한쪽 트랜잭션 전체가 롤백된다.
  사람이 알림 거래를 삭제하면 수집 기록을 `DISMISSED`·`transaction_id=NULL`로 바꿔 재전송 시 다시 만들지 않는다. 테스트: `apps/api/test/capture.e2e-spec.ts`.

## 5. Phase 3 테이블 (구현됨)

| 테이블 | 소유 모듈 | 핵심 |
| --- | --- | --- |
| outbox_events | core/events | 도메인 이벤트 봉투 + status(PENDING/PROCESSING/PROCESSED/DEAD), attempts, next_attempt_at, locked_at. `(status, next_attempt_at)` 인덱스 |
| processed_events | core/events | `(consumer, event_id)` PK — Consumer 멱등 처리 기록 (Workspace FK 없음, 이벤트 id로만) |
| entity_links | core/graph | `(workspace_id, source_type, source_id, relation, target_type, target_id)` unique, 양방향 조회 인덱스 |
| tasks | tasks | 마감일(DATE), 우선순위, 담당자, 반복(열거형), 완료자·완료 시각, `previous_id` unique(반복 1회) |
| calendar_events | calendar | 시작·끝 날짜 + 선택 시각(HH:MM), 반복·반복 종료일. 회차는 저장하지 않고 조회 시 펼침 |
| maintenance_rules | maintenance | 주기(단위·횟수), 기준(COMPLETION/FIXED), next_due_on, last_done_on, version, archived_at. `(workspace_id, name)` unique |
| maintenance_histories | maintenance | 완료일, 메모, 비용·통화, 만든 거래 id |
| subscriptions | subscription | 이름 unique, merchant, 금액(BigInt)·통화, 주기, 결제일·결제 월, 카테고리, 상태 |
| subscription_payments | subscription | 거래 1건 = 결제 1건 (`transaction_id` unique), 결제일, 금액 |

CHECK 제약: 유지보수 주기 1~365, 비용·구독 금액 > 0, 결제일 1~31, 연간이면 결제 월 1~12·월간이면 NULL, 일정 끝 ≥ 시작, 시각 형식, 할 일 `DONE ⇔ completed_at`, outbox attempts ≥ 0.

### 5.1 Phase 3 정합성 규칙

- **이벤트**: 도메인 변경과 같은 트랜잭션에서 outbox INSERT. Consumer는 자기 트랜잭션에서 processed_events를 먼저 넣고 처리 → 실패하면 함께 롤백 (EVENT_SPEC §2).
- **할 일 완료**: `UPDATE tasks SET status='DONE' WHERE id=? AND status='OPEN'` → 0행이면 `alreadyDone`. 다음 할 일은 같은 트랜잭션, `previous_id` unique로 한 번 더 보장.
- **유지보수 완료**: `WHERE version = ?` 조건부 갱신 → 동시 완료는 1건만 성공, 나머지 409.
- **Life Graph**: 연결 생성 시 양쪽 엔티티 존재·동일 Workspace를 소유 모듈 서비스의 공개 메서드로 검증한다 (다른 모듈 테이블 직접 조회 안 함). 엔티티 삭제 이벤트 수신 시 링크 정리.
  사람이 만든 `related`는 (종류:id) 정렬 순으로 저장해 A↔B 중복을 막는다. 자동 연결(`pays`)은 `created_by_id = NULL`.
- **구독 결제**: Consumer가 거래의 현재 상태를 읽어 연결·갱신·해제 (이벤트 순서 무관). 결제일은 저장하지 않고 규칙으로 계산.
- 의도적으로 만들지 않은 테이블: recurrence_rules(열거형으로 충분), task_histories(감사 로그로 대체), idempotency_keys(조건부 갱신·unique로 해결).

## 6. Phase 4 테이블 (구현됨)

| 테이블 | 소유 | 핵심 |
| --- | --- | --- |
| automation_rules | automation | 이름 공간별 unique, `definition` JSON(규칙 DSL v1, 저장 시 검증), `trigger_type`·`trigger_event`(이벤트 규칙 찾기용 인덱스), `next_run_at`(정해진 시간 규칙만), `owner_id`(실행 권한), `version`(낙관적 잠금) |
| automation_runs | automation | `(rule_id, trigger_key)` unique로 같은 트리거 1회. 규칙 이름·트리거 값(`context`) 스냅숏, 상태·건너뛴 이유·시도 횟수·다음 시도 시각·잠금 시각 |
| automation_run_steps | automation | `(run_id, position)` unique, 채워진 액션 파라미터, 단계 상태·결과·오류 |
| notifications | notifications (core) | `(user_id, dedupe_key)` unique로 재시도해도 알림 1개. 읽은 시각, 이동 링크 |
| scheduler_runs | scheduler (core) | PK `(job, workspace_id, slot)`: 일일 작업을 공간마다 하루 한 번만 |

- CHECK: 이벤트 규칙 ⇔ trigger_event 있음, next_run_at은 정해진 시간 규칙만, attempts ≥ 0, SKIPPED ⇔ skip_reason 있음, position ≥ 0.
- 규칙 삭제 시 실행 이력도 함께 지운다 (cascade). 사용자 탈퇴 시 그 사람의 알림은 지우고, 규칙 owner는 그대로 두어 실행 시 `owner_forbidden`으로 건너뛴다.
- 만들지 않은 테이블: notification_preferences (알림 받기 설정, 예정), push_subscriptions (Phase 5).

## 7. Phase 4.5 변경 (구현됨)

| 테이블 | 변경 |
| --- | --- |
| transactions | `category_source`(enum CategorySource: MANUAL·MEMORY·DICTIONARY·MODEL, NULL 허용), `category_confidence`(SMALLINT 0~100, CHECK) 추가 |

- 추가만 했다. 기존 거래는 둘 다 NULL로 남는다 (데이터 변경 없음). 확신도는 정수 %로 저장한다 (부동소수점 저장 피함).
- 분류 사전·모델은 DB가 아니라 코드 패키지(`@life-os/categorizer`)에 들어 있다.

## 8. Phase 5 테이블 (구현됨)

| 테이블 | 용도 | 핵심 제약 |
| --- | --- | --- |
| workspace_modules | `min_role`(WorkspaceRole, 기본 VIEWER) 추가 — 모듈 공개 범위 | 기본값이 기존 동작과 같아 데이터 변경 없음 |
| push_subscriptions | 사용자 기기별 Web Push 구독(endpoint, p256dh, auth, 기기 이름, 연속 실패 수, 마지막 성공) | `endpoint` UNIQUE, `failure_count >= 0` CHECK, user CASCADE |
| qr_codes | Life QR (공간, 대상 종류·id, 무작위 코드, 만든 사람, 폐기 시각) | `code` UNIQUE, `target_type IN (space, item)` CHECK, workspace CASCADE |
| qr_access_logs | QR 열람 기록 (사용자, 결과, 시각) | `result IN (opened, denied, revoked)` CHECK, qr_code CASCADE |

- 마이그레이션 `20261211055327_phase5_shared_life`(추가만), `20261211070000_phase5_live_notify`(트리거 함수 `lifeos_live_audit`·`lifeos_live_notification`:
  audit_logs·notifications INSERT 시 `pg_notify('lifeos_live', …)`. 데이터는 바꾸지 않는다).
- QR 대상(물건·장소)은 다른 모듈 소유라 FK를 두지 않는다. 열 때 해당 모듈 공개 메서드로 존재·이름을 확인한다.
- 같은 대상의 쓰는 중인 QR 1개는 advisory lock으로 보장한다 (부분 unique 대신: Prisma 스키마로 표현하지 못해서).

## 9. Phase 6 테이블 (구현됨)

설계: [ADVANCED_MODULES.md](ADVANCED_MODULES.md). 마이그레이션 `20261211080000_phase6_advanced_modules` (추가만, 기존 데이터 변경 없음).

| 테이블 | 소유 모듈 | 용도 | 핵심 제약 |
| --- | --- | --- | --- |
| health_records | health | 지표(HealthMetric)·저장 단위 정수 값·날짜·운동 종류·메모·`shared` | `value` 0 초과 400,000 이하 CHECK, workspace·user CASCADE |
| vehicles | vehicle | 이름·번호판·연료(VehicleFuel)·주행거리·검사/보험 만료일·보관 | `(workspace_id, name)` UNIQUE, `odometer >= 0` CHECK |
| vehicle_logs | vehicle | 주유·정비·기타(VehicleLogKind), 주행거리, 비용+통화, 연료량, 가득 여부, 재정 거래 id | 값 CHECK(비용·통화는 둘 다 있거나 둘 다 없음 등), vehicle CASCADE. `transaction_id`는 다른 모듈 소유라 FK 없음 |
| documents | documents | 제목·분류(DocumentCategory)·만료일·메모·`current_version`·보관 | `current_version >= 0` CHECK |
| document_versions | documents | 문서 버전 → files 행 | `(document_id, version)` UNIQUE, `file_id` UNIQUE, `version >= 1` CHECK, file FK NO ACTION (문서 삭제 경로로만 지움) |
| space_layouts | space | 장소당 배치도 (방 크기 cm, 도형 JSON, version) | PK `space_id`, 크기 100–5000 CHECK, `jsonb_typeof(shapes)='array'`, space CASCADE |
| custom_modules | custom | 나만의 모듈 정의 (칸 JSON, version, 설치한 템플릿) | `(workspace_id, name)` UNIQUE, fields 배열 CHECK, template SET NULL |
| custom_records | custom | 나만의 모듈 기록 (`data` JSON 객체) | data 객체 CHECK, module CASCADE |
| module_templates | custom | 구조만 담은 공개 템플릿 (작성자, 원본 모듈, 설치 수, 공개 여부) | `install_count >= 0` CHECK, author·source SET NULL (Workspace에 속하지 않음) |

- `files`에 `encrypted` 컬럼 추가 (기본 false = 기존 물건 사진 그대로). 문서 파일만 true, `purpose='document'`.
- 금액(`vehicle_logs.cost`)은 정수 최소 화폐 단위 + 통화 코드. 건강 값도 정수(g, 0.1%, 분, ml, 걸음).
- 나만의 모듈 기록 값은 JSON이라 DB가 칸 종류를 보장하지 못한다. 서버가 `validateCustomRecord`로 검증한 값만 저장한다.

## 10. Phase 7 테이블 (구현됨)

마이그레이션 `20261214013139_phase7_mfa` (추가만, 기존 데이터 변경 없음). 소유: auth.

| 테이블 | 용도 | 핵심 제약 |
| --- | --- | --- |
| users | `totp_secret`, `totp_pending_secret`, `totp_enabled_at`, `totp_last_step` 추가 | 켜져 있으면 비밀 키 필수 CHECK, `totp_last_step >= 0` CHECK |
| mfa_recovery_codes | 복구 코드 SHA-256 해시, 사용 시각 | `(user_id, code_hash)` UNIQUE, user CASCADE |
| login_challenges | 2단계 로그인 확인 토큰 해시, 시도 수, 만료, 사용 시각 | `token_hash` UNIQUE, `attempts` 0–5 CHECK, user CASCADE |

- 다 쓰거나 만료된 확인 토큰은 같은 사용자가 다음 로그인할 때 지운다.
- 백업·내보내기는 테이블을 만들지 않았다 (백업은 파일, 내보내기는 감사 로그 `workspace.exported`).
