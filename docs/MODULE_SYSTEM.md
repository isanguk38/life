# Module System

## 1. 개념

모듈은 Life OS의 기능 단위다. 각 모듈은 **매니페스트**로 자신을 등록하고,
공통 레이아웃·내비게이션·대시보드는 매니페스트만 읽어서 화면을 구성한다.
→ 새 모듈을 추가할 때 사이드바·하단 탭·위젯 선택기 코드를 수정하지 않는다.

## 2. 매니페스트

원본: `packages/contracts/src/modules.ts`

```ts
interface ModuleManifest {
  key: ModuleKey;              // 'finance', 'inventory', ...
  name: string;                // 표시 이름 (한국어)
  description: string;
  icon: string;                // Lucide 아이콘 이름
  category: 'core' | 'life' | 'home' | 'people' | 'system';
  status: 'available' | 'planned';
  phase: number;               // 구현 예정/완료 Phase
  isCore: boolean;             // true면 비활성화 불가 (dashboard)
  dependencies: ModuleKey[];   // 활성화 전에 켜져 있어야 하는 모듈
  navOrder: number;
  events: string[];            // 발행 예정 도메인 이벤트 (EVENT_SPEC 참조)
  automationActions: string[]; // 이 모듈이 실행하는 자동화 액션 (AUTOMATION_ENGINE §2)
}
```

위젯 매니페스트(`packages/contracts/src/widgets.ts`)는 `moduleKey`로 모듈에 속하며,
모듈이 비활성화되면 대시보드에서 해당 위젯이 숨겨진다(데이터·배치는 보존).

## 3. 등록 모듈과 의존성

| key | 이름 | 의존 | 상태 |
| --- | --- | --- | --- |
| dashboard | 홈 | – | available (core) |
| finance | 재정 | – | available (P2) |
| subscription | 구독 | finance | available (P3) |
| space | 우리 집 | – | available (P2) |
| inventory | 물건 | – | available (P2) |
| food | 냉장고 | inventory | available (P2) |
| shopping | 장보기 | inventory | available (P2) |
| calendar | 일정 | – | available (P3) |
| tasks | 할 일 | – | available (P3) |
| maintenance | 유지보수 | calendar | available (P3) |
| automation | 자동화 | – | available (P4) |
| family | 가족 | tasks | available (P5) |
| qr | Life QR | inventory | available (P5) |
| health | 건강 | – | available (P6) |
| vehicle | 자동차 | maintenance | available (P6) |
| documents | 문서 | – | available (P6) |
| custom | 나만의 모듈 | – | available (P6) |

Phase 6 이후 `planned` 상태 모듈은 없다. 각 모듈의 남은 기능은 `plannedFeatures`로 표시한다 (Phase 6 설계: [ADVANCED_MODULES.md](ADVANCED_MODULES.md)).

**나만의 모듈(`custom`)** 은 레지스트리의 한 모듈이고, 그 안에서 사용자가 여러 "모듈"(칸 정의 + 기록)을 만든다.
사용자가 만든 모듈은 레지스트리 키·메뉴·위젯·이벤트를 갖지 않는다 (공개 범위·자동화 연결은 예정).

`planned` 모듈도 활성화할 수 있다. 활성화하면 메뉴에 "예정" 배지로 나타나고,
모듈 페이지는 해당 Phase에 구현될 기능 목록을 안내한다. 실제 데이터 기능은 없다.

`available` 모듈은 켜져 있을 때 `apps/web/src/modules/module-pages.tsx`에 등록된 실제 화면을 보여 주고,
아직 남은 기능(`plannedFeatures`)은 화면 아래 "앞으로 추가될 기능"으로 표시한다.
꺼진 모듈의 API는 서버에서 403 `MODULE_DISABLED`로 거부한다 (`@RequireModule`, WorkspaceGuard). 끄더라도 데이터는 삭제하지 않는다.

**공개 범위 (Phase 5)**: 켜진 모듈도 `min_role`보다 낮은 역할의 멤버에게는 403 `MODULE_RESTRICTED`이고 메뉴·검색·활동·실시간 신호에서 빠진다. OWNER는 항상 본다. 자세한 적용 범위는 [SHARED_LIFE.md](SHARED_LIFE.md) §2.

## 4. 활성화 규칙

순수 함수 `resolveModuleChange()`(`packages/contracts/src/module-rules.ts`)가 결정하고, 서비스가 트랜잭션으로 적용한다.

| 요청 | 조건 | 결과 |
| --- | --- | --- |
| 활성화 | 의존 모듈이 모두 활성 | 해당 모듈만 활성 |
| 활성화 | 미활성 의존 존재, `includeDependencies=false` | 409 `MODULE_DEPENDENCY_MISSING` (`details.missing`) |
| 활성화 | `includeDependencies=true` | 의존 모듈(전이적)까지 함께 활성 |
| 비활성화 | `isCore` | 400 `MODULE_CORE` |
| 비활성화 | 활성 상태의 하위 의존 모듈 존재, `cascade=false` | 409 `MODULE_HAS_DEPENDENTS` (`details.dependents`) |
| 비활성화 | `cascade=true` | 하위 의존 모듈(전이적)까지 함께 비활성 |
| 이미 같은 상태 | – | 변경 없음 (멱등), 200 |

- 레지스트리에 순환 의존이 있으면 서버 시작 시 실패한다 (단위 테스트로도 검증).
- 서버 시작 시 레지스트리를 `modules` 테이블과 동기화한다(upsert). 코드에서 제거된 모듈 행은 `status=removed`로 남겨 데이터 보존.
- 새 Workspace는 `dashboard`만 활성 상태로 생성된다.

## 5. 새 모듈 추가 절차

1. `packages/contracts/src/modules.ts`에 매니페스트 추가 (status `planned`로 시작).
2. 필요한 위젯을 `widgets.ts`에 추가.
3. `apps/api/src/modules/<key>/` 생성 — 자신 소유 테이블만 접근, 다른 모듈은 서비스/이벤트로.
4. `apps/web/src/modules/<key>/` 생성, 라우트 `/w/[wid]/m/<key>`에 페이지 연결 (`module-pages.tsx` 맵).
5. 기능 완성 + 테스트 통과 후 status를 `available`로 바꾼다.
6. 문서(MODULE_SYSTEM, EVENT_SPEC, DATABASE_DESIGN, AGENTS 소유 표) 갱신.
