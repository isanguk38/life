# Roadmap

| Phase | 범위 | 상태 |
| --- | --- | --- |
| 1 Platform Foundation | 모노레포, Docker 구성, DB, 가입/로그인/세션, Workspace·초대·RBAC, Module Registry, 디자인 시스템, PC·모바일 레이아웃, 위젯 대시보드, 감사 로그 | **완료 (2026-12-10)** |
| 2 Core Life Modules | Finance, Home Space, Inventory, Food, Shopping, 파일 업로드(S3) | **완료 (2026-12-10)** |
| 2.5 결제 알림 자동 등록 | 안드로이드 수집기(NotificationListenerService, `apps/capture-android`) → 재정 거래 자동 등록(미분류·확인 전), 중복 의심 표시, 결제한 곳별 카테고리 제안, 기기 등록·해제. 문서: [PAYMENT_NOTIFICATION.md](PAYMENT_NOTIFICATION.md) | **완료 (2026-12-11)** |
| 3 Connected Life | Life Graph, Outbox/Domain Events, Worker, Calendar, Tasks, Maintenance, Subscription, 통합 검색 v1 | **완료 (2026-12-11)** |
| 4 Automation | Rule Engine, Scheduler, Action Engine, Notification(Web Push), React Flow 편집기, 실행 이력 | 예정 |
| 5 Shared Life | 가족 기능 고도화, 소유권 이전, WebSocket 실시간 동기화, Life QR, PWA 설치·카메라 스캔 | 예정 |
| 6 Advanced Modules | Health, Vehicle, Documents, 2D 공간 편집기(Konva), 커스텀 모듈, 템플릿 공유 | 예정 |
| 7 Production Readiness | 보안 점검, k6 부하 테스트, 백업·복원·내보내기, 모니터링, CI/CD | 예정 |

## Phase 1 상세 계획

| # | 작업 | 산출물 |
| --- | --- | --- |
| 1 | pnpm 모노레포, TS 설정, `.env` 검증 | 루트 설정, `packages/*` |
| 2 | Prisma 스키마·마이그레이션 (users, sessions, workspaces, members, invitations, modules, workspace_modules, dashboards, widgets, audit_logs) | `packages/database` |
| 3 | 공통: AppError, Zod 파이프, CSRF, Throttler, pino 로그, Swagger | `apps/api/src/common` |
| 4 | Auth: 가입(개인 공간 자동 생성), 로그인, refresh 회전, 로그아웃, 세션 관리 | `core/auth` |
| 5 | Me: 프로필, 비밀번호 변경, 계정 삭제 | `core/users` |
| 6 | Workspace: CRUD, 멤버, 초대 링크, WorkspaceGuard·역할 | `core/workspace`, `core/permissions` |
| 7 | Module Registry: 레지스트리 동기화, 의존성 해석, 활성화 API | `core/module-registry` |
| 8 | Dashboard: 기본 배치 생성, 낙관적 잠금 저장, 활동 API | `modules/dashboard`, `core/audit` |
| 9 | Web: 토큰·테마·UI 컴포넌트, 인증 화면, AppShell(PC 사이드바·모바일 탭바), Command Palette | `apps/web` |
| 10 | Web: 대시보드(react-grid-layout), 모듈 관리, Workspace 설정·멤버·초대, 내 정보 | `apps/web` |
| 11 | 테스트: 단위(권한·모듈 규칙), e2e(실 DB, 동시성·권한), Playwright(PC·모바일) | `apps/api/test`, `apps/web/e2e` |
| 12 | Docker Compose, Nginx, 문서 갱신 | 루트 |

완료 기준: 설치 → 마이그레이션 → 테스트 → 로컬 실행이 문서대로 동작.

## Phase 2 결과

| # | 작업 | 산출물 |
| --- | --- | --- |
| 1 | 스키마: 재정(계정·카테고리·거래·예산), 장소 트리, 물건·재고 이력, 식재료 배치, 장보기, 파일 + CHECK 제약 | `20261210063244_phase2_life_modules` |
| 2 | 계약: Zod 스키마·DTO, 순수 규칙(`life-rules.ts`: 날짜·소비기한·재고 부족·장소 트리·금액) | `packages/contracts` |
| 3 | 모듈 활성 검사 `@RequireModule` (꺼진 모듈 API → 403 `MODULE_DISABLED`) | `common/request-context.ts`, `WorkspaceGuard` |
| 4 | Finance / Space / Inventory / Food / Shopping / Files API | `apps/api/src/modules/*` |
| 5 | 장보기 구매 완료 → 재고 입고·냉장고 배치·지출 기록을 **한 트랜잭션**으로, 취소는 보정 레코드로 | `shopping.service.ts` |
| 6 | 파일: RustFS(S3 호환) + API 프록시 다운로드, 매직 바이트 검사 | `modules/files`, `docker-compose.yml` |
| 7 | Web: 5개 모듈 화면, 위젯 5종, 빠른 기록 연동 | `apps/web/src/modules`, `components/dashboard/life-widgets.tsx` |
| 8 | 테스트: 계약 단위, API e2e(통합·권한·동시성), Playwright(Phase 2 흐름) | `apps/api/test/life-*.e2e-spec.ts`, `apps/web/e2e/life.spec.ts` |

