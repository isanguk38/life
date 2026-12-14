# Shared Life (Phase 5)

가족·동거인이 한 공간을 함께 쓰는 데 필요한 기능: 소유권 이전, 모듈 공개 범위, 가족 현황, Life QR, 휴대폰 알림(Web Push),
실시간 동기화, PWA 설치·카메라 스캔.

## 1. 소유권 이전

- `POST /workspaces/:id/ownership { userId, password }`. OWNER만, **비밀번호 다시 확인**.
- 개인 공간은 넘길 수 없다 (409 `PERSONAL_WORKSPACE_RESTRICTED`). 대상은 같은 공간의 다른 멤버여야 한다.
- 한 트랜잭션에서 조건부 `updateMany` 두 번:
  1. 강등: `where { role: OWNER, userId: 나 }` → 0행이면 409 `OWNER_INVARIANT` (이미 넘겼거나 동시에 다른 이전이 먼저 끝남)
  2. 승격: 대상 멤버 → OWNER
- 동시에 두 사람에게 넘겨도 OWNER는 정확히 1명이다 (e2e로 검증). 이전한 사람은 ADMIN이 된다.
- 감사 로그 `workspace.ownership_transferred`. 권한은 매 요청 DB에서 읽으므로 다음 요청부터 바로 반영된다.

## 2. 모듈 공개 범위

- `workspace_modules.min_role` (기본 `VIEWER` = 모든 멤버, 기존 동작 그대로). `MEMBER` = 보기 전용 멤버 제외, `ADMIN` = 관리자만.
  **OWNER는 항상 본다.** 코어 모듈(대시보드 등)은 바꿀 수 없다 (400 `MODULE_CORE`).
- `PATCH /workspaces/:ws/modules/:key/visibility { minRole }`, ADMIN 이상. 감사 로그 `module.visibility_changed`.
- 서버에서 막는 곳 (클라이언트 숨김에 의존하지 않음):

| 경로 | 동작 |
| --- | --- |
| 모듈 API (`WorkspaceGuard`) | 꺼짐 → 403 `MODULE_DISABLED`, 볼 수 없음 → 403 `MODULE_RESTRICTED` |
| 통합 검색·Life Graph 연결 | 볼 수 없는 모듈 항목 제외, 연결 상대는 "(볼 수 없음)" |
| 활동 피드 | 그 모듈 action 접두어(`ACTION_SCOPE`) 제외 |
| 자동화 규칙 저장 | 저장하는 사람이 트리거·액션 모듈을 볼 수 없으면 403 (알림으로 새는 것 방지) |
| Life QR 열기·목록 | 대상 모듈을 볼 수 없으면 403 / 목록에서 제외 |
| 가족 현황 | 할 일을 볼 수 없으면 숫자 대신 `tasksEnabled=false` |
| 캘린더 일정 모음 | 볼 수 없는 모듈의 일정 제외 (Phase 6에서 고침, 그 전에는 새고 있었음) |
| 실시간 신호 | 볼 수 없는 범위의 신호는 보내지 않음 |

- 웹: `useWorkspace().modules`는 볼 수 없는 모듈을 꺼진 것으로 보여 준다(메뉴에서 빠짐). 주소로 들어가면 잠금 안내.

## 3. 가족 현황 (`family`, 의존: tasks)

- `GET /workspaces/:ws/family` → 멤버별 남은 할 일·기한 지남·이번 주 마감·최근 7일 완료 + "담당자 없음" 행.
- 할 일 테이블은 tasks 모듈 소유라 `TasksService.loadByAssignee` 공개 메서드로 센다.
- 예정: 공동 생활비 정산.

## 4. Life QR (`qr`, 의존: inventory)

- `qr_codes`: 대상(`item`/`space`), 무작위 코드(`randomBytes(12)` → base64url 16자, 추측 불가), 폐기 시각.
  `qr_access_logs`: 열람 결과(`opened`/`denied`/`revoked`), 사용자, 시각.
