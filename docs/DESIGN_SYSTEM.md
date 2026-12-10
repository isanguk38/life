# Design System

구현 원본: `apps/web/src/app/globals.css` (토큰), `apps/web/src/components/ui/*` (컴포넌트).

## 1. 방향

"차분한 개인 운영체제". 정보 밀도는 높되 시각적 소음은 낮게.

- 색은 **의미가 있을 때만** 쓴다. 기본은 따뜻한 중성색 + 단일 강조색(이끼빛 청록, `--accent`).
- 카드는 정보 묶음이 필요한 곳(대시보드 위젯)에만 쓴다. 목록·설정 화면은 구분선과 여백으로 구성한다.
- 그라데이션, 장식용 그림자, 글로우, 이모지 아이콘 사용 금지. 아이콘은 Lucide 1.5px stroke.
- 애니메이션은 상태 변화를 설명할 때만, 120–200ms, `ease-out`. `prefers-reduced-motion` 존중.

## 2. 토큰

### 색 (OKLCH, Light / Dark)

| 토큰 | 용도 | Light | Dark |
| --- | --- | --- | --- |
| `--bg` | 앱 배경 | 0.985 0.004 85 | 0.165 0.006 255 |
| `--surface` | 패널·위젯 | 1 0 0 | 0.205 0.007 255 |
| `--surface-2` | 사이드바, hover | 0.965 0.005 85 | 0.235 0.008 255 |
| `--border` | 구분선 | 0.91 0.006 85 | 0.30 0.008 255 |
| `--fg` | 본문 | 0.22 0.01 255 | 0.95 0.005 85 |
| `--fg-muted` | 보조 텍스트 | 0.50 0.01 255 | 0.70 0.008 85 |
| `--accent` | 주요 동작, 선택 상태 | 0.52 0.10 170 | 0.72 0.11 170 |
| `--accent-fg` | 강조 위 텍스트 | 0.99 0 0 | 0.18 0.02 170 |
| `--danger` | 삭제·오류 | 0.55 0.19 25 | 0.68 0.17 25 |
| `--warning` | 주의 | 0.70 0.14 75 | 0.78 0.13 75 |

본문 텍스트 대비는 WCAG AA(4.5:1) 이상을 유지한다. `--fg-muted`는 12px 이상 텍스트에만 사용한다.

### 타이포그래피

- 글꼴: `Pretendard Variable, Pretendard, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif` (외부 폰트 로드 없음, 설치된 글꼴 우선)
- 숫자: `font-variant-numeric: tabular-nums` (금액·통계)

| 이름 | 크기/행간 | 굵기 | 용도 |
| --- | --- | --- | --- |
| display | 28/36 | 650 | 페이지 인사·핵심 수치 |
| title | 20/28 | 600 | 페이지 제목 |
| heading | 15/22 | 600 | 섹션·위젯 제목 |
| body | 14/22 | 400 | 본문 |
| small | 13/20 | 400 | 보조 |
| caption | 12/16 | 500 | 라벨, 배지 |

### 간격·모양

- 8px 그리드: 4, 8, 12, 16, 24, 32, 48, 64.
- 반경: `--radius-sm 6px`(입력·배지), `--radius 10px`(버튼·위젯), `--radius-lg 14px`(다이얼로그·시트).
- 그림자: 떠 있는 레이어(메뉴, 다이얼로그, 드래그 중 위젯)에만 `--shadow-pop`.

## 3. 레이아웃

### PC (≥1024px)

```
┌ Sidebar 248px (접기 64px) ┬──────────── Topbar 56px ─────────────────┐
│ Workspace 전환             │ 검색(⌘K) · 빠른 기록 · 알림 · 프로필     │
│ ───────                    ├──────────────────────────────────────────┤
│ 홈                         │                                          │
│ WORKSPACE (활성 모듈)      │   Main (max 1280px, padding 24/32)       │
│ SYSTEM (모듈 관리, 설정)   │                                          │
└────────────────────────────┴──────────────────────────────────────────┘
```

### 모바일 (<768px)

- 상단 56px 헤더(Workspace 이름 + 프로필), 하단 64px 탭바: 홈 · 일정 · 생활 · 내 정보.
- 빠른 기록 FAB는 탭바 위 우측. 상세·선택은 Bottom Sheet.
- 터치 타깃 최소 44×44px.
- 대시보드는 2열 그리드(`sm` 배치), 위젯 편집은 "편집" 모드에서만 드래그 가능(스크롤과 충돌 방지).

### 태블릿 (768–1023px)

- 사이드바 접힘(아이콘) + PC 레이아웃.

## 4. 컴포넌트 (Phase 1)

Button(primary/secondary/ghost/danger, sm/md), Input, Label, Field(라벨+오류), Select(native), Switch, Badge,
Dialog, Sheet(Bottom/Side), DropdownMenu, Tooltip, Skeleton, EmptyState, ErrorState, PermissionDenied,
Toast(sonner), CommandPalette(cmdk), Avatar.

## 5. 화면 상태

모든 데이터 화면은 다음 상태를 구현한다.

| 상태 | 표현 |
| --- | --- |
| Loading | 실제 레이아웃 모양의 Skeleton (스피너 단독 사용 금지) |
| Empty | 무엇이 비었는지 + 다음 행동 1개 |
| Error | 원인 요약 + 다시 시도 |
| Permission Denied | 필요한 역할 안내 |
| Offline | 상단 배너 "오프라인 상태입니다" (navigator.onLine) |
| Validation Error | 필드 아래 오류 문구, 첫 오류 필드로 포커스 |
| Success | 토스트 (2–4초) |
| 예정 기능 | "Phase N 예정" 배지, 실제 데이터처럼 보이는 표시 금지 |

## 6. 접근성

- 모든 인터랙티브 요소 키보드 조작 가능, `:focus-visible` 2px 링(`--accent`).
- 아이콘 단독 버튼은 `aria-label` 필수.
- 다이얼로그는 Radix로 포커스 트랩·ESC 처리.
- 색만으로 상태를 구분하지 않는다 (아이콘·텍스트 병행).
