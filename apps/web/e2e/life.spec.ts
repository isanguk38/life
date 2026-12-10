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
