import { expect, test, type Page } from '@playwright/test';
import { signup, workspaceBase } from './helpers';

async function enable(page: Page, base: string, names: string[]) {
  await page.goto(`${base}/modules`);
  for (const name of names) {
    // 의존 모듈이 이미 함께 켜졌을 수 있으므로 켜기/끄기 둘 중 하나가 보일 때까지 기다린다
    const sw = page.getByRole('switch', { name: new RegExp(`^${name} 모듈 (켜기|끄기)$`) });
    if ((await sw.getAttribute('aria-label'))?.endsWith('켜기')) await sw.click();
    await expect(page.getByRole('switch', { name: `${name} 모듈 끄기` })).toBeChecked();
  }
}

test('phase 2: shopping purchase stocks the fridge and records an expense, revert undoes both', async ({ page }) => {
  await signup(page, '생활');
  const base = workspaceBase(page);
  await enable(page, base, ['재정', '물건', '냉장고', '장보기']);

  // 냉장고에 우유 등록 → 장보기에서 이름이 같으면 자동 연결
  await page.goto(`${base}/m/food`);
  await page.getByRole('button', { name: '식재료 넣기' }).first().click();
  const add = page.getByRole('dialog', { name: '식재료 넣기' });
  await add.getByLabel('이름').fill('우유');
  await add.getByRole('button', { name: '넣기' }).click();
  await expect(page.getByText('우유을(를) 넣었습니다')).toBeVisible();

  await page.goto(`${base}/m/shopping`);
  await page.getByLabel('살 것').fill('우유');
  await page.getByRole('button', { name: '추가' }).click();
  await expect(page.getByText('냉장고 연동')).toBeVisible();

  await page.getByRole('button', { name: '우유 구매 완료' }).click();
  const buy = page.getByRole('dialog', { name: '우유 구매 완료' });
  await buy.getByLabel('결제 금액').fill('3200');
  await expect(buy.getByLabel('결제 금액')).toHaveValue('3,200');
  await buy.getByRole('button', { name: '구매 완료' }).click();
  await expect(page.getByRole('heading', { name: '최근 구매' })).toBeVisible();

  await page.goto(`${base}/m/finance`);
  await expect(page.getByText('장보기: 우유')).toBeVisible();
  await page.goto(`${base}/m/food`);
  await expect(page.getByText('우유')).toHaveCount(2);

  // 구매 취소 → 배치 회수 + 지출 무효화
  await page.goto(`${base}/m/shopping`);
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: '취소' }).click();
  await expect(page.getByText('구매를 취소했습니다')).toBeVisible();
  await page.goto(`${base}/m/food`);
  await expect(page.getByText('우유', { exact: true })).toHaveCount(1);
  await page.goto(`${base}/m/finance`);
  await expect(page.getByRole('heading', { name: '재정' })).toBeVisible();
  await expect(page.getByText('지난달 기록 없음')).toBeVisible();
});

test('phase 2: space tree and inventory stock movement with low-stock badge', async ({ page }) => {
  await signup(page, '물건');
  const base = workspaceBase(page);
  await enable(page, base, ['우리 집', '물건']);

  await page.goto(`${base}/m/space`);
  await page.getByRole('button', { name: '첫 장소 만들기' }).click();
  await page.getByRole('dialog', { name: '장소 추가' }).getByLabel('이름').fill('우리 집');
  await page.getByRole('button', { name: '저장' }).click();
  await page.getByRole('button', { name: '하위 장소' }).click();
  await page.getByRole('dialog', { name: '장소 추가' }).getByLabel('이름').fill('욕실');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('우리 집 › 욕실')).toBeVisible();

  await page.goto(`${base}/m/inventory`);
  await page.getByRole('button', { name: '물건 등록' }).first().click();
  const form = page.getByRole('dialog', { name: '물건 등록' });
  await form.getByLabel('이름').fill('휴지');
  await form.getByLabel('처음 수량').fill('3');
  await form.getByLabel('최소 재고').fill('4');
  await form.getByLabel('위치').selectOption({ label: '우리 집 › 욕실' });
  await form.getByRole('button', { name: '저장' }).click();

  const sheet = page.getByRole('dialog', { name: '휴지' });
  await expect(sheet.getByText('부족')).toBeVisible();
  await sheet.getByLabel('수량 변경').fill('2');
  await sheet.getByRole('button', { name: '입고' }).click();
  await expect(page.getByText('입고 → 현재 5개')).toBeVisible();
  await expect(sheet.getByText('부족')).toHaveCount(0);
});

