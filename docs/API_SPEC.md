# API Spec

- Base URL: `/api/v1` (웹에서는 Next.js rewrite를 통해 same-origin)
- 실행 중 OpenAPI 문서: `http://localhost:4000/api/docs` (Swagger UI, 개발 환경만)
- 요청·응답 스키마 원본: `packages/contracts/src`
- 인증: HttpOnly 쿠키 (`lifeos_at`, `lifeos_rt`)
- CSRF: `POST/PUT/PATCH/DELETE`는 `X-CSRF-Token` 헤더 = `lifeos_csrf` 쿠키 값이어야 한다. 토큰은 `GET /auth/csrf`로 발급.

## 에러 형식

```json
{ "error": { "code": "WORKSPACE_FORBIDDEN", "message": "...", "details": {} } }
```

| HTTP | 대표 코드 |
| --- | --- |
| 400 | `VALIDATION_FAILED` (details.issues) |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS`, `REFRESH_INVALID` |
| 403 | `CSRF_INVALID`, `WORKSPACE_FORBIDDEN`, `ROLE_INSUFFICIENT` |
| 404 | `NOT_FOUND`, `WORKSPACE_NOT_FOUND` |
| 409 | `EMAIL_TAKEN`, `REFRESH_RACE`, `MODULE_DEPENDENCY_MISSING`, `MODULE_HAS_DEPENDENTS`, `DASHBOARD_VERSION_CONFLICT`, `WORKSPACE_VERSION_CONFLICT`, `OWNER_INVARIANT`, `ALREADY_MEMBER`, `INVITATION_EXHAUSTED`, `ACCOUNT_OWNS_SHARED_WORKSPACES` |
| 410 | `INVITATION_EXPIRED` |
| 429 | `RATE_LIMITED` |

전체 목록: `packages/contracts/src/errors.ts`.

## 엔드포인트 (Phase 1~5)

### Auth

| Method | Path | 권한 | 설명 |
| --- | --- | --- | --- |
| GET | `/auth/csrf` | 공개 | CSRF 쿠키 발급, `{ csrfToken }` |
| POST | `/auth/signup` | 공개 | `{ email, password, displayName, timezone? }` → 개인 공간 생성, 로그인 쿠키 설정 |
| POST | `/auth/login` | 공개 | `{ email, password }` → `{ ok: true }` (쿠키) 또는 2단계 인증 계정이면 `{ mfaRequired: true, challengeToken }` (쿠키 없음) |
| POST | `/auth/login/mfa` | 공개 | `{ challengeToken, code }` 인증 앱 6자리 또는 복구 코드. 틀림 401 `MFA_CODE_INVALID`, 만료·5번 초과·이미 씀 401 `MFA_CHALLENGE_INVALID` |
| POST | `/auth/refresh` | refresh 쿠키 | 토큰 회전 |
| POST | `/auth/logout` | 로그인 | 현재 세션 폐기 |
| GET | `/auth/sessions` | 로그인 | 내 활성 세션 목록 (`current` 표시) |
| DELETE | `/auth/sessions/:sessionId` | 로그인 | 특정 세션 폐기 |

### Me

| Method | Path | 설명 |
| --- | --- | --- |
| GET | `/me` | 프로필 + 소속 Workspace 요약 |
| PATCH | `/me` | `{ displayName?, timezone?, themePreference?, lastWorkspaceId? }` |
| POST | `/me/password` | `{ currentPassword, newPassword }` → 다른 세션 전부 폐기 |
| DELETE | `/me` | `{ password }` → 계정 삭제 (정책: PRODUCT_SPEC §6) |

### Workspaces

| Method | Path | 최소 역할 | 설명 |
| --- | --- | --- | --- |
| GET | `/workspaces` | 로그인 | 내가 속한 공간 목록 |
| POST | `/workspaces` | 로그인 | `{ name, type: FAMILY\|HOUSEMATE\|CUSTOM }` (PERSONAL은 가입 시 자동) |
| GET | `/workspaces/:wid` | VIEWER | 상세 + 내 역할 |
| PATCH | `/workspaces/:wid` | ADMIN | `{ name?, timezone?, version }` |
| DELETE | `/workspaces/:wid` | OWNER | 개인 공간은 불가 |
| GET | `/workspaces/:wid/members` | VIEWER | 멤버 목록 |
| PATCH | `/workspaces/:wid/members/:userId` | ADMIN | `{ role }` (규칙: PERMISSIONS 참조) |
| DELETE | `/workspaces/:wid/members/:userId` | ADMIN / 본인 | 멤버 제거 또는 탈퇴 |
| GET | `/workspaces/:wid/invitations` | ADMIN | 유효 초대 목록 |
| POST | `/workspaces/:wid/invitations` | ADMIN | `{ role, maxUses?, expiresInHours? }` → `{ token }` (토큰 원문은 이때만 반환) |
| DELETE | `/workspaces/:wid/invitations/:id` | ADMIN | 초대 취소 |
| GET | `/invitations/:token` | 로그인 | 초대 미리보기 (공간 이름, 역할) |
| POST | `/invitations/:token/accept` | 로그인 | 초대 수락 |

### Modules

| Method | Path | 최소 역할 | 설명 |
| --- | --- | --- | --- |
| GET | `/modules` | 로그인 | 전체 모듈 카탈로그 |
| GET | `/workspaces/:wid/modules` | VIEWER | 카탈로그 + 활성화 상태 |
| PUT | `/workspaces/:wid/modules/:key` | ADMIN | `{ enabled, includeDependencies?, cascade? }` |
| PATCH | `/workspaces/:wid/modules/:key/visibility` | ADMIN | `{ minRole: VIEWER\|MEMBER\|ADMIN }` 공개 범위 (Phase 5). 코어 모듈은 400 `MODULE_CORE` |

목록 항목에는 `minRole`, `visible`(내가 볼 수 있는지)이 있다. 볼 수 없는 모듈의 API는 403 `MODULE_RESTRICTED`.

### Dashboard / Activity

| Method | Path | 최소 역할 | 설명 |
| --- | --- | --- | --- |
| GET | `/workspaces/:wid/dashboard` | VIEWER | 내 대시보드 (없으면 기본 배치로 생성) |
| PUT | `/workspaces/:wid/dashboard` | VIEWER | `{ version, widgets: [{ id?, type, layouts, settings? }] }` 전체 교체, 낙관적 잠금 |
| GET | `/workspaces/:wid/activity` | VIEWER | 감사 로그 기반 최근 활동 `?limit&cursor` |

### Phase 2 생활 모듈 공통

- 경로 접두사 `/workspaces/:wid`. 조회는 VIEWER, 변경은 MEMBER 이상. 모듈이 꺼져 있으면 403 `MODULE_DISABLED`.
- 금액은 정수 최소 화폐 단위(KRW는 원) number, 날짜는 `YYYY-MM-DD` (Workspace 시간대 기준).
- 다른 Workspace의 계정·카테고리·장소·물건 ID를 참조하면 404.

### Finance (`finance`)

| Method | Path | 설명 |
| --- | --- | --- |
| GET | `/finance/summary?month=YYYY-MM` | 수입·지출·남은 돈, 지난달 지출, 카테고리별 지출·예산, 계정(카드·통장)별 수입·지출(`byAccount`) |
| GET/POST | `/finance/accounts` | 카드·통장 목록 / 생성 (`name`, `type`). 잔액은 관리하지 않는다 |
| PATCH | `/finance/accounts/:id` | 이름·종류·보관 |
| DELETE | `/finance/accounts/:id` | 삭제. 기록된 거래는 남고 계정 연결만 해제 |
| GET/POST | `/finance/categories` | 카테고리 (첫 조회 시 기본 카테고리 생성) |
| PATCH/DELETE | `/finance/categories/:id` | 이름 변경 / 삭제 (거래는 미분류로) |
| PUT/DELETE | `/finance/budgets/:categoryId` | 월 예산 설정 / 해제 |
| GET | `/finance/summary` 응답의 `pendingReviewCount` | 결제 알림으로 들어온 확인 전 거래 수 (월 무관) |
| GET | `/finance/transactions?month&kind&categoryId&accountId&review=PENDING&limit&cursor` | 거래 목록 (무효 거래 포함, `voided`). `review=PENDING`이면 확인 전 거래만. 알림 거래는 `capture`(앱 이름·원문·취소·중복 의심) 포함 |
| POST/PATCH/DELETE | `/finance/transactions[/:id]` | 직접 기록한 거래와 결제 알림 거래(`sourceType='notification'`)만 수정·삭제 가능 (장보기 등 출처 거래 → 409 `TRANSACTION_MANAGED_BY_SOURCE`). `merchant`(결제한 곳), PATCH `confirm: true` → 확인 완료. 결제한 곳+카테고리가 있으면 기억. 응답에 `categorySource`(MANUAL·MEMORY·DICTIONARY·MODEL)·`categoryConfidence`(0~100), 사람이 카테고리를 바꾸면 MANUAL. 알림 거래 삭제 시 원본 알림은 `DISMISSED` |
| GET | `/finance/merchants` | 결제한 곳 → 카테고리 기억 목록 (자동 채움용) |
| POST | `/finance/capture/enrollments` | 휴대폰 연결 코드 발급 (MEMBER, 8자, 10분, 1회용) |
| GET | `/finance/capture/devices` | 연결된 휴대폰 목록 |
| DELETE | `/finance/capture/devices/:id` | 연결 해제 (본인 또는 ADMIN 이상). 즉시 그 토큰은 401 |
| GET | `/finance/capture/notifications?limit` | 최근 받은 알림과 처리 결과 (`CREATED`/`NO_AMOUNT`/`IGNORED`/`DISMISSED`) |

### 결제 알림 수집 기기 (Phase 2.5, `/api/v1/capture`)

쿠키·CSRF 없이 `Authorization: Bearer <기기 토큰>`으로 인증한다 (`@DeviceRoute` + `CaptureDeviceGuard`).
매 요청 토큰 폐기 여부, 등록한 사용자의 MEMBER 이상 멤버십, 재정 모듈 활성화를 DB에서 확인한다.

| Method | Path | 설명 |
| --- | --- | --- |
| POST | `/capture/enroll` | `{ code, deviceName }` → `{ deviceId, token, workspaceName }`. 코드는 원자적으로 1회만 사용. 실패 400 `CAPTURE_CODE_INVALID`. IP당 분당 `AUTH_RATE_LIMIT` |
| GET | `/capture/device` | 연결 확인 `{ deviceName, workspaceName }`. 토큰 무효 401 `CAPTURE_DEVICE_INVALID` |
| POST | `/capture/notifications` | `{ items: [{ dedupKey, packageName, appName, title?, text, postedAt }] }` (최대 50) → `{ accepted, duplicates, created, noAmount, ignored }`. 같은 `dedupKey`는 1건만 반영 |

### Space (`space`)

| GET/POST | `/spaces` | 트리 전체 / 생성 (`parentId`, 최대 깊이 6) |
| --- | --- | --- |
| PATCH | `/spaces/:id` | 이름·종류·이동 (순환 → 409 `SPACE_CYCLE`, 깊이 초과 → 409 `SPACE_DEPTH_EXCEEDED`) |
| DELETE | `/spaces/:id` | 하위 장소가 있으면 409 `SPACE_HAS_CHILDREN`, 물건은 위치 없음으로 |

### Inventory (`inventory`)

| GET | `/items?q&kind&spaceId&lowStock&limit&cursor` | 물건 목록 (이름순 커서) |
| --- | --- | --- |
| POST | `/items` | 생성 (처음 수량은 STOCK_IN 이력) |
| GET/PATCH/DELETE | `/items/:id` | 조회 / 수정(`version` 필수, 충돌 → 409 `VERSION_CONFLICT`) / 삭제 |
| GET/POST | `/items/:id/movements` | 이력 / 수동 입출고 (부족 → 409 `INVENTORY_INSUFFICIENT`) |

### Food (`food`)

| GET | `/food/batches?status=ACTIVE\|CLOSED&storage` | 배치 목록 (소비기한 순) |
| --- | --- | --- |
| POST | `/food/batches` | `itemId` 또는 `name`(새 식재료) 중 하나 |
| PATCH | `/food/batches/:id` | 보관·소비기한·개봉일 |
| POST | `/food/batches/:id/use` | `{ quantity, discard }` 사용·폐기 (종료된 배치 → 409 `FOOD_BATCH_CLOSED`) |

### Shopping (`shopping`)

| GET/POST | `/shopping/items` | 목록(살 것 + 최근 구매) / 추가 |
| --- | --- | --- |
| PATCH/DELETE | `/shopping/items/:id` | OPEN 항목만 (`SHOPPING_ITEM_PURCHASED`) |
| POST | `/shopping/items/:id/purchase` | `{ amount?, accountId?, categoryId?, addToInventory, storage?, expiresOn? }` → 재고/냉장고/지출 반영. 중복 요청은 `alreadyProcessed: true` |
| POST | `/shopping/items/:id/revert` | 구매 취소 + 보정 (`SHOPPING_ITEM_NOT_PURCHASED`) |

### Files

| POST | `/files?purpose=item_image` | multipart `file`, JPEG/PNG/WEBP 5MB 이하 (매직 바이트 검사). MEMBER |
| --- | --- | --- |
| GET | `/files/:id/content` | 멤버만, API가 스트리밍 (공개 URL 없음). 문서 파일(`purpose=document`)은 404 (문서 API로만) |
| DELETE | `/files/:id` | MEMBER. 문서 파일은 404 |

저장소가 설정되지 않으면 503 `FILE_STORAGE_UNAVAILABLE`.

### Phase 3 공통

경로는 `/workspaces/:workspaceId` 아래. 조회는 VIEWER, 변경은 MEMBER 이상. 꺼진 모듈은 403 `MODULE_DISABLED`. 날짜는 Workspace 시간대 기준 `YYYY-MM-DD`.

### Tasks (`tasks`)

| GET | `/tasks?view=open\|today\|done&assignee=all\|me` | 미완료 전체 / 오늘까지 마감(지난 것 포함) / 최근 완료 50건 |
| --- | --- | --- |
| POST | `/tasks` | `{ title, notes?, dueOn?, priority, assigneeId?, recurrence }`. 담당자는 이 공간 멤버만 (아니면 400) |
| PATCH/DELETE | `/tasks/:id` | 수정 / 삭제 (`task.deleted` 이벤트) |
| POST | `/tasks/:id/complete` | 조건부 완료. 반복이면 다음 할 일 생성 → `{ task, next, alreadyDone }`. 동시 요청은 1번만 반영 |
| POST | `/tasks/:id/reopen` | 완료 취소 (이미 만든 다음 할 일은 유지) |

### Calendar (`calendar`)

| GET | `/calendar/agenda?from&to` | 최대 62일. 일정(반복 펼침) + 켜진 모듈의 할 일 마감·유지보수 예정(지난 건 오늘 칸)·구독 결제일 + 자동차 검사·보험 만료(`vehicle`)·문서 만료(`document`) → `AgendaEntryDto[]`. **요청한 사람이 볼 수 있는 모듈만** (Phase 6 수정) |
| --- | --- | --- |
| GET | `/calendar/events/:id` | 일정 원본 |
| POST | `/calendar/events` | `{ title, startsOn, endsOn?, startTime?, endTime?, recurrence, recurrenceUntil?, location?, notes? }` |
| PATCH/DELETE | `/calendar/events/:id` | 반복 일정은 모든 회차에 적용 |

### Maintenance (`maintenance`, 의존: calendar)

| GET | `/maintenance?archived=true\|false` | 다음 예정일 순, `daysLeft` 포함 |
| --- | --- | --- |
| GET | `/maintenance/:id/history` | 완료 기록 50건 |
| POST | `/maintenance` | `{ name, intervalUnit, intervalCount(1~365), basis: COMPLETION\|FIXED, nextDueOn?, assigneeId?, notes? }`. 이름 중복 409 `DUPLICATE_NAME` |
| PATCH | `/maintenance/:id` | 수정, `archived`로 보관/해제 |
| POST | `/maintenance/:id/complete` | `{ version, doneOn?, note?, cost? }`. version 불일치 409 `VERSION_CONFLICT`. `cost`가 있으면 재정 지출(출처 maintenance) 생성 — 재정 모듈이 꺼져 있으면 409 `MODULE_DISABLED` |
| DELETE | `/maintenance/:id` | 완료 기록 함께 삭제 (만든 지출은 남음) |

### Subscription (`subscription`, 의존: finance)

| GET | `/subscriptions` | 이용 중 → 다음 결제일 순. `nextBillingOn`, `lastPaidOn`, `monthlyAmount` |
| --- | --- | --- |
| GET | `/subscriptions/summary` | 월 환산 합계, 이용 중 개수, 14일 안 결제 예정 |
| GET | `/subscriptions/suggestions` | 최근 4개월 지출 중 같은 곳·비슷한 금액이 2개월 이상인 정기결제 후보 (등록된 곳 제외) |
| GET | `/subscriptions/:id/payments` | 자동 연결된 결제 24건 |
| POST | `/subscriptions` | `{ name, merchant?, amount, cycle: MONTHLY\|YEARLY, billingDay(1~31), billingMonth?(연간 필수), categoryId?, memo? }` |
| PATCH/DELETE | `/subscriptions/:id` | `status: ACTIVE\|PAUSED\|CANCELLED` 포함 |

결제 연결은 API가 아니라 `transaction.created/updated/deleted` 이벤트 Consumer가 한다 (EVENT_SPEC §3).

### Life Graph·검색·이벤트

| GET | `/links?type&id` | 엔티티 하나의 연결 (`other`: 상대 요약, 꺼진 모듈·삭제된 항목은 `available: false`로 제목 가림) |
| --- | --- | --- |
| POST | `/links` | MEMBER. `{ source: {type,id}, target: {type,id} }` 양쪽 존재·같은 공간·모듈 켜짐 검증 (없으면 404, 꺼짐 403). 방향 없이 1개만 저장 |
| DELETE | `/links/:linkId` | MEMBER. 사람이 만든 연결만 (자동 연결은 400) |
| GET | `/search?q&limit` | 켜진 모듈 전체(거래·물건·장소·할 일·일정·유지보수·구독)에서 모듈별 최대 `limit`(1~10)건 |
| GET | `/events/stats` | ADMIN. Outbox 상태별 개수 + 최근 DEAD 10건 |
| POST | `/events/:eventId/retry` | ADMIN. DEAD 이벤트 다시 시도 (없으면 404) |

엔티티 종류: `transaction, item, space, task, calendar_event, maintenance_rule, subscription`.

### 자동화 (`/workspaces/:id/automations`, automation 모듈 필요)

| Method | Path | 권한 | 설명 |
| --- | --- | --- | --- |
| GET | `/automations` | 멤버 | 규칙 목록 (owner 이름, 최근 실행) |
| POST | `/automations` | MEMBER | `{ name, enabled?, definition }` 규칙 DSL v1 (AUTOMATION_ENGINE §2). 트리거·액션 모듈 꺼짐 409 `MODULE_DISABLED`, 이름 중복 409 |
| PATCH | `/automations/:ruleId` | MEMBER | `{ version, name?, enabled?, definition? }` version 불일치 409 `VERSION_CONFLICT`. 저장한 사람이 새 owner |
| DELETE | `/automations/:ruleId` | MEMBER | 실행 이력도 삭제 |
| POST | `/automations/:ruleId/run` | MEMBER | 직접 실행·정해진 시간 규칙을 지금 실행 → 202 실행 id. 이벤트 규칙은 409 `AUTOMATION_NOT_MANUAL` |
| POST | `/automations/dry-run` | MEMBER | `{ definition, eventId? }` 조건 결과·사용한 값·채워진 액션. 쓰기 없음 |
| GET | `/automations/runs?ruleId&status&cursor&limit` | 멤버 | 실행 이력 (최신순, cursor) |
| GET | `/automations/runs/:runId` | 멤버 | 실행 상세 + 단계 |
| POST | `/automations/runs/:runId/retry` | MEMBER | 실패한 실행을 실패한 단계부터 다시. FAILED가 아니면 409 `AUTOMATION_RUN_NOT_RETRYABLE` |

### 알림 (`/workspaces/:id/notifications`)

| Method | Path | 권한 | 설명 |
| --- | --- | --- | --- |
| GET | `/notifications?unread&limit` | 멤버 | 내 알림 + `unreadCount` |
| POST | `/notifications/read-all` | 멤버 | 모두 읽음 → `{ updated }` |
| POST | `/notifications/:notificationId/read` | 멤버 | 204. 내 알림이 아니면 404 |

### Phase 5 Shared Life (SHARED_LIFE.md)

| Method | Path | 권한 | 설명 |
| --- | --- | --- | --- |
| POST | `/workspaces/:id/ownership` | OWNER | `{ userId, password }` 소유권 이전. 비밀번호 틀림 400, 개인 공간 409, 멤버 아님 404 → 갱신된 멤버 목록 |
| GET | `/workspaces/:id/family` | family 모듈 | 멤버별 할 일 분담 `{ tasksEnabled, members[] }` |
| GET | `/workspaces/:id/qr?targetType&targetId` | qr 모듈 | QR 목록 (볼 수 없는 대상 제외, `openCount`, `lastOpenedAt`) |
| POST | `/workspaces/:id/qr` | MEMBER | `{ targetType: item\|space, targetId }` 쓰는 중인 QR이 있으면 그것을 돌려줌 |
| DELETE | `/workspaces/:id/qr/:qrId` | MEMBER | 폐기 |
| POST | `/qr/:code/open` | 로그인 | `{ workspaceId, targetType, targetId, path }`. 멤버 아님·없음 404 `QR_NOT_FOUND`, 폐기 410 `QR_REVOKED` |
| GET | `/me/push` | 로그인 | `{ enabled, publicKey, subscriptions[] }` |
| POST | `/me/push/subscriptions` | 로그인 | `{ endpoint(https), keys: { p256dh, auth }, label? }` 미설정 503 `PUSH_NOT_CONFIGURED` |
| POST | `/me/push/subscriptions/remove` | 로그인 | `{ endpoint }` 이 브라우저 구독 해제 |
| DELETE | `/me/push/subscriptions/:id` | 로그인 | 내 기기 구독 해제 |
| POST | `/me/push/test` | 로그인 | 내 기기로 시험 알림 |
| GET | `/workspaces/:id/live` | VIEWER | SSE `text/event-stream`. `data: { scope, action }` (데이터 내용 없음), 25초마다 `{ scope: 'ping' }` |

### Phase 6 Advanced Modules (ADVANCED_MODULES.md)

경로는 `/workspaces/:id` 아래. 조회는 VIEWER, 쓰기는 MEMBER가 기본이고 다르면 적었다.

| Method | Path | 권한 | 설명 |
| --- | --- | --- | --- |
| GET | `/health/records?metric&from&to&userId&limit` | health | 내 기록. `userId`가 남이면 공유한 기록만 |
| GET | `/health/summary?days&userId` | health | 지표별 최근값·평균·변화·하루 값 시리즈 `HealthSummaryDto` (`days` 7–366, 기본 30) |
| GET | `/health/sharers` | health | 공유한 기록이 있는 다른 멤버 |
| POST | `/health/records` | MEMBER | `{ metric, value(저장 단위 정수), recordedOn, activity?, note?, shared=false }` 범위 밖 400 |
| PATCH·DELETE | `/health/records/:recordId` | 본인 | `{ shared?, note? }`. 남의 기록 404 |
| GET | `/vehicles?archived` | vehicle | 평균 연비·올해 유지비 포함 |
| GET | `/vehicles/:vehicleId` | vehicle | 기록·통계(12개월)·연결된 교체 주기 `VehicleDetailDto` |
| POST·PATCH·DELETE | `/vehicles`, `/vehicles/:vehicleId` | MEMBER | 같은 이름 409 `DUPLICATE_NAME` |
| POST | `/vehicles/:vehicleId/logs` | MEMBER | `{ kind, loggedOn, odometer?, cost?, fuelAmount?(ml·Wh), fullTank, note? }` 재정이 켜져 있으면 지출 기록 |
| DELETE | `/vehicles/:vehicleId/logs/:logId` | MEMBER | 연결된 지출은 취소 처리 |
| POST | `/vehicles/:vehicleId/maintenance` | MEMBER | `{ name, intervalUnit, intervalCount }` 유지보수 항목 생성 + 연결 |
| GET | `/documents?category&q&archived&expiringWithin` | documents | 최신 버전·남은 날 포함 |
| GET | `/documents/:docId` | documents | 버전 목록 + 최근 다운로드 20건 |
| POST·PATCH·DELETE | `/documents`, `/documents/:docId` | MEMBER | 삭제 시 모든 버전 파일·저장소 객체 삭제 |
| POST | `/documents/:docId/versions` | MEMBER | multipart `file`, PDF·JPEG·PNG·WEBP 10MB 이하(내용 검사, 아니면 415, 크면 413). 암호화 저장 |
| GET | `/documents/:docId/download?version` | VIEWER | 복호화해 `attachment`·`no-store`로 전송, 감사 로그 `document.downloaded`. 키 없음 503 `FILE_ENCRYPTION_UNAVAILABLE` |
| GET | `/spaces/:spaceId/layout` | space | `SpaceLayoutDto` (저장 전이면 version 0, 기본 400×300cm) |
| PUT | `/spaces/:spaceId/layout` | MEMBER | `{ width, height, shapes[], version }` 낡은 version 409 `VERSION_CONFLICT`, 물건 모듈 꺼짐·안 보임 409 `MODULE_DISABLED` |
| GET·POST | `/custom/modules` | custom / MEMBER | `{ name, description?, icon?, fields[] }` 칸 키는 서버가 만든다 |
| PATCH | `/custom/modules/:moduleId` | MEMBER | `{ version, name?, fields?, archived? }` 칸 종류 변경 400 `CUSTOM_FIELD_CHANGE_INVALID`, 낡은 version 409 |
| DELETE | `/custom/modules/:moduleId` | ADMIN | 기록 포함 삭제 |
| GET·POST | `/custom/modules/:moduleId/records?q&limit` | custom / MEMBER | `{ data }` 칸 정의로 검증, 틀리면 400 `CUSTOM_RECORD_INVALID` |
| PATCH·DELETE | `/custom/modules/:moduleId/records/:recordId` | MEMBER | |
| POST | `/custom/templates` | ADMIN | `{ moduleId, description? }` 구조만 공개 (다시 공개하면 갱신) |
| POST | `/custom/templates/:templateId/install` | ADMIN | `{ name? }` 새 키로 설치. 같은 이름 409, 없거나 중단됨 404 `TEMPLATE_NOT_FOUND` |
| GET | `/templates?q&mine` (Workspace 밖) | 로그인 | 공개된 템플릿 |
| DELETE | `/templates/:templateId` (Workspace 밖) | 작성자 | 공개 중단. 작성자가 아니면 404 |

### Phase 7 운영 (OPERATIONS.md)

| Method | Path | 권한 | 설명 |
| --- | --- | --- | --- |
| GET | `/me/mfa` | 로그인 | `{ enabled, enabledAt, recoveryCodesLeft }` |
| POST | `/me/mfa/setup` | 로그인 | `{ password }` → `{ secret, otpauthUrl }`. 이미 켜짐 409 `MFA_ALREADY_ENABLED` |
| POST | `/me/mfa/enable` | 로그인 | `{ code }` → `{ codes }` 복구 코드(한 번만). 다른 기기 로그아웃. 설정 안 함 409 `MFA_SETUP_MISSING` |
| POST | `/me/mfa/disable` | 로그인 | `{ password, code }` 꺼짐 409 `MFA_NOT_ENABLED` |
| POST | `/me/mfa/recovery-codes` | 로그인 | `{ password, code }` → 새 복구 코드 (이전 것 무효) |
| GET | `/workspaces/:id/export` | ADMIN | 공간 데이터 JSON 내려받기 (attachment, no-store), 1분 5번 |
| GET | `/health/ready` | 공개 | `ReadinessDto` DB 안 되면 503 |
| GET | `/metrics` | Bearer `METRICS_TOKEN` | Prometheus 텍스트. 토큰 설정 안 하면 404 |

### Health

| GET | `/health` | 공개 | `{ status, db }` |
| --- | --- | --- | --- |