Phase 2에서 의도적으로 단순화한 것 (Phase 3에서 교체):
- 모듈 간 연동은 Outbox 이벤트가 아니라 **같은 트랜잭션 안의 공개 서비스 메서드 호출**로 처리한다 (EVENT_SPEC §4).
- 장보기 목록은 Workspace당 하나(shopping_items). 목록 여러 개는 필요 시 추가.
- 통화는 Workspace 기본 통화 하나.

## Phase 3 결과

| # | 작업 | 산출물 |
| --- | --- | --- |
| 1 | 스키마: outbox_events, processed_events, entity_links, tasks, calendar_events, maintenance_rules/histories, subscriptions/subscription_payments + CHECK 제약 | `20261211002243_phase3_connected_life` |
| 2 | 계약: 날짜·주기 순수 규칙(`schedule-rules.ts`: 월말 보정, 반복 일정 펼치기, 유지보수 다음 예정일, 구독 결제일·결제 매칭·정기결제 후보), 이벤트 카탈로그(`events.ts`), Phase 3 스키마·DTO(`connected.ts`) | `packages/contracts` |
| 3 | Transactional Outbox: `EventsService.publish(tx, …)` + `OutboxProcessor`(DB 폴링, `FOR UPDATE SKIP LOCKED`, Consumer별 멱등 `processed_events`, 지수 백오프, 8회 실패 시 DEAD, 관리자 재시도) | `core/events` |
| 4 | Life Graph: 연결 API(양쪽 존재·모듈 활성 검증, 꺼진 모듈 항목은 가림), 삭제 이벤트로 연결 자동 정리, 통합 검색 | `core/graph` |
| 5 | 할 일(반복·담당자, 조건부 완료로 동시 완료 1회), 일정(반복 펼치기 + 할 일·유지보수·구독 날짜 모아 보기), 유지보수(version 조건부 완료, 비용 → 재정 지출), 구독(거래 이벤트로 결제 자동 연결·해제, 정기결제 후보) | `modules/tasks`, `calendar`, `maintenance`, `subscription` |
| 6 | Web: 4개 모듈 화면, 위젯 4종(오늘의 일정·할 일, 예정된 정기결제, 유지보수 예정), 연결 패널(할 일·일정·유지보수·구독·물건), Ctrl+K 통합 검색 | `apps/web/src/modules`, `components/dashboard/connected-widgets.tsx`, `components/life/links-panel.tsx` |
| 7 | 테스트: 규칙 단위 21건, API e2e(Outbox 멱등·동시 워커·DEAD, 동시 완료, 권한, 자동 연결), Playwright(Phase 3 흐름) | `schedule-rules.spec.ts`, `apps/api/test/connected.e2e-spec.ts`, `apps/web/e2e/life.spec.ts` |

Phase 3에서 의도적으로 단순화한 것:
- 워커는 Redis/BullMQ 대신 **PostgreSQL 폴링**(`OUTBOX_WORKER=inline`, API 프로세스 안)으로 돌린다. 여러 프로세스가 동시에 돌아도 안전하며, 별도 워커 프로세스 분리는 Phase 4 스케줄러와 함께 한다 (EVENT_SPEC §2).
- 기존 동기 연동(장보기 구매 → 재고·냉장고·지출, 유지보수 비용 → 지출)은 같은 트랜잭션 호출을 유지한다. 새로 만든 비동기 연동은 구독 결제 연결과 Life Graph 정리다.
- 반복 규칙은 별도 recurrence_rules 테이블 없이 NONE/매일/매주/매월/매년 열거형. 반복 일정의 '이 회차만 수정/삭제'는 예정.
- task_histories, idempotency_keys 테이블은 만들지 않았다 (완료 기록은 tasks.completed_* + 감사 로그, 멱등성은 조건부 갱신·unique로 해결).
- 재정 거래·장소는 검색·연결에서 해당 화면으로만 이동한다 (개별 항목 바로 열기는 예정).
