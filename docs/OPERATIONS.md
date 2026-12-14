# Operations (Phase 7)

운영 준비: 보안 점검, 2단계 인증, 백업·복원, 문서 키 교체, 상태 확인·지표, 데이터 내보내기, CI.
**부하 테스트(k6)는 이번 단계에서 하지 않았다** (같은 PC에서 API·DB·도구를 함께 돌리면 PC 전체가 느려져서. 배포 환경이 정해진 뒤 그 환경에서 한다).
**서버 배포 구성도 아직 없다** (어디에 띄울지 정한 뒤 진행).

## 1. 보안 점검 결과

| 항목 | 상태 |
| --- | --- |
| 의존성 취약점 (`pnpm audit --prod`) | high 2건 (Prisma CLI 설정 로더의 `effect`·`deepmerge-ts`, 빌드·마이그레이션 때만 쓰임) → 루트 `pnpm.overrides`로 패치 버전 고정, 0건. CI가 high 이상이면 실패 |
| 웹 보안 헤더 | `Content-Security-Policy` 추가 (모든 자원 같은 출처, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri`·`form-action 'self'`), `Cross-Origin-Opener-Policy: same-origin`. 기존 `X-Frame-Options`·`nosniff`·`Referrer-Policy`·`Permissions-Policy` 유지 |
| CSP 한계 | `script-src 'unsafe-inline'`: Next.js 하이드레이션 인라인 스크립트 때문. nonce 방식은 모든 페이지를 요청마다 렌더링해야 해서 쓰지 않았다. 사용자 입력을 HTML로 넣는 곳은 QR SVG(라이브러리가 만든 것) 하나뿐 |
| HTTPS 관련 | `upgrade-insecure-requests`·HSTS는 넣지 않았다: 집 안 네트워크 주소(`http://192.168.x.x`)로 쓰면 스크립트 요청이 https로 바뀌어 화면이 깨진다 (운영 빌드로 확인). HTTPS 강제는 배포 구성에서. http 주소에서는 브라우저가 COOP 헤더를 무시한다는 경고를 콘솔에 낸다 (동작 영향 없음) |
| 운영 빌드 확인 | `next build` + `next start`로 localhost와 `http://192.168.0.147:3100`에서 로그인·홈 화면, 스크립트 13개 모두 로드·하이드레이션, CSP 위반 없음 |
| API 보안 헤더 | helmet (기존) |
| nginx | `server_tokens off`, 업로드 한도 12MB(문서 10MB + multipart), 실시간 신호(SSE) 경로 버퍼링 끔 |
| Docker 구성 누락 수정 | API·워커 컨테이너에 `FILE_ENCRYPTION_KEY`·VAPID 키가 전달되지 않던 것 (Phase 5·6) |

## 2. 2단계 인증 (TOTP)

- RFC 6238 (HMAC-SHA1, 6자리, 30초) — 구글 OTP, Microsoft Authenticator 등 일반 인증 앱. 외부 서비스 없음. 직접 구현(`core/auth/totp.ts`)하고 RFC 부록 B 값으로 단위 테스트.
- 켜기: 비밀번호 확인 → 비밀 키(160비트)·QR → 앱 코드로 확인 → 복구 코드 8개(한 번만 보여 줌, SHA-256 해시만 저장). **켜면 다른 기기 세션은 로그아웃.**
- 로그인: 비밀번호가 맞으면 세션 대신 확인 토큰(5분, 해시만 저장) → `POST /auth/login/mfa`로 코드 또는 복구 코드.
- **추측 방지**: 확인 토큰당 시도 5번. `attempts < 5` 조건부 원자적 증가라서 동시에 보내도, IP가 달라도 5번을 넘지 않는다 (e2e: 10번 동시 → 정확히 5번만 셈). 기존 IP별 빈도 제한도 함께.
- **재사용 방지**: 받아들인 30초 구간 번호(`totp_last_step`)보다 큰 구간만 받는다 (조건부 updateMany). 같은 코드로 동시에 로그인해도 세션 1개.
- 복구 코드는 `used_at IS NULL` 조건으로 한 번만. 끄기·복구 코드 다시 만들기는 비밀번호 + 지금 코드.
- 감사 로그: `auth.mfa_enabled`·`auth.mfa_disabled`·`auth.mfa_failed`·`auth.mfa_recovery_used`·`auth.mfa_recovery_regenerated`.
- 비밀 키는 DB에 평문으로 둔다 (로그인 때 계산해야 해서). DB가 통째로 새는 경우는 백업 암호화·DB 접근 통제로 막는다. 비밀번호 해시(Argon2id)와 함께 있어야만 로그인할 수 있다.

## 3. 백업과 복원

`apps/api/src/ops/ops-cli.ts` (빌드하면 `dist/ops/ops-cli.js`). 로컬에서는 `pnpm --filter @life-os/api ops <명령>` (`.env`를 읽는다).

| 명령 | 하는 일 |
| --- | --- |
| `backup [--dir 경로] [--keep 14]` | DB 전체 `pg_dump -Fc` + 파일 저장소 모든 객체 → 백업 파일 1개 (`backups/lifeos-YYYYMMDD-HHmmss.lobk`). 쓴 뒤 다시 열어 확인. 최신 N개만 남김 |
| `verify <파일>` | 복호화·해시 확인, 만든 시각·마이그레이션·객체 수 표시 |
| `restore <파일> --target-db <이름>` | **다른 이름의 DB로** 복원해 확인 (없으면 만든다). 지금 쓰는 DB나 저장소에 덮어쓰려면 `--yes` 필요, 객체까지 되돌리려면 `--objects --yes` |

- 파일 형식: `LIFEOS-BACKUP` + 형식 버전 + AES-256-GCM(`BACKUP_ENCRYPTION_KEY`). 안에 DB 덤프, `objects/<키>`, 마지막에 manifest(항목별 크기·SHA-256, 마지막 마이그레이션 이름).
- **복원은 전체를 복호화해 인증 태그·해시를 확인한 뒤에만 쓴다** — 바뀌거나 잘린 백업은 아무것도 복원하지 않는다.
- 문서 파일은 저장소에 이미 암호화된 채로 들어간다. 복원한 문서를 열려면 **그때의 `FILE_ENCRYPTION_KEY`도 필요**하다. 두 키(`BACKUP_ENCRYPTION_KEY`, `FILE_ENCRYPTION_KEY`)는 백업 파일과 **다른 곳**에 보관한다.
- DB 도구는 기본으로 docker compose의 postgres 컨테이너 안에서 실행한다 (`PG_TOOLS=local`이면 이 컴퓨터에 설치된 pg_dump 18).
- 메모리에 백업 전체를 올린다 (가정용 규모 가정, 수백 MB까지). 더 크면 스트리밍 방식으로 바꾼다 (예정).
- 자동 실행: 앱이 스스로 돌리지 않는다. Windows 작업 스케줄러·cron으로 `backup`을 매일 돌린다. 백업 파일은 다른 디스크·다른 장소로 복사해 둔다.
- 확인 결과 (2026-12-14, 개발 데이터): 백업 0.36MB(DB + 객체 2개) → `verify` 정상 → `lifeos_restore_check`로 복원 → users·files·transactions·documents·health_records·audit_logs 행 수가 원본과 같음. 지금 DB로 `--yes` 없이 복원하면 거부됨.

## 4. 문서 암호화 키 교체

1. 새 키를 만든다: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
2. `.env`에서 지금 키를 `FILE_ENCRYPTION_KEY_PREVIOUS`로 옮기고, `FILE_ENCRYPTION_KEY`에 새 키를 넣고 API·워커를 다시 시작한다. 이때부터 새 업로드는 새 키, 기존 문서는 이전 키로 열린다 (GCM 태그로 맞는 키를 고른다).
3. `pnpm --filter @life-os/api ops rotate-file-key` — 이전 키로 된 파일만 새 키로 다시 암호화한다. 중간에 멈춰도 다시 실행하면 이어서 한다.
4. 실패가 0이면 `FILE_ENCRYPTION_KEY_PREVIOUS`를 지운다. 이전 키는 그 키로 만든 **백업**을 복원할 일이 없어질 때까지 따로 보관한다.

## 5. 상태 확인과 지표

| 경로 | 인증 | 내용 |
| --- | --- | --- |
| `GET /api/v1/health` | 없음 | 살아 있는지 (DB 안 되면 503). docker compose API healthcheck가 쓴다 |
| `GET /api/v1/health/ready` | 없음 | DB·저장소·워커. DB 안 되면 503 `down`, 저장소 안 되거나 이벤트가 5분 넘게 밀리면 200 `degraded`. 숫자만 (데이터 내용·설정 값 없음) |
| `GET /api/v1/metrics` | `Authorization: Bearer <METRICS_TOKEN>` | Prometheus 텍스트. `METRICS_TOKEN`이 없으면 404 |

지표: `lifeos_http_requests_total{method,route,status}`, `lifeos_http_request_duration_seconds` (히스토그램), `lifeos_db_up`, `lifeos_outbox_events{state=pending|overdue|dead}`, `lifeos_automation_runs_last_day{status}`, 프로세스 메모리·가동 시간.
라벨은 라우트 템플릿(`/api/v1/workspaces/:workspaceId/...`)이라 사용자·공간 id가 들어가지 않는다 (e2e 확인). 프로세스 메모리에만 쌓여 재시작하면 0부터 (Prometheus counter 규칙).
지표를 모으고 경보를 보내는 서버(Prometheus·Grafana 등)는 배포 환경과 함께 정한다 (예정).

## 6. 공간 데이터 내보내기

- `GET /api/v1/workspaces/:id/export` (ADMIN 이상, 1분 5번) → `lifeos-export-YYYY-MM-DD.json` 내려받기. 화면: 공간 설정 → 데이터 내보내기.
- 각 모듈 데이터는 **그 모듈 서비스의 `exportData`** 로만 읽는다 (다른 모듈 테이블 직접 접근 없음). 하나의 REPEATABLE READ 트랜잭션이라 모듈 사이가 같은 시점.
- 넣는 것: 공간 정보, 멤버(이름·역할, 이메일은 빼고), 켜져 있고 볼 수 있는 모듈의 기록, 양쪽 모듈을 볼 수 있는 Life Graph 연결.
- 빼는 것: **다른 사람의 건강 기록(공유한 것 포함)**, 꺼진 모듈, 파일 바이트(물건 사진·문서 파일), 결제 알림 원문·수집 기기, 감사 로그, 알림, 자동화 실행 이력, 대시보드 배치.
- 금액은 최소 화폐 단위 정수 (BigInt는 안전한 범위면 숫자, 아니면 문자열). 내보내면 감사 로그·활동에 `workspace.exported`.
- 가져오기(내보낸 파일로 공간 다시 만들기)는 예정.

## 7. CI (GitHub Actions)

`.github/workflows/ci.yml` — `main` push와 PR마다:
- `check`: 설치 → 패키지 빌드 → 전체 타입 검사 → 단위 테스트 → `pnpm audit --prod --audit-level high` → API·웹 빌드.
- `e2e`: PostgreSQL 18·RustFS 서비스 컨테이너로 테스트 DB 마이그레이션 → 통합 테스트 전체. JWT·문서 키는 실행마다 새로 만든다 (저장소 Secrets 불필요).
- 비용: 공개 저장소는 무료, 비공개 저장소는 GitHub Free 월 2,000분 안에서 무료이고 기본 지출 한도 $0이라 넘으면 멈출 뿐 청구되지 않는다.
- GitHub에서 아직 한 번도 실행해 보지 않았다 (푸시하면 처음 실행된다). 같은 명령을 로컬에서 돌려 통과를 확인했다.

## 8. 집 PC 배포 (Docker + Tailscale Funnel)

비용 0원 구성: 이 PC의 Docker 스택(`http://localhost:8080`)을 Tailscale Funnel이 공개 HTTPS 주소 `https://<PC이름>.<tailnet>.ts.net`으로 내보낸다. 도메인·공유기 포트 개방 불필요.

1. Tailscale 설치·로그인 (계정은 본인이 만든다): `winget install --id Tailscale.Tailscale` → 트레이 아이콘에서 로그인.
2. `.env`에 `PUBLIC_ORIGIN=https://<PC이름>.<tailnet>.ts.net,http://localhost:8080` → `docker compose --profile app up -d` (api·worker 재생성).
   - CSRF 검사는 이 목록의 주소만 허용한다 (`WEB_ORIGIN` 쉼표 목록, `parseOrigins`).
3. `tailscale funnel --bg 8080` — 처음이면 관리 콘솔에서 HTTPS 인증서·Funnel을 켜는 링크가 나온다.
4. 확인: 휴대폰 LTE(와이파이 끔)에서 공개 주소 접속 → 로그인 → 홈 화면에 추가(PWA)·푸시 알림.

- 확인 (2026-12-14): 공개 경로(Tailscale Funnel 중계 서버 경유)로 HTTPS 인증서 정상, `/health/ready` ok, 로그인 → Secure 쿠키 → `/me` 200, 다른 출처 403. Funnel이 실제 접속자 IP를 `X-Forwarded-For`로 넘기고 API는 `TRUST_PROXY=uniquelocal`로 Docker 내부 주소만 건너뛰어 접속자별 빈도 제한이 동작한다.
- 이 PC에서 공개 주소를 열면 Tailscale 내부 경로로 간다 (MagicDNS). 바깥 경로 확인은 휴대폰 LTE로 한다.
- Funnel 끄기: `tailscale funnel --https=443 off`. 상태: `tailscale funnel status`. Funnel 설정은 Tailscale이 기억해서 PC를 다시 켜도 유지된다.
- **초대 링크·Life QR은 만든 화면의 주소를 그대로 쓴다** (`window.location.origin`). 가족에게 줄 링크·QR은 공개 주소로 접속해서 만든다.
- `http://192.168.x.x:8080`(집 안 IP)로는 로그인이 안 된다: 운영 모드 쿠키는 Secure라서 HTTPS나 localhost에서만 저장된다. 집 안에서도 공개 주소를 쓴다.
- 컨테이너는 `restart: unless-stopped`라 Docker Desktop이 켜지면 같이 켜진다. Docker Desktop 설정의 "로그인 시 시작"과 Windows 절전 끄기가 필요하다 (PC가 잠들면 서비스도 멈춘다).
- 매일 백업: `infrastructure/scripts/backup.ps1`을 작업 스케줄러 `LifeOS Backup`(매일 03:30, 놓치면 다음 켤 때)으로 실행. 결과는 `backups/backup.log`, 최신 14개 보관. 백업 파일은 가끔 다른 디스크·클라우드 드라이브로 복사한다 (PC 디스크 고장 대비).
- 코드를 바꾼 뒤: `git pull` → `docker compose --profile app up -d --build` → `pnpm --filter @life-os/api build` (백업 도구용).

## 9. 남은 일 (예정)

- 배포는 집 PC + Tailscale Funnel로 결정 (§8). 그 환경에서 k6 부하 테스트는 하지 않는다 (같은 PC).
- 이메일 인증·비밀번호 재설정 메일 (메일 발송 서비스 선택 필요).
- 지표 수집·경보 서버, 백업 자동 실행·외부 보관, 내보낸 파일 가져오기.
- 백업·복원 스트리밍(대용량), 2단계 인증 비밀 키 암호화 보관.
