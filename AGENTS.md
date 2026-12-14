# Life OS Development Rules

이 문서는 Life OS 저장소에서 작업하는 모든 개발자(사람·AI 에이전트)가 따르는 공통 규칙이다.
설계가 바뀌면 이 문서와 `docs/` 아래 관련 문서를 같은 변경에서 함께 갱신한다.

## 핵심 원칙

- Life OS는 개별 관리 앱의 집합이 아니라 연결된 생활 운영체제이다.
- 사용자 입력을 최소화하고 기존 데이터를 재활용한다.
- 모든 신규 기능은 기존 모듈과의 연결 가능성을 검토한다 (Life Graph, Domain Event).
- 모듈 간 책임과 데이터 소유권을 명확히 유지한다. 다른 모듈의 테이블을 직접 읽거나 쓰지 않는다.
- 모든 공유 데이터에 Workspace 접근 권한을 서버에서 검증한다. 클라이언트가 보낸 Workspace ID를 신뢰하지 않는다.
- 동시성, 중복 실행, 장애 복구를 설계 단계부터 고려한다.
- 실제 동작하지 않는 기능을 완료 처리하지 않는다. 미구현 기능은 UI와 문서에 "예정"으로 명시한다.

## 저장소 구조

| 경로 | 책임 |
| --- | --- |
| `apps/api` | NestJS API 서버 (인증, 권한, 도메인 모듈) |
| `apps/web` | Next.js 웹 앱 (PC + 모바일 PWA) |
| `packages/contracts` | API 요청·응답 Zod 스키마, 모듈/위젯 레지스트리, 에러 코드. 프론트·백엔드가 공유하는 유일한 계약 |
| `packages/database` | Prisma 스키마, 마이그레이션, Prisma Client |
| `packages/categorizer` | 결제 알림 결제한 곳 추출·카테고리 분류 (직접 작성한 학습 데이터, 학습 스크립트, 사전·모델). 외부 서비스 없음. `docs/AI_CATEGORIZATION.md` |
| `apps/capture-android` | Android 결제 알림 수집 앱 (Kotlin, Phase 2.5). Gradle로 별도 빌드 |
| `docs/` | 설계 문서 (변경 시 함께 갱신) |

## 코드 작성 규칙

- TypeScript strict 모드. `any` 사용 금지 (불가피하면 사유 주석).
- API 입력은 `packages/contracts`의 Zod 스키마로 검증한다 (`ZodBody`, `ZodQuery` 데코레이터).
- 새 API 응답 타입도 `packages/contracts`에 정의한다.
- 에러는 `AppError(code, status, message)`로 던진다. 에러 코드는 `packages/contracts/src/errors.ts`에 등록한다.
- 비밀값·연결 문자열은 환경변수로만 주입한다. 소스 코드와 커밋에 비밀값 금지.
- 로그에 비밀번호, 토큰, 쿠키, 민감 개인정보를 남기지 않는다 (pino redact 설정 유지).

## UI/UX

- `apps/web/src/components/ui`의 디자인 시스템 컴포넌트와 `globals.css`의 토큰을 우선 사용한다.
- 레이아웃, 색상, 폰트, 간격의 일관성을 유지한다 (8px 그리드, `docs/DESIGN_SYSTEM.md`).
- PC(≥1024px)와 모바일(375px) 화면을 모두 검증한다.
- 모든 버튼은 실제 기능과 연결한다. 기능이 아직 없으면 버튼을 두지 않거나 비활성 + "예정" 표시.
- Loading(Skeleton), Empty, Error, Permission Denied 상태를 구현한다.
- Mock 데이터나 하드코딩된 통계를 실제 데이터처럼 표시하지 않는다.
- 불필요한 카드, 그라데이션, 장식 그림자, 의미 없는 애니메이션을 추가하지 않는다.

## Backend

- Controller(입출력) → Application Service(유스케이스·트랜잭션) → Domain Logic(순수 규칙) → Infrastructure(Prisma) 책임을 분리한다.
- 순수 규칙(권한 매트릭스, 모듈 의존성 해석 등)은 프레임워크 없는 함수로 작성하고 단위 테스트한다.
- 데이터 변경에는 트랜잭션을 적용한다. 여러 행에 걸친 불변식은 하나의 트랜잭션에서 검증·변경한다.
- 경쟁 조건이 있는 갱신은 조건부 `updateMany`(원자적 갱신) 또는 Unique Constraint로 보호한다.
- 이벤트는 고유 ID·버전을 포함하고 Consumer는 멱등성을 보장한다 (Phase 3부터).
- 스케줄러·자동화 작업의 중복 실행을 방지한다 (Phase 4부터).
- 모든 요청의 입력값과 권한을 검증한다. 권한은 매 요청 DB에서 확인한다 (역할 변경 즉시 반영).

## Database

- 모든 모델과 주요 컬럼에 `///` 문서 주석을 작성한다.
- 스키마 변경은 반드시 Prisma Migration으로 관리한다 (`pnpm db:migrate`). `db push` 금지.
- 운영 데이터 삭제·타입 변경은 마이그레이션 전에 영향도를 분석해 PR/작업 보고에 적는다.
- 필요한 Unique Constraint와 Index를 정의한다.
- 금액은 정수 최소 화폐 단위(`BigInt` 또는 `Int`) + 통화 코드로 저장한다. 부동소수점 금지.
- 테이블명·컬럼명은 snake_case (`@@map`, `@map`), Prisma 모델은 PascalCase.

