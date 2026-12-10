import { expect, test } from '@playwright/test';
import { PASSWORD, signup, workspaceBase } from './helpers';

test('signup lands on a dashboard built from real data', async ({ page }) => {
  await signup(page, '플레이');
  await expect(page.locator('[data-widget="core.welcome"]').getByText(/플레이님/)).toBeVisible();
  const summary = page.locator('[data-widget="core.workspace-summary"]');
  await expect(summary.getByText('1명')).toBeVisible();
  await expect(summary.getByText('소유자')).toBeVisible();
  await expect(summary.getByText('1 / 16')).toBeVisible();
  await expect(page.locator('[data-widget="core.activity"]').getByText('공간을 만들었습니다')).toBeVisible();
  await expect(page.getByText('켜진 생활 모듈이 없습니다').first()).toBeVisible();
});

test('module registry: dependency prompt, sidebar menu, planned module page', async ({ page }) => {
  await signup(page, '모듈');
  const base = workspaceBase(page);
  await page.goto(`${base}/modules`);
  await page.getByRole('switch', { name: '냉장고 모듈 켜기' }).click();
  await expect(page.getByText('함께 켜야 하는 모듈이 있습니다')).toBeVisible();
  await page.getByRole('button', { name: '함께 켜기' }).click();
  await expect(page.getByRole('switch', { name: '냉장고 모듈 끄기' })).toBeChecked();
  await expect(page.getByRole('switch', { name: '물건 모듈 끄기' })).toBeChecked();

  const nav = page.getByRole('navigation', { name: '주 메뉴' }).first();
  await nav.getByRole('link', { name: /냉장고/ }).click();
  await expect(page.getByRole('heading', { name: '냉장고' })).toBeVisible();
  // Phase 2부터 냉장고는 실제 화면 (빈 상태)
  await expect(page.getByText('보관 중인 식재료가 없습니다')).toBeVisible();

  // 의존 모듈을 끄면 함께 꺼짐 확인
  await page.goto(`${base}/modules`);
  await page.getByRole('switch', { name: '물건 모듈 끄기' }).click();
  await expect(page.getByText('함께 꺼지는 모듈이 있습니다')).toBeVisible();
  await page.getByRole('button', { name: '함께 끄기' }).click();
  await expect(page.getByRole('switch', { name: '냉장고 모듈 켜기' })).not.toBeChecked();
  await expect(nav.getByRole('link', { name: /냉장고/ })).toHaveCount(0);
});

test('dashboard: remove and re-add a widget, persisted after reload', async ({ page }) => {
  await signup(page, '위젯');
  await expect(page.locator('[data-widget="core.activity"]')).toBeVisible();
  await page.getByRole('button', { name: '편집' }).click();
  await page.getByRole('button', { name: '최근 활동 위젯 삭제' }).click();
  await page.getByRole('button', { name: '완료' }).click();
  await expect(page.getByText('대시보드 배치를 저장했습니다')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-widget="core.welcome"]')).toBeVisible();
  await expect(page.locator('[data-widget="core.activity"]')).toHaveCount(0);

  await page.getByRole('button', { name: '편집' }).click();
  await page.getByRole('button', { name: '위젯 추가' }).click();
  const picker = page.getByRole('dialog', { name: '위젯 추가' });
  await expect(picker.getByText('오늘의 일정', { exact: true })).toBeVisible();
  await expect(picker.getByRole('button', { name: /오늘의 일정/ })).toBeDisabled(); // 예정 위젯은 추가 불가
  await picker.getByRole('button', { name: /최근 활동/ }).click();
  await page.getByRole('button', { name: '완료' }).click();
  await page.reload();
  await expect(page.locator('[data-widget="core.activity"]')).toBeVisible();
});

test('family workspace: create, invite link, second user joins with MEMBER role', async ({ page, browser }) => {
  await signup(page, '가족장');
  await page.getByRole('button', { name: '공간 전환' }).first().click();
  await page.getByRole('menuitem', { name: '새 공유 공간 만들기' }).click();
  await page.getByLabel('공간 이름').fill('우리 가족');
  await page.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByText('가족 공간').first()).toBeVisible();
  const base = workspaceBase(page);

  await page.goto(`${base}/settings`);
  await page.getByRole('button', { name: '링크 만들기' }).click();
  const link = await page.getByTestId('invite-link').inputValue();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
  await page.keyboard.press('Escape');

  // 두 번째 사용자 (별도 브라우저 컨텍스트 = 다른 기기)
  const other = await browser.newContext();
  const page2 = await other.newPage();
  await signup(page2, '구성원');
  await page2.goto(link);
  await expect(page2.getByText("'우리 가족'에 초대되었습니다")).toBeVisible();
  await page2.getByRole('button', { name: '참여하기' }).click();
  await expect(page2).toHaveURL(new RegExp(`${base}$`));
  await expect(page2.locator('[data-widget="core.workspace-summary"]').getByText('2명')).toBeVisible();
  // MEMBER는 모듈을 바꿀 수 없다
  await page2.goto(`${base}/modules`);
  await expect(page2.getByRole('switch', { name: '재정 모듈 켜기' })).toBeDisabled();
  await other.close();

  // 소유자 화면에 멤버와 활동 기록이 보인다
  await page.goto(`${base}/settings`);
  await expect(page.locator('[data-member]')).toHaveCount(2);
  await page.goto(base);
  await expect(page.locator('[data-widget="core.activity"]').getByText('공간에 참여했습니다')).toBeVisible();
});

test('logout and login again returns to the last workspace', async ({ page }) => {
  const address = await signup(page, '재로그인');
  const base = workspaceBase(page);
  await page.getByRole('button', { name: '프로필 메뉴' }).click();
  await page.getByRole('menuitem', { name: '로그아웃' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto(base);
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel('이메일').fill(address);
  await page.getByLabel('비밀번호').fill(PASSWORD);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).toHaveURL(new RegExp(`${base}$`));
});
