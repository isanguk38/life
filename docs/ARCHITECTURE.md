# Architecture

## 1. 개요

Life OS는 **Modular Monolith**로 시작한다. 하나의 NestJS 프로세스 안에서 모듈 경계를 엄격하게 지키고,
트래픽·팀 규모가 요구할 때 특정 모듈(예: Automation Worker)만 독립 프로세스로 분리한다.

```
┌──────────────┐  ┌──────────────┐
│  PC Browser  │  │  Mobile PWA  │
└──────┬───────┘  └──────┬───────┘
       └────────┬────────┘
                ▼
┌─────────────────────────────────────┐
│ Next.js (apps/web)                  │  App Router, TanStack Query, Zustand
│  /api/* → rewrite → API 서버        │  same-origin 프록시 (쿠키·CSRF 단순화)
└────────────────┬────────────────────┘
                 ▼
┌─────────────────────────────────────┐
│ NestJS (apps/api)  /api/v1          │
│  Global: Throttler · CSRF · Logger  │
│  core/   auth, workspace,           │
│          permissions, module-       │
│          registry, audit, health    │
│  modules/ dashboard (+Phase2~)      │
│  core/events·scheduler, automation  │
└───────┬─────────────────────────────┘
        │      ┌─────────────────────────────┐
        │      │ Worker (dist/worker.js, P4) │
        │      │ Outbox · 자동화 · 스케줄러  │
        │      └──────────────┬──────────────┘
        ▼                     ▼
┌──────────────────────────────┐   ┌──────────────┐
│ PostgreSQL (Prisma, Outbox,  │   │ S3 Storage   │
│ 작업 큐 = 폴링·SKIP LOCKED)  │   │ RustFS (P2~) │
└──────────────────────────────┘   └──────────────┘
```

## 2. 기술 스택 (검증된 버전, 2026-12)

| 영역 | 선택 | 비고 |
| --- | --- | --- |
| 언어 | TypeScript 5.9 (strict) | TS 7(네이티브 컴파일러)은 데코레이터 메타데이터·ts-jest 호환성 검증 후 전환 |
| Web | Next.js 16 (App Router), React 19 | |
| 스타일 | Tailwind CSS 4, Radix UI 프리미티브 기반 shadcn 스타일 컴포넌트 | 컴포넌트는 `apps/web/src/components/ui`에 소유 |
| 서버 상태 / 클라이언트 상태 | TanStack Query 5 / Zustand 5 | |
| 대시보드 | react-grid-layout | |
| 2D 배치도 | Konva 10 + react-konva 19 (MIT) | Phase 6, 브라우저 전용으로 지연 로드 |
| 차트 | 직접 그린 SVG·HTML (추세선, 월별 막대) | Phase 6. 차트 라이브러리는 아직 쓰지 않음 |
| 파일 암호화 | Node `crypto` AES-256-GCM | Phase 6 문서 (`FILE_ENCRYPTION_KEY`) |
| API | NestJS 11 (Express) | Nest 12는 생태계 호환 확인 후 전환 |
| 검증 | Zod 4 (packages/contracts 공유) | Swagger 스키마도 Zod에서 생성 |
| DB | PostgreSQL 16+ (로컬 18 검증), Prisma 6 | Prisma 7+는 드라이버 어댑터 전환 검토 후 |
| 인증 | Argon2id (`@node-rs/argon2`), JWT access + 회전형 refresh | |
| 로그 | pino (nestjs-pino), 민감정보 redact | |
| 테스트 | Jest + Supertest (실 DB), Playwright | k6는 배포 환경이 정해진 뒤 |
| CI | GitHub Actions (`.github/workflows/ci.yml`) | Phase 7: 타입 검사·단위·취약점·빌드·e2e(PostgreSQL·RustFS 서비스) |
| 운영 | 상태 확인 `/health/ready`, Prometheus 텍스트 `/metrics`(토큰), 암호화 백업 CLI | Phase 7 ([OPERATIONS.md](OPERATIONS.md)) |
| 큐 | Redis + BullMQ | Phase 3(Outbox 릴레이)부터 사용 |
| 배포 | Docker Compose + Nginx | |

Phase 1 이후 도입 예정 라이브러리(FullCalendar, ECharts, React Flow)는 해당 Phase 시작 시 버전·라이선스를 검증한다 (Konva는 Phase 6에 MIT 확인 후 도입).
FullCalendar 프리미엄 플러그인은 상용 라이선스이므로 MIT 범위 기능만 사용한다.

## 3. 모노레포 구조

