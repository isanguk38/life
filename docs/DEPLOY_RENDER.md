# Render 배포 (자동 배포)

설정 파일: 저장소 루트의 [`render.yaml`](../render.yaml) (Render Blueprint). `main`에 푸시하면 바뀐 서비스가 자동으로 다시 배포된다.

## 1. 구성 — docker-compose와 무엇이 같고 다른가

Render는 서버(VM)를 빌려 주고 그 안에 Docker를 설치하는 방식이 아니다. **컨테이너 하나를 서비스 하나로** 띄운다.
그래서 `docker compose`를 그대로 돌리지 않고, compose의 컨테이너를 같은 이미지·같은 설정의 Render 서비스로 하나씩 옮겼다.

| docker-compose | Render 서비스 | 종류 | 이미지 | 저장 공간 |
| --- | --- | --- | --- | --- |
| postgres | `lifeos-postgres` | 사설 서비스 | `postgres:18-alpine` (compose와 같음) | 디스크 10GB `/var/lib/postgresql` |
| storage | `lifeos-storage` | 사설 서비스 | `rustfs/rustfs:latest` (compose와 같음) | 디스크 10GB `/data` |
| api | `lifeos-api` | 사설 서비스 | `api.Dockerfile` | — |
| worker | `lifeos-worker` | 백그라운드 워커 | `api.Dockerfile` (같은 이미지) | — |
| web + nginx | `lifeos-web` | 공개 웹 서비스 | `web.Dockerfile` | — |
| redis | 만들지 않음 | — | 앱이 쓰지 않는다 | — |

- **인터넷에 열리는 것은 `lifeos-web` 하나뿐이다.** DB·파일 저장소·API는 Render 사설망 안에서만 접근된다.
- nginx는 필요 없다. HTTPS·도메인은 Render가 처리하고, `/api/*`는 Next.js가 `lifeos-api`로 프록시한다 (`next.config.ts` rewrites).
- 서비스 주소는 Render가 정한다. `fromService … property: host`로 서로의 사설 호스트 이름을 받는다.
- **비밀값은 Render가 만든다** (`generateValue`): DB 비밀번호, JWT 비밀키, 파일 저장소 키. 저장소에도 채팅에도 남지 않는다.
- 같은 지역(`singapore`)에 둔다. 사설망은 같은 지역 서비스끼리만 통한다. 지역은 만든 뒤 바꿀 수 없다.

### 시작 순서와 마이그레이션

`lifeos-api`·`lifeos-worker`는 [`infrastructure/docker/render-start.sh`](../infrastructure/docker/render-start.sh)로 시작한다.

1. 받은 호스트·비밀번호로 `DATABASE_URL`(비밀번호 URL 인코딩)과 `S3_ENDPOINT`를 만든다. Render는 서비스 값을 이어 붙이는 기능이 없어서 스크립트가 한다.
2. `prisma migrate deploy` — DB가 아직 뜨는 중이면 5초 간격으로 12번까지 다시 시도한다. API와 워커가 동시에 실행해도 Prisma가 DB 잠금으로 한 번만 적용한다.
3. `node dist/main.js`(API) 또는 `node dist/worker.js`(워커).

파일 저장소 버킷은 API가 처음 업로드할 때 없으면 만든다.

## 2. 처음 배포하기

1. 변경을 `main`에 푸시한다 (`render.yaml`이 저장소에 있어야 한다).
2. Render 대시보드 → **New → Blueprint** → GitHub 저장소 `life` 연결 → `render.yaml` 확인.
3. `WEB_ORIGIN` 값을 물으면 웹 주소를 넣는다. 기본 이름이면 `https://lifeos-web.onrender.com`
   (이미 쓰는 이름이면 Render가 뒤에 글자를 붙인다 — 만든 뒤 `lifeos-web`의 실제 주소로 고치고 API를 다시 배포).
4. **Apply** → 서비스 5개가 만들어지고 빌드된다 (처음 빌드는 10분 정도).
5. `https://<웹 주소>/login`이 열리면 회원가입부터 시작한다. 이 DB는 비어 있다 (로컬 데이터는 옮기지 않는다, §5).

이후 `main`에 푸시하면 자동으로 다시 배포된다. 문서·Android 앱·`.md`만 바뀐 푸시는 다시 빌드하지 않는다 (`buildFilter`).

## 3. 비용 (2026-12 기준, 직접 확인 필요)

디스크·사설 서비스·백그라운드 워커는 **무료 플랜이 없다.** `render.yaml`은 모두 가장 작은 유료 플랜(`0.5c-512mb`)과 디스크 10GB 2개로 되어 있다.
요금은 Render 가격 페이지에서 확인한다. 줄이는 방법:

- `lifeos-web`만 `plan: free`로 바꿀 수 있다 (15분 동안 접속이 없으면 잠들고, 첫 접속이 30초 정도 걸린다).
- 워커를 없애려면 `lifeos-worker`를 지우고 `lifeos-api`의 `BACKGROUND_WORKER`를 `inline`으로 바꾼다 (API가 백그라운드 작업도 한다).
- DB를 Render 관리형 PostgreSQL(`databases:`)로 바꾸면 백업·업그레이드를 Render가 맡는다. 요청에 따라 지금은 compose와 같은 Docker 이미지로 두었다.

## 4. 운영할 때 알아 둘 것

- **백업은 직접 해야 한다.** Docker 이미지로 띄운 DB는 Render가 백업하지 않는다 (디스크 스냅샷은 Render가 매일 만들지만 DB 단위 복원이 아니다).
  `lifeos-postgres` Shell에서 `pg_dump -U lifeos lifeos > /var/lib/postgresql/backup.sql` 후 내려받거나, 관리형 DB로 옮기는 것을 권한다.
- 디스크가 붙은 서비스는 1대로만 돌고, 배포할 때 잠깐(수십 초) 끊긴다. 디스크 크기는 늘릴 수만 있다.
- `POSTGRES_PASSWORD`는 DB가 **처음 초기화될 때만** 적용된다. Render에서 값을 바꾸면 API가 DB에 접속하지 못한다 — 바꾸지 않는다.
- 결제 알림 앱(Android)에서 서버 주소는 `https://<웹 주소>`를 쓴다 (`/api/v1/capture/*`도 웹을 거쳐 API로 간다).
- Render는 `render.yaml`에 없는 서비스를 지우지 않는다. 서비스를 없애려면 대시보드에서 직접 지운다.

## 5. 아직 하지 않은 것 (예정)

- 로컬 DB 데이터를 Render로 옮기기 (`pg_dump` → `psql` 절차는 필요할 때 작성).
- 자동 DB 백업 작업 (cron 서비스로 `pg_dump` → 파일 저장소).
- 사용자 도메인 연결 (Render 대시보드에서 추가 후 `WEB_ORIGIN` 변경).
- 실제 Render에서 배포해 본 확인 — 이 설정은 로컬 Docker로 시작 스크립트·마이그레이션·워커·웹 프록시 주소까지만 확인했다.
