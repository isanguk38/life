# Advanced Modules (Phase 6)

건강·자동차·문서, 장소 2D 배치도, 나만의 모듈과 템플릿 공유.
모든 API는 `/api/v1/workspaces/:ws/...` 아래에 있고 Workspace 멤버십·역할·모듈 활성화·공개 범위를 매 요청 DB에서 확인한다
(템플릿 목록·공개 중단만 `/api/v1/templates`).

## 1. 건강 (`health`)

개인 건강 기록. **기본은 나만 보기**이고 `shared=true`로 고른 기록만 같은 공간 멤버가 본다. 이 규칙은 OWNER에게도 똑같다.

| 지표 | 저장 단위 (정수) | 하루 값 | 범위 |
| --- | --- | --- | --- |
| WEIGHT 체중 | g | 그날 마지막 기록 | 1–400kg |
| BODY_FAT 체지방률 | 0.1% | 그날 마지막 기록 | 1–80% |
| SLEEP 수면 | 분 | 합계 | ≤ 24시간 |
| WATER 물 | ml | 합계 | ≤ 10L |
| STEPS 걸음 | 걸음 | 합계 | ≤ 200,000 |
| WORKOUT 운동 | 분 (+운동 종류) | 합계 | ≤ 24시간 |

- `GET health/records?metric&from&to&userId&limit`, `GET health/summary?days&userId` (지표별 최근값·평균·변화·하루 값 시리즈),
  `GET health/sharers` (공유한 기록이 있는 멤버), `POST health/records` (MEMBER), `PATCH|DELETE health/records/:id` (본인 기록만).
- `userId`가 남이면 `shared=true`만 읽는다. 남의 기록 수정·삭제는 **404** (존재 여부를 알리지 않음).
- 민감 개인정보라서 **감사 로그·활동 피드·통합 검색·Life Graph·실시간 신호에 남기지 않는다**.
- 하루 값 묶기·요약·표시는 순수 함수(`healthDailySeries`, `summarizeHealthMetric`, `formatHealthValue`)로 단위 테스트.

## 2. 자동차 (`vehicle`, 유지보수에 의존)

- 자동차: 이름(공간 안에서 유일)·번호판·연료·주행거리·정기 검사/보험 만료일·보관.
- 기록(`vehicle_logs`): 주유·충전 / 정비 / 기타 비용. 주유는 연료량(ml, 전기는 Wh)과 가득 채움 여부가 필요하다.
- **주행거리**: 기록에 더 큰 값이 있을 때만 `updateMany where odometer < new`로 올린다. 동시에 기록해도 최댓값이 남는다 (e2e).
- **비용 → 재정**: 재정 모듈이 켜져 있으면 같은 트랜잭션에서 `FinanceService.createFromSource(sourceType 'vehicle')`로 지출을 만든다.
  꺼져 있으면 비용은 기록에만 남는다. 기록을 지우면 `voidFromSource`로 지출을 취소 처리한다 (원본 보존).
- **연비**: 주행거리 순으로 가득 주유 사이 거리 ÷ 그 구간에 넣은 연료 (부분 주유는 다음 가득 주유 구간에 합산, `fuelEconomyByLog`).
  평균 연비는 최근 5구간 평균. 통계: 최근 12개월 종류별 유지비, 기록된 주행 거리, km당 비용.
- **소모품 교체 주기**: `POST vehicles/:id/maintenance` → `MaintenanceService.createInTx`로 유지보수 항목을 만들고
  `LinksService.link(vehicle → maintenance_rule, related)`로 잇는다 (한 트랜잭션).
- 매일 아침 `vehicle.due-scan`: 검사·보험 만료 30일 전 ~ 7일 지난 차마다 `vehicle.due` 이벤트 (자동화 트리거, 템플릿 "자동차 검사·보험 7일 전 알림").
- 캘린더 일정·Life Graph 대상(`vehicle`)으로 나온다.

## 3. 문서 (`documents`)

- 문서: 제목·분류(보증서·영수증·계약서·보험·신분증·증명서·설명서·기타)·만료일·메모·보관. 파일은 버전으로 쌓인다.
- **암호화**: 파일 바이트를 AES-256-GCM으로 암호화해 저장소(S3 호환)에 둔다.
  형식 `[버전 1바이트][IV 12][태그 16][암호문]`, 키는 환경변수 `FILE_ENCRYPTION_KEY` (32바이트 base64). 키가 없으면 문서 업로드·다운로드는
  503 `FILE_ENCRYPTION_UNAVAILABLE`. 저장소 관리자나 버킷 유출로는 내용을 읽을 수 없다 (e2e에서 저장된 바이트가 원문과 다름을 확인).
