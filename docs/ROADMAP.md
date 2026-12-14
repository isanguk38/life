# Roadmap

| Phase | 범위 | 상태 |
| --- | --- | --- |
| 1 Platform Foundation | 모노레포, Docker 구성, DB, 가입/로그인/세션, Workspace·초대·RBAC, Module Registry, 디자인 시스템, PC·모바일 레이아웃, 위젯 대시보드, 감사 로그 | **완료 (2026-12-10)** |
| 2 Core Life Modules | Finance, Home Space, Inventory, Food, Shopping, 파일 업로드(S3) | **완료 (2026-12-10)** |
| 2.5 결제 알림 자동 등록 | 안드로이드 수집기(NotificationListenerService, `apps/capture-android`) → 재정 거래 자동 등록(미분류·확인 전), 중복 의심 표시, 결제한 곳별 카테고리 제안, 기기 등록·해제. 문서: [PAYMENT_NOTIFICATION.md](PAYMENT_NOTIFICATION.md) | **완료 (2026-12-11)** |
| 3 Connected Life | Life Graph, Outbox/Domain Events, Worker, Calendar, Tasks, Maintenance, Subscription, 통합 검색 v1 | **완료 (2026-12-11)** |
| 4 Automation | Rule Engine, Scheduler, Action Engine, 앱 안 알림, 단계형 규칙 편집기, 실행 이력. 문서: [AUTOMATION_ENGINE.md](AUTOMATION_ENGINE.md) | **완료 (2026-12-11)** |
| 4.5 AI 자동 분류 | 결제 알림에서 결제한 곳 추출 + 카테고리 자동 분류(공간 기억 → 브랜드·업종 사전 → 로컬 분류 모델, 확신도 높을 때만 자동 확인), 직접 만든 학습·평가 데이터, 분류 결과를 자동화 조건으로 사용. 자동화 실행 자체에는 AI를 쓰지 않음. 문서: [AI_CATEGORIZATION.md](AI_CATEGORIZATION.md) | **완료 (2026-12-11)** |
| 5 Shared Life | Web Push(push_subscriptions), 가족 현황, 소유권 이전, 모듈 공개 범위, 실시간 동기화(SSE), Life QR, PWA 설치·카메라 스캔. 문서: [SHARED_LIFE.md](SHARED_LIFE.md) | **완료 (2026-12-11)** |
| 6 Advanced Modules | Health(기본 비공개), Vehicle(연비·유지비 → 재정·교체 주기 → 유지보수), Documents(AES-256-GCM 암호화·버전·다운로드 감사), 2D 공간 배치도(Konva), 나만의 모듈, 템플릿 공유. 문서: [ADVANCED_MODULES.md](ADVANCED_MODULES.md) | **완료 (2026-12-14)** |
| 7 Production Readiness | 보안 점검(의존성·CSP), 2단계 인증, 백업·복원·키 교체, 내보내기, 상태 확인·지표, CI. 문서: [OPERATIONS.md](OPERATIONS.md). 배포: 집 PC Docker + Tailscale Funnel (OPERATIONS.md §8). **남음: k6 부하 테스트(별도 장비 필요), 이메일 인증·비밀번호 재설정 메일** | **진행 중** (1차 2026-12-14) |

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

## Phase 7 1차 결과 (2026-12-14)

| # | 작업 | 산출물 |
| --- | --- | --- |
| 1 | 보안 점검: 의존성 high 2건 패치(overrides), 웹 CSP·COOP, nginx(SSE·업로드 한도·server_tokens), Docker 구성에 빠진 문서·푸시 키 전달 | `package.json`, `next.config.ts`, `nginx/default.conf`, `docker-compose.yml` |
| 2 | 2단계 인증(TOTP RFC 6238): 확인 토큰 5번·5분, 같은 코드 재사용 방지, 복구 코드 8개(해시), 켜면 다른 기기 로그아웃 | `core/auth/totp.ts`·`mfa.service.ts`, 마이그레이션 `20261214013139_phase7_mfa` |
| 3 | 백업·복원: 암호화 백업 파일(DB + 저장소 객체 + manifest), verify, 다른 DB로 복원 확인, 덮어쓰기는 --yes | `ops/backup-format.ts`·`ops-cli.ts` |
| 4 | 문서 키 교체: 이전 키로 읽기 + 다시 암호화 명령(이어서 실행 가능) | `FilesService.reencryptDocuments` |
| 5 | 상태 확인 `/health/ready`, Prometheus 지표 `/metrics`(토큰), API 컨테이너 healthcheck | `core/health` |
| 6 | 공간 데이터 내보내기(JSON, ADMIN, 모듈별 exportData, 한 스냅샷) | `core/export` |
| 7 | CI: 타입 검사·단위·취약점·빌드 + PostgreSQL/RustFS e2e | `.github/workflows/ci.yml` |
| 8 | 테스트: TOTP·백업 형식·지표 형식 단위 14건, e2e 12건(2단계 인증 동시성·시도 상한, 키 교체, 지표, 내보내기 권한) | `totp.spec.ts`, `backup-format.spec.ts`, `mfa.e2e-spec.ts`, `ops.e2e-spec.ts` |

