# Roadmap

| Phase | 범위 | 상태 |
| --- | --- | --- |
| 1 Platform Foundation | 모노레포, Docker 구성, DB, 가입/로그인/세션, Workspace·초대·RBAC, Module Registry, 디자인 시스템, PC·모바일 레이아웃, 위젯 대시보드, 감사 로그 | **완료 (2026-12-10)** |
| 2 Core Life Modules | Finance, Home Space, Inventory, Food, Shopping, 파일 업로드(S3) | 예정 |
| 3 Connected Life | Life Graph, Outbox/Domain Events, Worker, Calendar, Tasks, Maintenance, Subscription, 통합 검색 v1 | 예정 |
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
