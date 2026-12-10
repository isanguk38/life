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

## 엔드포인트 (Phase 1)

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

### Health

| GET | `/health` | 공개 | `{ status, db }` |
| --- | --- | --- | --- |