test('phase 2.5: phone notification becomes a pending transaction, confirmed with merchant and category', async ({ page }) => {
  await signup(page, '알림');
  const base = workspaceBase(page);
  await enable(page, base, ['재정']);

  // 웹에서 연결 코드 발급
  await page.goto(`${base}/m/finance`);
  await expect(page.getByText('연결된 휴대폰이 없습니다')).toBeVisible();
  await page.getByRole('button', { name: '기기 연결' }).click();
  const connect = page.getByRole('dialog', { name: '휴대폰 연결' });
  const codeCell = connect.locator('dd[aria-live]');
  await expect(codeCell).toHaveText(/^[2-9A-HJKMNP-Z]{8}$/);
  const code = (await codeCell.textContent())!.trim();
  await connect.getByRole('button', { name: '닫기' }).first().click();

  // 휴대폰(수집 앱) 역할: 쿠키 없이 기기 토큰으로 등록·전송
  const enroll = await page.request.post('/api/v1/capture/enroll', { data: { code, deviceName: '테스트 폰' } });
  expect(enroll.status()).toBe(201);
  const { token } = (await enroll.json()) as { token: string };
  const sent = await page.request.post('/api/v1/capture/notifications', {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      items: [
        {
          dedupKey: `com.example.card:${Date.now()}:abcdef0123456789`,
          packageName: 'com.example.card',
          appName: '예시카드',
          title: '승인',
          text: '예시카드(1234-5678-9012-3456) 승인 8,800원 일시불',
          postedAt: new Date().toISOString(),
        },
      ],
    },
  });
  expect(await sent.json()).toMatchObject({ created: 1 });

  // 확인 전 안내 → 확인하기 → 결제한 곳·카테고리 입력 후 확인
  await page.reload();
  await expect(page.getByText('테스트 폰')).toBeVisible();
  await expect(page.getByText(/확인 전 거래 1건/)).toBeVisible();
  await page.getByRole('button', { name: '확인하기' }).click();
  await expect(page.getByRole('heading', { name: '확인 전 거래' })).toBeVisible();
  await page.getByText('예시카드 알림').click();
  const review = page.getByRole('dialog', { name: '결제 알림 확인' });
  await expect(review.getByText(/\*\*\*\*-\*\*\*\*-\*\*\*\*-3456/)).toBeVisible();
  await review.getByLabel('결제한 곳').fill('편의점');
  await review.getByLabel('카테고리').selectOption({ label: '식비' });
  await review.getByRole('button', { name: '확인', exact: true }).click();
  await expect(page.getByText('확인했습니다', { exact: true })).toBeVisible();
  await expect(page.getByText('확인 전 거래를 모두 확인했습니다.')).toBeVisible();
  await page.getByRole('button', { name: '전체 거래 보기' }).click();
  await expect(page.getByText('편의점')).toBeVisible();

  // Phase 4.5: 알려진 브랜드 결제 알림은 결제한 곳·카테고리가 자동으로 채워지고 바로 확인 완료된다
  const branded = await page.request.post('/api/v1/capture/notifications', {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      items: [
        {
          dedupKey: `com.example.card:${Date.now()}:fedcba9876543210`,
          packageName: 'com.example.card',
          appName: '예시카드',
          title: '승인',
          text: '[삼성카드] 12/11 08:15 이디야커피 역삼점 4,100원 일시불 승인',
          postedAt: new Date(Date.now() + 600_000).toISOString(),
        },
      ],
    },
  });
  expect(await branded.json()).toMatchObject({ created: 1 });
  await page.reload();
  const row = page.getByRole('button', { name: /이디야커피 역삼점/ });
  await expect(row.getByText('자동 분류')).toBeVisible();
  await expect(row.getByText(/식비/)).toBeVisible();
  await expect(row.getByText('확인 전')).toHaveCount(0);
});