Phase 7에서 설계와 다르게 한 것:
- **k6 부하 테스트는 하지 않았다** — 개발 PC에서 돌리면 PC 전체가 느려져서 (사용자 요청). 배포 환경이 정해진 뒤 그 환경에서 한다.
- 이메일 인증·비밀번호 재설정은 메일 발송 서비스가 필요해 하지 않았다 (무료 선택지 결정 필요).
- 지표는 prom-client 없이 직접 텍스트 형식을 만든다 (counter·histogram·gauge만 필요해서).
- 백업 자동 실행은 앱 스케줄러가 아니라 OS 작업 스케줄러로 (pg_dump가 앱 컨테이너에 없어서).

## Phase 6 결과

| # | 작업 | 산출물 |
| --- | --- | --- |
| 1 | 스키마: health_records, vehicles, vehicle_logs, documents, document_versions, space_layouts, custom_modules, custom_records, module_templates, files.encrypted + CHECK 제약 (추가만) | `20261211080000_phase6_advanced_modules` |
| 2 | 건강: 지표 6종, 기본 비공개(OWNER 포함), 공유한 기록만 다른 멤버에게, 감사·검색·실시간 제외 | `modules/health` |
| 3 | 자동차: 주행거리 조건부 갱신, 비용 → 재정 지출·삭제 시 취소, 가득 주유 구간 연비, 12개월 유지비, 교체 주기 → 유지보수 + 연결, 검사·보험 일일 검사 | `modules/vehicle` |
| 4 | 문서: 애플리케이션 단 암호화, 내용 검사, 원자적 버전 번호, 다운로드 감사·이력, 일반 파일 경로 차단, 만료 일일 검사 | `modules/documents`, `files/file-crypto.ts` |
| 5 | 2D 배치도: 낙관적 잠금, 물건 표시(물건 모듈 공개 메서드), Konva 편집기(끌기·크기·회전·격자·키보드·모바일 축척) | `space/space-layout.service.ts`, `web/modules/space/layout-editor.tsx` |
| 6 | 나만의 모듈: 서버 칸 키, 칸 종류 고정, 기록 검증, 정의 낙관적 잠금 / 템플릿: 구조만 공개, 새 키로 설치, 설치 수 원자적 증가, 작성자만 중단 | `modules/custom` |
| 7 | 연결: 캘린더(자동차·문서 날짜), Life Graph·검색 resolver, 자동화 트리거 2종·템플릿 2종(총 9종) | `calendar`, `graph`, `automation.ts` |
| 8 | 테스트: 계약 단위 24건, 파일 단위 6건, API e2e 21건(주행거리·버전·배치도·모듈 정의·템플릿 설치 동시성 포함), 브라우저 확인(PC 1280·375px) | `advanced.spec.ts`, `advanced.e2e-spec.ts` |

Phase 6에서 설계와 다르게 한 것:
- **문서는 서명 URL 대신 API가 복호화해 보낸다** (저장소 SSE도 쓰지 않음). 매번 권한 확인·감사 로그를 거치고 저장소에는 암호문만 남기려고 (SECURITY.md).
- workout_records·vehicle_maintenances 테이블은 만들지 않았다. 운동은 health_records의 WORKOUT 지표, 차량 정비는 vehicle_logs와 유지보수 모듈로 처리한다.
- 차트는 ECharts 대신 작은 SVG·HTML로 직접 그렸다 (추세선·월별 막대 두 가지뿐이라).
- 함께 고친 것: 캘린더 일정 모음이 모듈 공개 범위를 무시하던 Phase 5 누수, 업로드 파일 한글 이름 깨짐(Phase 2부터), 공간·자동화 모듈의 끝난 "예정" 문구.
- 예정으로 남긴 것: 문서별 열람 권한·OCR·암호화 키 교체, 주행거리 기준 교체 주기, 나만의 모듈 공개 범위·자동화 연결, Playwright 시나리오.