- 형식: PDF·JPEG·PNG·WEBP, 10MB 이하. **내용(매직 바이트)으로 판별**하고 다르면 415.
- **버전 번호**: `currentVersion { increment: 1 }` 원자적 갱신 + `(document_id, version)` Unique. 동시에 올려도 1, 2, 3 (e2e).
- **다운로드**: `GET documents/:id/download?version` (VIEWER 이상). 스트리밍 전에 감사 로그 `document.downloaded`를 남기고
  `Content-Disposition: attachment`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`로 보낸다.
  **공개·서명 URL은 만들지 않는다** (API가 직접 복호화해 보낸다. SECURITY.md 참고). 상세 화면에 최근 다운로드 20건.
- 일반 파일 경로(`/files/:id/content`, `DELETE /files/:id`)로는 문서 파일을 열거나 지울 수 없다 (404).
- 삭제: 버전·파일 행을 한 트랜잭션에서 지우고, 커밋 뒤 저장소 객체를 지운 다음 `document.deleted` (연결 정리).
- 매일 아침 `documents.expiring-scan`: 만료 30일 전 ~ 7일 지난 문서마다 `document.expiring` (템플릿 "문서 만료 30일 전 알림").
- 업로드 파일 이름: multer가 latin1로 읽는 UTF-8 이름을 되돌린다 (`decodeUploadName`, 물건 사진도 적용).

## 4. 장소 2D 배치도 (`space`)

- `space_layouts` (장소당 한 행, space 모듈 소유): 방 크기(cm, 100–5000)와 도형 JSON 배열(최대 300개).
- 도형: 가구·구역·물건·글자. 좌표·크기 cm 정수, 회전, 이름, 색(회색·초록·파랑·노랑·빨강·보라), 하위 장소 연결.
- `GET spaces/:id/layout`, `PUT spaces/:id/layout { width, height, shapes, version }` (MEMBER).
  **낙관적 잠금**: 처음은 `version 0`(행 생성, 동시에 만들면 하나만), 이후 `updateMany where version` → 0행이면 409 `VERSION_CONFLICT`.
  화면은 "최신 불러오기"를 안내한다.
- 물건 도형은 물건 모듈이 켜져 있고 그 멤버가 볼 수 있을 때만 저장할 수 있고(아니면 409 `MODULE_DISABLED`), 물건이 이 공간에 있어야 한다(404).
  응답의 물건 이름도 볼 수 있을 때만 채운다. 물건 조회는 `InventoryService.summaries` (테이블 직접 접근 없음).
- 웹: Konva(`react-konva`)를 브라우저 전용으로 불러온다. 끌기·모서리로 크기·회전(45° 스냅), 5cm 격자 맞춤, 방향키 이동·Delete,
  화면 폭에 맞춘 축척(모바일 포함).

## 5. 나만의 모듈 (`custom`)

- 사용자가 칸을 정의한 기록 목록. 칸 종류: 글·긴 글·숫자·날짜·체크·선택. 최대 20칸.
- 칸 키(`f_xxxxxx`)는 **서버가 만든다**. 만든 칸의 **종류는 바꿀 수 없다** (`mergeCustomFields`, 400 `CUSTOM_FIELD_CHANGE_INVALID`).
  칸을 빼면 정의에서만 사라지고 저장된 값은 남는다.
- 기록은 칸 정의로 검증·정리한다 (`validateCustomRecord`: 필수, 종류, 선택지, 날짜 형식, 모르는 칸 버림 → 400 `CUSTOM_RECORD_INVALID`).
- 정의 수정은 `version` 낙관적 잠금(409). 모듈 삭제는 ADMIN, 기록 추가·수정·삭제는 MEMBER. 보관한 모듈엔 기록 불가.
- 기록 검색은 지금 칸 값에서만 찾는다 (메모리 필터, 모듈당 기록 수가 적다는 가정. 대량이면 예정).

## 6. 템플릿 공유

- `module_templates`: 나만의 모듈의 **구조만** 담은 스냅샷(이름·설명·아이콘·칸 이름/종류/필수/선택지). 기록과 칸 키는 담지 않는다.
- 공개 `POST custom/templates { moduleId, description }` (ADMIN). 같은 모듈을 다시 공개하면 그 템플릿을 갱신한다.
  공개된 템플릿은 **이 서버의 모든 로그인 사용자**가 `GET /templates?q&mine`으로 본다.
- 설치 `POST custom/templates/:id/install { name? }` (ADMIN): 새 키로 모듈을 만들고 `install_count`를 원자적으로 +1.
  같은 이름이 있으면 409 `DUPLICATE_NAME` (화면은 새 이름을 묻는다).
- 공개 중단 `DELETE /templates/:id`: **작성자만** (공간 OWNER도 남의 템플릿은 404). 설치된 모듈은 그대로 남는다.

## 7. 다른 모듈과의 연결

| 연결 | 방식 |
| --- | --- |
| 자동차 비용 → 재정 지출 | 동기 호출 `FinanceService.createFromSource` / `voidFromSource` |
| 자동차 → 유지보수 교체 주기 | `MaintenanceService.createInTx` + Life Graph 링크 |
| 자동차·문서 날짜 → 캘린더 | `VehicleService.agenda`, `DocumentsService.agenda` |
| 자동차·문서 → Life Graph·통합 검색 | resolver (`vehicle`, `document`) |
| 만료 → 자동화 | 일일 스캔 → `vehicle.due` / `document.expiring` 이벤트 |
| 삭제 → 연결 정리 | `vehicle.deleted` / `document.deleted` → 링크 정리 Consumer |
| 배치도 물건 이름 | `InventoryService.summaries` |

## 8. 캘린더 공개 범위 수정

Phase 5에서 캘린더 일정 모음(agenda)이 모듈 공개 범위를 보지 않아, 볼 수 없는 모듈(예: 관리자 전용 유지보수)의 제목이 캘린더에 보였다.
`CalendarService.agenda`가 역할을 받아 `ModuleRegistry.visibleSet`으로 걸러 낸다 (e2e).

## 9. 예정

- 건강: 운동 루틴, 영양제 일정, 건강 앱 가져오기.
- 자동차: 주행거리 기준 교체 주기, 운전자별 기록 구분.
- 문서: 문서별 열람 권한, 사진 속 글자 읽기(OCR).
- 나만의 모듈: 모듈별 공개 범위, 다른 모듈과 연결, 자동화 트리거, 대량 기록 검색 인덱스.