test('phase 3: recurring task, calendar agenda, maintenance and subscription auto-link, unified search', async ({ page }) => {
  await signup(page, '연결');
  const base = workspaceBase(page);
  await enable(page, base, ['재정', '할 일', '일정', '유지보수', '구독']);

  // 반복 할 일: 완료하면 다음 주 할 일이 생긴다
  await page.goto(`${base}/m/tasks`);
  await page.getByRole('button', { name: '자세히 추가' }).click();
  const taskDialog = page.getByRole('dialog', { name: '할 일 추가' });
  await taskDialog.getByLabel('할 일').fill('분리수거');
  await taskDialog.getByLabel('반복').selectOption({ label: '매주' });
  await taskDialog.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('추가했습니다')).toBeVisible();
  await page.getByRole('button', { name: '분리수거 완료' }).click();
  await expect(page.getByText(/완료 · 다음 할 일/)).toBeVisible();
  await expect(page.getByText('7일 남음')).toBeVisible();

  // 구독 등록 → 같은 곳 지출 기록 → 워커가 결제로 자동 연결
  await page.goto(`${base}/m/subscription`);
  await page.getByRole('button', { name: '구독 추가' }).first().click();
  const subDialog = page.getByRole('dialog', { name: '구독 추가' });
  await subDialog.getByLabel('이름').fill('넷플릭스');
  await subDialog.getByLabel('금액').fill('17000');
  await subDialog.getByLabel('결제일').fill('5');
  await subDialog.getByLabel('결제한 곳').fill('NETFLIX');
  await subDialog.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('구독을 추가했습니다')).toBeVisible();

  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const csrf = ((await (await page.request.get('/api/v1/auth/csrf')).json()) as { csrfToken: string }).csrfToken;
  const ws = base.split('/').pop();
  const tx = await page.request.post(`/api/v1/workspaces/${ws}/finance/transactions`, {
    headers: { 'X-CSRF-Token': csrf },
    data: { kind: 'EXPENSE', amount: 17000, occurredOn: today, merchant: 'Netflix' },
  });
  expect(tx.status()).toBe(201);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/최근 결제/)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.getByText('넷플릭스').click();
  const detail = page.getByRole('dialog', { name: '넷플릭스' });
  await expect(detail.getByText('연결된 결제')).toBeVisible();
  await expect(detail.getByText('자동', { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: '취소' }).click();

  // 유지보수 완료 → 다음 예정일
  await page.goto(`${base}/m/maintenance`);
  await page.getByRole('button', { name: '항목 추가' }).first().click();
  const ruleDialog = page.getByRole('dialog', { name: '유지보수 항목 추가' });
  await ruleDialog.getByLabel('이름').fill('정수기 필터 교체');
  await ruleDialog.getByLabel('첫 예정일').fill(today);
  await ruleDialog.getByRole('button', { name: '저장' }).click();
  await page.getByRole('button', { name: '정수기 필터 교체 완료' }).click();
  await page.getByRole('dialog', { name: '정수기 필터 교체 완료' }).getByRole('button', { name: '완료' }).click();
  await expect(page.getByText(/완료 · 다음 예정일/)).toBeVisible();

  // 일정: 오늘 칸에 구독·할 일이 아닌 직접 일정 추가 후 보임
  await page.goto(`${base}/m/calendar`);
  await page.getByRole('button', { name: '일정 추가' }).click();
  const evDialog = page.getByRole('dialog', { name: '일정 추가' });
  await evDialog.getByLabel('제목').fill('요가');
  await evDialog.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('일정을 추가했습니다')).toBeVisible();
  await expect(page.getByRole('region', { name: /\d+월 \d+일/ }).getByText('요가')).toBeVisible();

  // 통합 검색 (Ctrl+K)
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/검색하세요/).fill('정수기');
  await expect(page.getByRole('option', { name: /정수기 필터 교체/ })).toBeVisible();
  await page.getByRole('option', { name: /정수기 필터 교체/ }).click();
  await expect(page.getByRole('dialog', { name: '정수기 필터 교체' })).toBeVisible();
});

