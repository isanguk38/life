# Security

## 1. 인증·세션

| 항목 | 구현 (Phase 1) |
| --- | --- |
| 비밀번호 해시 | Argon2id (`@node-rs/argon2`, 기본 파라미터: m=19MiB, t=2, p=1) |
| 비밀번호 정책 | 10~128자, 이메일과 동일 금지 |
| access token | JWT HS256 15분, HttpOnly 쿠키, 매 요청 세션 폐기 여부 DB 확인 |
| refresh token | 256bit 난수, DB에 SHA-256 해시만 저장, 매 사용 시 회전, 재사용 탐지 시 family 전체 폐기 |
| 쿠키 | HttpOnly, SameSite=Lax, 운영 환경 Secure, refresh 쿠키는 `/api/v1/auth` 경로로 한정 |
| 로그인 실패 | 계정 존재 여부와 무관하게 동일 응답·유사 처리 시간(더미 해시 검증) |
| 비밀번호 변경 | 현재 세션 외 모든 세션 폐기 |
| Rate limit | 전역 300 req/min/IP, 인증(가입·로그인·refresh) 10 req/min/IP |

## 2. CSRF·XSS·Injection

- CSRF: Double-submit 토큰(`lifeos_csrf` 쿠키 ↔ `X-CSRF-Token` 헤더, timing-safe 비교) + SameSite=Lax.
- XSS: React 기본 이스케이프, `dangerouslySetInnerHTML` 금지, 보안 헤더(helmet; CSP는 Next.js에서 설정), 토큰은 JS에서 접근 불가(HttpOnly).
- SQL Injection: Prisma 파라미터 바인딩만 사용. `$queryRawUnsafe` 금지.
- 입력 검증: 모든 body/query/param을 Zod로 검증, 알 수 없는 필드 제거(strip).

## 3. 권한 (Workspace RBAC)

역할 순위: `OWNER(4) > ADMIN(3) > MEMBER(2) > VIEWER(1)`.

| 동작 | VIEWER | MEMBER | ADMIN | OWNER |
| --- | :-: | :-: | :-: | :-: |
| Workspace·멤버·모듈 조회, 내 대시보드 편집 | ✓ | ✓ | ✓ | ✓ |
| 도메인 데이터 생성·수정 (Phase 2~) | | ✓ | ✓ | ✓ |
| Workspace 설정 변경, 모듈 활성화, 초대 관리 | | | ✓ | ✓ |
| 멤버 역할 변경·제거 | | | 자신보다 낮은 역할만 | ✓ (OWNER 제외) |
| Workspace 삭제 | | | | ✓ |

멤버 관리 세부 규칙 (`packages/contracts/src/permissions.ts`, 단위 테스트):

- OWNER 역할로 변경·OWNER 제거 불가. 소유권은 **소유권 이전**으로만 바뀐다: OWNER 본인, 비밀번호 재확인, 조건부 갱신으로 OWNER 1명 유지 (Phase 5, e2e 동시성 검증).
- ADMIN은 MEMBER/VIEWER만 변경·제거할 수 있고, 부여할 수 있는 역할도 ADMIN 미만이다.
- 본인 역할은 변경 불가. 본인 탈퇴는 OWNER를 제외하고 언제나 가능.
- 초대로 부여할 수 있는 역할은 초대자 역할 미만 (OWNER는 ADMIN까지).
- 개인 공간(PERSONAL)에는 초대 불가.

권한은 **매 요청 DB에서 확인**한다. 역할 변경·제거 직후 다음 요청부터 즉시 반영된다 (e2e 테스트로 검증).
다른 Workspace의 리소스 ID를 알아도 멤버가 아니면 404/403을 반환한다.

**모듈 공개 범위 (Phase 5)**: `workspace_modules.min_role`로 모듈별 최소 역할을 둔다(OWNER는 항상 봄). Guard뿐 아니라 검색·Life Graph·활동·자동화 저장·QR·가족 현황·실시간 신호까지 서버에서 거른다 (SHARED_LIFE §2).

**Life QR**: 코드는 추측 불가한 무작위 96비트. QR에는 주소만 있고, 열 때 로그인·멤버십·공개 범위를 서버가 확인한다. 멤버가 아니면 404로 공간 존재 여부도 숨기고 열람 시도를 기록한다.

**Web Push**: VAPID 비밀키는 환경변수로만. 구독 키(p256dh·auth)는 API 응답에 내보내지 않는다. 알림 본문은 제목·짧은 내용뿐이다.

**실시간(SSE)**: 신호에는 범위·action만 있고 데이터는 없다. 받은 뒤 일반 API로 다시 읽으므로 권한 검사를 그대로 거친다. 내보내진 멤버의 연결은 60초 안에 닫힌다.

## 4. 민감정보