## Testing

- 기능 구현 후 단위 테스트와 통합(e2e) 테스트를 작성·실행한다.
- 동시성 및 권한 관련 테스트는 필수이다 (`apps/api/test/*.e2e-spec.ts`).
- 통합 테스트는 실제 PostgreSQL 테스트 DB를 사용한다 (Mock DB 금지).
- 프론트엔드 변경 후 실제 브라우저에서 PC·모바일을 확인한다 (Playwright 또는 수동).
- 테스트하지 않은 기능을 검증 완료로 보고하지 않는다. 실패한 테스트를 숨기지 않는다.

## 모듈별 책임 (현재)

| 모듈 | 위치 | 소유 데이터 |
| --- | --- | --- |
| auth | `apps/api/src/core/auth` | users, sessions, mfa_recovery_codes, login_challenges (2단계 인증 `MfaService`) |
| workspace | `apps/api/src/core/workspace` | workspaces, workspace_members, workspace_invitations |
| permissions | `apps/api/src/core/permissions` | (데이터 없음, 권한 규칙) |
| module-registry | `apps/api/src/core/module-registry` | modules, workspace_modules (활성화·공개 범위 `min_role`) |
| audit | `apps/api/src/core/audit` | audit_logs |
| dashboard | `apps/api/src/modules/dashboard` | dashboards, dashboard_widgets |
| finance | `apps/api/src/modules/finance` | financial_accounts, transaction_categories, transactions, budgets, capture_enrollments, capture_devices, payment_captures, merchant_categories |
| space | `apps/api/src/modules/space` | spaces, space_layouts (2D 배치도, `SpaceLayoutService`) |
| inventory | `apps/api/src/modules/inventory` | items, inventory_movements |
| food | `apps/api/src/modules/food` | food_batches |
| shopping | `apps/api/src/modules/shopping` | shopping_items |
| files | `apps/api/src/modules/files` | files (+ S3 객체, 문서 파일은 `encrypted` AES-256-GCM) |
| events | `apps/api/src/core/events` | outbox_events, processed_events |
| graph | `apps/api/src/core/graph` | entity_links (조회는 각 모듈 공개 메서드로) |
| tasks | `apps/api/src/modules/tasks` | tasks |
| calendar | `apps/api/src/modules/calendar` | calendar_events |
| maintenance | `apps/api/src/modules/maintenance` | maintenance_rules, maintenance_histories |
| subscription | `apps/api/src/modules/subscription` | subscriptions, subscription_payments |
| automation | `apps/api/src/modules/automation` | automation_rules, automation_runs, automation_run_steps |
| notifications | `apps/api/src/core/notifications` | notifications |
| push | `apps/api/src/core/push` | push_subscriptions (Web Push 발송은 `notification.created` Consumer) |
| live | `apps/api/src/core/live` | (데이터 없음, DB 트리거 LISTEN → SSE 실시간 신호) |
| family | `apps/api/src/modules/family` | (데이터 없음, 할 일 분담은 `TasksService.loadByAssignee`) |
| qr | `apps/api/src/modules/qr` | qr_codes, qr_access_logs |
| scheduler | `apps/api/src/core/scheduler` | scheduler_runs (일일 작업은 각 모듈이 등록) |
| export | `apps/api/src/core/export` | (데이터 없음, 각 모듈 `exportData`를 한 스냅샷으로 모음) |
| health(상태) | `apps/api/src/core/health` | (데이터 없음, `/health/ready`·`/metrics`) |
| ops | `apps/api/src/ops` | 백업 파일 (DB 밖). `ops-cli` backup·verify·restore·rotate-file-key |
| health | `apps/api/src/modules/health` | health_records (기본 비공개, `HealthLogService`) |
| vehicle | `apps/api/src/modules/vehicle` | vehicles, vehicle_logs |
| documents | `apps/api/src/modules/documents` | documents, document_versions (파일 바이트는 files 모듈 `putDocument`·`readDocument`) |
| custom | `apps/api/src/modules/custom` | custom_modules, custom_records, module_templates |

다른 모듈 데이터가 필요하면 그 모듈 서비스의 공개 메서드(`tx`를 받는)를 호출한다. 예: 장보기 구매 → `InventoryService.applyMovement`,
`FoodService.createFromSource`, `FinanceService.createFromSource`. 결과를 바로 보여줘야 하는 연동은 이 동기 호출을 유지하고,
파생 연동(구독 결제 연결, 연결 정리, Phase 4 자동화)은 `EventsService.publish(tx, …)` + Consumer로 처리한다 (`docs/EVENT_SPEC.md`).
이벤트를 내는 변경은 반드시 같은 트랜잭션에서 publish 하고, Consumer는 payload보다 원본의 현재 상태를 다시 읽어 멱등하게 만든다.

## 작업 완료 보고

작업 결과는 다음 항목으로 보고한다.

- 변경된 파일
- 구현한 기능
- 데이터베이스 변경 사항
- API 변경 사항
- 테스트 결과 (실행한 명령과 결과 그대로)
- 알려진 문제
- 미구현 기능
- 다음 작업