## Phase 5 결과

| # | 작업 | 산출물 |
| --- | --- | --- |
| 1 | 스키마: workspace_modules.min_role(기본 VIEWER라 기존 동작 그대로), push_subscriptions, qr_codes, qr_access_logs + CHECK 제약, 실시간 신호 트리거 (추가만) | `20261211055327_phase5_shared_life`, `20261211070000_phase5_live_notify` |
| 2 | 소유권 이전(비밀번호 재확인, 조건부 갱신 2번으로 OWNER 1명 유지) | `core/workspace` |
| 3 | 모듈 공개 범위: Guard·검색·Graph·활동·자동화 저장·QR·가족·실시간 모두 서버에서 적용 | `core/module-registry` 외 |
| 4 | 가족 현황(멤버별 할 일 분담), Life QR(만들기·인쇄·스캔·열람 기록·폐기) | `modules/family`, `modules/qr`, `app/q/[code]` |
| 5 | Web Push: 구독 관리, `notification.created` 이벤트 → Consumer 발송, 만료 구독 정리 | `core/push`, `public/sw.js` |
| 6 | 실시간 동기화: DB 트리거 + LISTEN/NOTIFY → SSE, 웹은 해당 모듈 쿼리만 갱신 | `core/live`, `components/shell/live-sync.tsx` |
| 7 | 테스트: 계약 단위 6건, API e2e 14건(소유권 동시 이전·공개 범위·QR 동시 생성·SSE 롤백 무신호 등), 브라우저 확인(PC·375px) | `shared.spec.ts`, `shared.e2e-spec.ts` |

Phase 5에서 설계와 다르게 한 것:
- **WebSocket 대신 SSE**. Next rewrites 프록시로 같은 출처·쿠키 인증을 유지하려고 (SHARED_LIFE §6).
- QR은 멤버 전용. 만료형 공개 공유는 예정.
- 공동 생활비 정산, 알림 받기 설정, 오프라인 캐시, 설치용 PNG 아이콘은 예정.

## Phase 4.5 결과

| # | 작업 | 산출물 |
| --- | --- | --- |
| 1 | 학습 데이터 직접 작성: 브랜드 550개(이름 879개)·업종 단어 377개·접두어 155개·알림 형식 30개 + 라벨 기준, 고정 시드 합성 데이터 생성 | `packages/categorizer/data`, `scripts/build-data.mjs` |
| 2 | 결제한 곳 추출(공통 규칙), 브랜드 사전, 글자 n-gram 다항 로지스틱 회귀 학습·온도 보정·평가 리포트 | `scripts/train.mjs`, `src/`, `reports/eval.md` |
| 3 | 재정 연결: 알림 처리 트랜잭션에서 추출·분류, 공간 기억 우선, 출처별 자동 확인 기준, 취소·중복 의심은 사람 확인, `transactions.category_source/confidence` | `20261211044834_phase4_5_auto_categorize`, `FinanceService.classifyCaptured` |
| 4 | 이벤트·자동화: `transaction.*`에 category·categorySource, 트리거 필드, 템플릿 "식비 3만 원 이상 알림" | `packages/contracts` |
| 5 | Web: "자동 분류" 배지·근거(확신도) | `apps/web/src/modules/finance/finance-page.tsx` |
| 6 | 테스트: 분류 단위 28건, API e2e 7건 추가, Playwright(브랜드 알림 자동 분류) | `categorizer.spec.ts`, `capture.e2e-spec.ts`, `life.spec.ts` |

평가(합성 평가셋, 학습에 없는 브랜드·가게): 결제한 곳 추출 99.9%, 동네 가게 99.4%, 전체 흐름 96.1%, 자동 확인 오류 0%.
**실제 알림 100건 비교는 아직 안 했다** — 합성 데이터라 실제 정확도는 낮을 수 있다 (AI_CATEGORIZATION §4).

