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

## 엔드포인트 (Phase 1~2)

### Auth

| Method | Path | 권한 | 설명 |
| --- | --- | --- | --- |
| GET | `/auth/csrf` | 공개 | CSRF 쿠키 발급, `{ csrfToken }` |
| POST | `/auth/signup` | 공개 | `{ email, password, displayName, timezone? }` → 개인 공간 생성, 로그인 쿠키 설정 |
| POST | `/auth/login` | 공개 | `{ email, password }` |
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
| GET | `/finance/transactions?month&kind&categoryId&accountId&limit&cursor` | 거래 목록 (무효 거래 포함, `voided`) |
| POST/PATCH/DELETE | `/finance/transactions[/:id]` | 직접 기록한 거래만 수정·삭제 가능 (출처 있는 거래 → 409 `TRANSACTION_MANAGED_BY_SOURCE`) |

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
| GET | `/files/:id/content` | 멤버만, API가 스트리밍 (공개 URL 없음) |
| DELETE | `/files/:id` | MEMBER |

저장소가 설정되지 않으면 503 `FILE_STORAGE_UNAVAILABLE`.

### Health

| GET | `/health` | 공개 | `{ status, db }` |
| --- | --- | --- | --- |