- 만들기는 같은 대상에 쓰는 중인 QR이 있으면 그것을 돌려준다(advisory lock으로 동시 생성도 1개). 폐기 후 다시 만들면 새 코드.
- QR 내용은 `{웹 주소}/q/{code}` 뿐이다. 공간·물건 정보는 들어 있지 않다.
- `POST /qr/:code/open` (로그인 필요):
  - 멤버가 아니거나 없는 코드 → 404 `QR_NOT_FOUND` (공간 존재 여부도 알려 주지 않음, `denied` 기록)
  - 폐기 → 410 `QR_REVOKED`, 모듈 꺼짐/볼 수 없음 → 403
  - 성공 → `{ workspaceId, path }` (물건 → `/m/inventory?item=`, 장소 → `/m/inventory?space=`)
- 웹 `/q/[code]`: 로그인이 안 되어 있으면 로그인 후 다시 돌아온다. 인쇄(라벨 창), 카메라 스캔(`BarcodeDetector`, 없으면 `jsQR`).
- 예정: 만료형 공개 공유(멤버 아닌 사람에게 보여 주기).

## 5. 휴대폰 알림 (Web Push)

- 표준 Web Push(VAPID, `web-push` 라이브러리). 외부 유료 서비스 없음. 환경변수 `VAPID_PUBLIC_KEY`·`VAPID_PRIVATE_KEY`·`VAPID_SUBJECT`
  (생성: `npx web-push generate-vapid-keys`). 비어 있으면 휴대폰 알림만 꺼진다 (503 `PUSH_NOT_CONFIGURED`, 앱 안 알림은 그대로).
- `push_subscriptions`: endpoint(unique), 키, 기기 이름, 연속 실패 수, 마지막 성공. 같은 브라우저에서 다른 계정이 켜면 그 계정으로 옮긴다.
- 흐름: `NotificationsService.notify`가 알림을 만든 **같은 트랜잭션**에서 `notification.created { dedupeKey, userIds }` 이벤트 발행
  → Outbox Consumer `push.deliver`가 **아직 안 읽은** 알림을 다시 읽어 보냄 (멱등, tag = 알림 id라 같은 알림은 한 번 표시).
  404/410 응답 또는 5번 연속 실패면 구독 삭제. 보내기 실패는 다시 던지지 않는다 (알림 자체는 이미 저장됨).
- iPhone은 홈 화면에 설치한 앱(iOS 16.4+)에서만 받을 수 있다. 화면에서 안내.
- 예정: 알림 종류별 받기 설정(notification_preferences).

## 6. 실시간 동기화 — WebSocket 대신 SSE

설계는 WebSocket이었지만 **Server-Sent Events**로 만들었다.
- 웹은 Next rewrites로 API를 같은 출처에 프록시한다. rewrites는 WebSocket upgrade를 안정적으로 넘기지 못하고, 쿠키 인증·CSRF를 그대로 쓰려면 같은 출처가 필요하다.
- 필요한 것은 서버 → 클라이언트 "바뀌었다" 신호뿐이다. 쓰기는 기존 REST(권한·트랜잭션 검증)를 그대로 쓴다.

구현:
- DB 트리거(`20261211070000_phase5_live_notify`): `audit_logs` INSERT → `pg_notify('lifeos_live', {w, a})`,
  `notifications` INSERT → `{w, a:'notification', to}`. 트리거라 **커밋된 변경만** 신호가 가고(롤백은 없음), API 서버·워커 어디서 바꿔도 같다.
- `LiveService`: 첫 연결 때 `pg` LISTEN 연결 하나를 열어 공간별로 나눠 보낸다. 볼 수 없는 범위·남의 알림은 거른다.
  25초마다 하트비트, 60초마다 멤버십·공개 범위를 다시 확인해 내보내진 멤버의 연결을 닫는다.
- `GET /workspaces/:ws/live` (`text/event-stream`, `X-Accel-Buffering: no`). 신호는 `{ scope, action }`뿐, **데이터 내용은 보내지 않는다**.
- 웹 `LiveSync`: 300ms 모아서 해당 모듈 쿼리만 다시 불러온다. 끊기면 토큰을 새로 받고 점점 늦춰 다시 연결, 다시 연결되면 전체 새로고침.

## 7. PWA

- `manifest.webmanifest` + `public/sw.js`(푸시 표시, 알림 누르면 해당 화면 열기). "내 정보"에 설치 안내·휴대폰 알림 켜기.
- 예정: 오프라인 캐시, 설치용 PNG 아이콘.