- 로그 redact: `password*`, `token`, `authorization`, `cookie`, `set-cookie`, `refreshToken`, `csrf`.
- 감사 로그 metadata에 비밀번호·토큰 저장 금지. IP는 저장하지 않고 세션에만 user-agent 요약 저장.
- 초대 토큰·refresh 토큰은 해시만 저장, 원문은 발급 응답에서 한 번만 노출.
- **건강 기록 (Phase 6)**: 기록마다 `shared` (기본 false = 나만 보기). 남은 OWNER를 포함해 누구도 공유하지 않은 기록을 볼 수 없고,
  남의 기록 수정·삭제는 404. 감사 로그·활동·검색·Life Graph·실시간 신호에 남기지 않는다.
- 재정·문서는 모듈 공개 범위(`min_role`, Phase 5)로 역할 단위로 가린다. **재정 데이터는 공개 범위 안의 모든 멤버가 조회할 수 있다.** 개인 재정은 개인 공간에 기록하도록 안내한다. 문서별 열람 권한은 예정.
- 업로드 파일(Phase 2): 확장자·Content-Type이 아닌 **매직 바이트**로 JPEG/PNG/WEBP만 허용, 5MB 제한(413 `FILE_TOO_LARGE`),
  저장 키는 서버가 생성(`workspaces/{ws}/{uuid}`, 원본 파일명은 메타데이터만), 다운로드는 API가 멤버십 확인 후 스트리밍
  (`Cache-Control: private`, `X-Content-Type-Options: nosniff`). 버킷은 공개하지 않는다.
- **문서 파일 (Phase 6)**: 애플리케이션 단 AES-256-GCM 암호화(파일마다 무작위 IV, 인증 태그로 변조 검출) 후 저장. 키는 `FILE_ENCRYPTION_KEY`
  (32바이트 base64, 환경변수로만, 없으면 문서 업로드·다운로드 503). PDF·JPEG·PNG·WEBP 매직 바이트, 10MB 제한.
  다운로드는 API가 권한 확인 → **감사 로그 `document.downloaded`를 먼저 기록** → 복호화해 `attachment`·`no-store`·`nosniff`로 스트리밍.
  일반 파일 경로로는 열 수 없다(404).
  - **설계 변경**: 처음 계획한 "SSE + 서명 URL"이 아니다. 서명 URL은 받은 사람이 만료 전까지 권한 확인·감사 없이 열 수 있고, 저장소 SSE는
    버킷 접근 권한만 있으면 평문을 돌려준다. API가 직접 복호화해 보내면 매번 권한·감사를 거치고 저장소에는 암호문만 남는다.
  - 키 교체(재암호화)와 키 분실 시 복구는 예정 (Phase 7 백업과 함께). 키를 잃으면 문서 파일을 열 수 없다.
- **캘린더 공개 범위 (Phase 6 수정)**: 캘린더 일정 모음이 볼 수 없는 모듈의 일정을 보여 주던 문제를 고쳤다 (역할로 `visibleSet` 적용, e2e).
- **템플릿 공유**: 모듈 구조(칸 이름·종류·선택지)만 공개하고 기록·칸 키는 담지 않는다. 공개는 ADMIN, 중단은 작성자만. 공개 템플릿은 이 서버의 로그인 사용자 모두가 본다.
- 사용자 데이터를 동의 없이 외부 AI 서비스로 전송하지 않는다.

## 5. 비밀값 관리

- `.env`는 git에서 제외(`.gitignore`). `.env.example`에는 키 이름과 안전한 기본값만.
- `JWT_ACCESS_SECRET`은 32자 이상이어야 서버가 시작된다 (Zod 검증).

## 6. Phase 7 (1차, 2026-12-14)

- **2단계 인증(TOTP)**: 확인 토큰당 5번·5분, 같은 30초 코드 재사용 방지, 복구 코드 해시 저장, 켜면 다른 기기 로그아웃 ([OPERATIONS.md](OPERATIONS.md) §2).
- **CSP**: 같은 출처만, `object-src 'none'`, `frame-ancestors 'none'`. `script-src 'unsafe-inline'`은 Next.js 때문에 남김 (§1).
- **의존성 취약점**: CI에서 `pnpm audit --prod --audit-level high`. 현재 0건 (Prisma CLI 경유 2건은 overrides로 패치).
- **백업 암호화**: 백업 파일 AES-256-GCM(`BACKUP_ENCRYPTION_KEY`), 복원 전 전체 무결성 확인. 문서 키 교체 절차 (§3·§4).
- **지표 경로**: 토큰을 설정했을 때만 열림, 라벨에 사용자·공간 id 없음. 준비 상태 경로는 숫자만.
- **내보내기**: ADMIN 이상, 다른 사람 건강 기록·이메일 제외, 감사 로그.

## 7. 남은 과제

- 이메일 인증, 비밀번호 재설정 메일 (메일 발송 서비스 필요)
- 2단계 인증 비밀 키 암호화 보관, 관리자 강제 2단계 인증
- 배포 환경 보안 (TLS, 방화벽, 비밀값 관리) — 배포 구성과 함께
