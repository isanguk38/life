# Life OS

연결된 생활 운영체제. 현재 **Phase 6 (Advanced Modules)** 까지 구현되어 있다 ([docs/ROADMAP.md](docs/ROADMAP.md)).
설계 문서는 [`docs/`](docs/), 개발 규칙은 [`AGENTS.md`](AGENTS.md) 참조.

## 요구 사항

- Node.js 22+ / pnpm 10+
- Docker Desktop (PostgreSQL 18, Redis 7 컨테이너)

## 로컬 실행

```powershell
pnpm install
copy .env.example .env   # 비밀값(POSTGRES_PASSWORD, JWT_ACCESS_SECRET, S3_ACCESS_KEY, S3_SECRET_KEY)을 직접 채운다
docker compose up -d postgres redis storage   # storage = RustFS (S3 호환, 사진 업로드)
pnpm build:packages      # contracts, database(Prisma Client) 빌드
pnpm db:deploy           # 개발 DB(lifeos)에 마이그레이션 적용 (스키마 변경 시 pnpm db:migrate)
pnpm --filter @life-os/database migrate:test   # 테스트 DB(lifeos_test)에 마이그레이션 적용
pnpm dev                 # web http://localhost:3000, API http://localhost:4000
```

- API 문서(Swagger): http://localhost:4000/api/docs (production 제외)
- 웹은 `/api/*` 를 API로 프록시하므로 브라우저는 3000번만 사용한다.
- PostgreSQL은 호스트 포트 **5433** (기존 로컬 Postgres와 충돌 방지), Redis는 6379.
- 휴대폰 알림(Web Push)을 쓰려면 `npx web-push generate-vapid-keys`로 만든 키를 `.env`의 `VAPID_PUBLIC_KEY`·`VAPID_PRIVATE_KEY`에 넣는다. 비워 두면 휴대폰 알림만 꺼진다 (앱 안 알림은 그대로). 문서: [docs/SHARED_LIFE.md](docs/SHARED_LIFE.md)
- 문서 모듈(파일 암호화 보관)을 쓰려면 `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`로 만든 값을 `.env`의 `FILE_ENCRYPTION_KEY`에 넣는다. 비워 두면 문서 파일 올리기·내려받기만 503이 된다. **키를 잃으면 이미 올린 문서를 열 수 없으니** 따로 안전하게 보관한다. 문서: [docs/ADVANCED_MODULES.md](docs/ADVANCED_MODULES.md)

## 테스트

```powershell
pnpm typecheck
pnpm test          # contracts + categorizer + API 단위 테스트
pnpm test:e2e      # API 통합 테스트 (실제 lifeos_test DB, 동시성·권한 포함)
pnpm test:browser  # Playwright PC·모바일 (pnpm dev 실행 중이어야 함)
```

e2e 설정은 DB 이름에 `test`가 없으면 실행을 거부한다. GitHub에 푸시하면 같은 검사가 CI(`.github/workflows/ci.yml`)로 돈다.

## 운영 (Phase 7)

```powershell
pnpm --filter @life-os/api build
pnpm --filter @life-os/api ops backup              # backups/ 에 암호화 백업 (BACKUP_ENCRYPTION_KEY 필요)
pnpm --filter @life-os/api ops verify <백업 파일>
pnpm --filter @life-os/api ops restore <백업 파일> --target-db lifeos_restore_check
```

백업 키(`BACKUP_ENCRYPTION_KEY`)와 문서 키(`FILE_ENCRYPTION_KEY`)는 백업 파일과 다른 곳에 보관한다. 키 교체·지표·내보내기: [docs/OPERATIONS.md](docs/OPERATIONS.md)
`test:browser`는 개발 DB에 `@e2e.test` 계정을 생성한다.

## Docker 전체 스택

```powershell
docker compose --profile app up -d --build   # http://localhost:8080 (Nginx → web/api)
```

Docker 스택은 Compose의 postgres(개발 DB)를 그대로 사용한다. `pnpm dev`와 동시에 띄울 필요는 없다.
밖에서 접속(휴대폰·가족)은 Tailscale Funnel로 공개 HTTPS 주소를 붙인다: [docs/OPERATIONS.md](docs/OPERATIONS.md) §8.