test('phase 4: template rule adds a low-stock item to shopping, manual rule notifies via the bell', async ({ page }) => {
  await signup(page, '자동');
  const base = workspaceBase(page);
  await enable(page, base, ['물건', '장보기', '자동화']);

  // 템플릿으로 규칙 만들기 + 미리 실행 (이벤트가 아직 없어 예시 값으로 시험, 아무것도 바뀌지 않음)
  await page.goto(`${base}/m/automation`);
  await page.getByRole('button', { name: '규칙 추가' }).first().click();
  await page.getByRole('button', { name: /재고 부족 → 장보기 추가/ }).click();
  const editor = page.getByRole('dialog', { name: '새 자동화 규칙' });
  await editor.getByRole('button', { name: '미리 실행' }).click();
  await expect(editor.getByText('조건 충족 · 실행됨')).toBeVisible();
  await expect(editor.getByText(/예시 값으로 시험/)).toBeVisible();
  await editor.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('규칙을 만들었습니다')).toBeVisible();

  // 물건 재고가 최소 수량 이하로 떨어지면 워커가 장보기에 추가
  const csrf = ((await (await page.request.get('/api/v1/auth/csrf')).json()) as { csrfToken: string }).csrfToken;
  const ws = base.split('/').pop();
  const item = await page.request.post(`/api/v1/workspaces/${ws}/items`, {
    headers: { 'X-CSRF-Token': csrf },
    data: { name: '키친타월', kind: 'CONSUMABLE', quantity: 2, unit: '롤', minQuantity: 1 },
  });
  expect(item.status()).toBe(201);
  const itemId = ((await item.json()) as { id: string }).id;
  const used = await page.request.post(`/api/v1/workspaces/${ws}/items/${itemId}/movements`, { headers: { 'X-CSRF-Token': csrf }, data: { reason: 'CONSUME', delta: -1 } });
  expect(used.status()).toBe(201);
  await expect(async () => {
    await page.goto(`${base}/m/shopping`);
    await expect(page.getByText('키친타월')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });

  // 빈 규칙: 직접 실행 → 알림 보내기 → 벨에 표시
  await page.goto(`${base}/m/automation`);
  await page.getByRole('button', { name: '규칙 추가' }).first().click();
  await page.getByRole('button', { name: '빈 규칙에서 시작' }).click();
  const blank = page.getByRole('dialog', { name: '새 자동화 규칙' });
  await blank.getByLabel('이름').fill('점검 알림');
  await blank.getByLabel('트리거 종류').selectOption({ label: '직접 실행할 때' });
  await blank.getByLabel('알림 제목').fill('{{today}} 점검 시간');
  await blank.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('규칙을 만들었습니다')).toBeVisible();
  await page.getByText('점검 알림', { exact: true }).click();
  await page.getByRole('dialog', { name: '점검 알림' }).getByRole('button', { name: '지금 실행' }).click();
  const run = page.getByRole('dialog', { name: '점검 알림' });
  await expect(run.getByText('1명에게 알림')).toBeVisible({ timeout: 15_000 });
  await run.getByRole('button', { name: '닫기' }).first().click();
  await page.getByRole('button', { name: '알림 1개 읽지 않음' }).click();
  await expect(page.getByRole('menuitem', { name: /점검 시간/ })).toBeVisible();
});