```
life-os/
├── apps/
│   ├── api/                       # NestJS
│   │   ├── src/
│   │   │   ├── common/            # AppError, Zod 파이프, 데코레이터, 쿠키 유틸
│   │   │   ├── infrastructure/    # PrismaService, 설정
│   │   │   ├── core/
│   │   │   │   ├── auth/          # 가입·로그인·세션·CSRF
│   │   │   │   ├── users/         # 프로필·비밀번호·계정 삭제
│   │   │   │   ├── workspace/     # 공간·멤버·초대
│   │   │   │   ├── permissions/   # 역할 매트릭스, WorkspaceGuard
│   │   │   │   ├── module-registry/
│   │   │   │   ├── audit/
│   │   │   │   └── health/
│   │   │   └── modules/
│   │   │       └── dashboard/
│   │   └── test/                  # e2e (실 DB)
│   ├── web/                       # Next.js
├── packages/
│   ├── contracts/                 # Zod 스키마, 레지스트리, 에러 코드
│   ├── database/                  # Prisma schema, migrations
│   └── categorizer/               # 결제 분류: 학습 데이터·스크립트·사전·모델 (P4.5)
├── infrastructure/{docker,nginx}/
├── docs/
├── docker-compose.yml
└── AGENTS.md
```

기획안의 `packages/ui`, `packages/types`, `packages/validation`, `packages/config`는 Phase 1에서
`packages/contracts`(types + validation)와 `apps/web/src/components/ui`(ui)로 통합했다.
웹 앱이 둘 이상이 되면 `packages/ui`로 분리한다.

## 4. 모듈 경계 규칙

1. 모듈은 자신이 소유한 테이블만 Prisma로 접근한다 (AGENTS.md의 소유 표 참조).
2. 다른 모듈의 데이터가 필요하면 해당 모듈이 export한 **Application Service 메서드**를 호출한다.
3. 상태 변경을 다른 모듈에 알릴 때는 **Domain Event**를 발행한다 (Phase 3: Outbox).
4. 모듈 간 순환 의존 금지. 의존 방향: `modules/* → core/*`, `core/* → common, infrastructure`.
5. 모든 Workspace 범위 라우트는 `/workspaces/:workspaceId/...` 형식이며 `WorkspaceGuard`가 멤버십·역할을 DB에서 검증한다.

## 5. 요청 처리 흐름

```
Request
 → Throttler (IP 기준, 인증 라우트는 더 엄격)
 → CsrfGuard (변경 메서드: 쿠키 토큰 == 헤더 토큰)
 → AuthGuard (access JWT 검증 + 세션 미폐기 확인, @Public 제외)
 → WorkspaceGuard (:workspaceId 멤버십 + @RequireRole)
 → ZodValidationPipe
 → Controller → Service (트랜잭션) → Prisma
 → AuditService (같은 트랜잭션 안에서 기록)
 → 표준 응답 / AppError → { error: { code, message, details? } }
```

## 6. 인증 구조

- access token: JWT(HS256, 15분), `lifeos_at` HttpOnly 쿠키, payload `{ sub, sid }`.
  AuthGuard는 매 요청 세션(`sid`)이 폐기되지 않았는지 확인한다 → 로그아웃·세션 강제종료가 즉시 반영된다.
- refresh token: 256bit 난수, DB에는 SHA-256 해시만 저장. `lifeos_rt` HttpOnly 쿠키(path `/api/v1/auth`, 30일).
  사용 시마다 회전(rotation)하며 같은 family로 이어진다.
  - 폐기된 토큰 재사용 → 탈취로 간주, family 전체 폐기 + 감사 로그.
  - 단, 회전 후 10초 이내 재사용은 다중 탭 경합으로 보고 `REFRESH_RACE`(409)만 반환한다(클라이언트는 원 요청을 재시도).
- 운영 환경에서는 모든 인증 쿠키에 `Secure`를 적용한다. `SameSite=Lax`.

## 7. 설정

모든 설정은 환경변수(`.env`)로 주입하고 시작 시 Zod로 검증한다. 누락 시 서버가 시작되지 않는다.
`.env.example`에 키 목록을 유지한다.

## 8. 분리 전략 (향후)

| 후보 | 분리 시점 | 방법 |
| --- | --- | --- |
| Worker (Outbox 릴레이, 자동화, 스케줄러) | Phase 4 (구현) | 같은 코드베이스의 별도 엔트리포인트 `apps/api/src/worker.ts`(HTTP 없음). `BACKGROUND_WORKER=inline`이면 API 프로세스 안에서도 돈다(개발 기본). Compose는 API를 `off`, `worker` 서비스가 처리. 폴링 간격 `WORKER_POLL_MS`, `SCHEDULER_POLL_MS`. SKIP LOCKED·unique 키라 여러 개 동시 실행 안전 |
| 검색 | 데이터·한국어 품질 요구 증가 시 | PostgreSQL FTS → 외부 엔진 |
| 파일 | Phase 2 (구현) | S3 호환 스토리지(로컬 RustFS). 업로드·다운로드 모두 API 경유(멤버십 매 요청 확인), 공개·서명 URL 없음. 대용량·외부 공유가 필요해지면 짧은 만료 서명 URL 도입 |