## Phase 4 결과

| # | 작업 | 산출물 |
| --- | --- | --- |
| 1 | 스키마: automation_rules, automation_runs, automation_run_steps, notifications, scheduler_runs + CHECK 제약 (추가만, 기존 데이터 영향 없음) | `20261211011639_phase4_automation` |
| 2 | 계약: 규칙 DSL(Zod + 의미 검증), 조건 평가·템플릿 치환·정해진 시간 다음 회차(시간대·말일 보정) 순수 함수, 트리거 이벤트 8종·액션 3종 카탈로그, 템플릿 6종 | `packages/contracts/src/automation.ts` |
| 3 | 백그라운드 워커: 공통 `PollingLoop`, 별도 엔트리포인트 `worker.ts`, `BACKGROUND_WORKER=inline\|off`, Compose `worker` 서비스 | `core/worker`, `apps/api/src/worker.ts` |
| 4 | 스케줄러: 일일 작업(소비기한·구독 결제일·유지보수 예정 → 이벤트, `scheduler_runs`로 하루 1회), 정해진 시간 규칙(SKIP LOCKED) | `core/scheduler`, food·subscription·maintenance 서비스 |
| 5 | 자동화 엔진: Outbox Consumer로 트리거, 실행·단계 기록, 단계별 트랜잭션, 백오프 재시도, 멈춘 실행 회수, owner 권한·모듈·속도 제한·순환 검사, 미리 실행(쓰기 없음) | `modules/automation` |
| 6 | 앱 안 알림: 벨(읽지 않은 수·모두 읽음·누르면 해당 화면), 30초마다 확인 | `core/notifications`, `components/shell/notification-bell.tsx` |
| 7 | Web: 규칙 목록(켜기·끄기), 템플릿 갤러리, WHEN/IF/THEN 편집기(PC 다이얼로그·모바일 Bottom Sheet), 미리 실행, 지금 실행, 실행 이력·상세·다시 시도, 위젯 "자동화 실행" | `apps/web/src/modules/automation` |
| 8 | 테스트: 계약 단위 9건, API e2e 17건(중복 이벤트·동시 워커·스케줄 중복·권한·순환·속도 제한·재시도·멈춘 실행·미리 실행 무변경), Playwright(Phase 4 흐름) | `automation.spec.ts`, `automation.e2e-spec.ts`, `life.spec.ts` |

Phase 4에서 설계와 다르게 한 것:
- **React Flow 노드 편집기 대신 단계형 폼**. v1 규칙은 한 줄 흐름이라 캔버스가 정보를 더하지 않고, 모바일에서도 같은 화면을 쓸 수 있다.
- **Web Push는 Phase 5로 옮겼다** (Phase 5에서 구현). 알림 받기 설정(notification_preferences)은 만들지 않았다 (예정).
- **cron 문자열 대신 매일/매주/매월 + 시각** 구조. BullMQ 대신 DB 폴링 (Phase 3과 같은 이유).
- 규칙은 마지막으로 저장한 사람 권한으로 실행한다 (규칙별 서비스 계정 없음).
- 예산 초과(budget.exceeded)·문서 만료 이벤트는 해당 기능이 없어 빠졌다.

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
- 워커는 Redis/BullMQ 대신 **PostgreSQL 폴링**으로 돌린다. 여러 프로세스가 동시에 돌아도 안전하다. Phase 4에서 별도 워커 프로세스(`dist/worker.js`, `BACKGROUND_WORKER`)로 분리했다 (EVENT_SPEC §2).
- 기존 동기 연동(장보기 구매 → 재고·냉장고·지출, 유지보수 비용 → 지출)은 같은 트랜잭션 호출을 유지한다. 새로 만든 비동기 연동은 구독 결제 연결과 Life Graph 정리다.
- 반복 규칙은 별도 recurrence_rules 테이블 없이 NONE/매일/매주/매월/매년 열거형. 반복 일정의 '이 회차만 수정/삭제'는 예정.
- task_histories, idempotency_keys 테이블은 만들지 않았다 (완료 기록은 tasks.completed_* + 감사 로그, 멱등성은 조건부 갱신·unique로 해결).
- 재정 거래·장소는 검색·연결에서 해당 화면으로만 이동한다 (개별 항목 바로 열기는 예정).
