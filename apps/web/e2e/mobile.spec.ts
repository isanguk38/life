import { expect, test } from '@playwright/test';
import { signup, workspaceBase } from './helpers';

test('mobile: bottom tabs, life modules, quick record sheet, my info', async ({ page }) => {
  await signup(page, '모바일');
  const base = workspaceBase(page);
  const tabs = page.getByRole('navigation', { name: '하단 메뉴' });
  await expect(tabs).toBeVisible();
  await expect(page.getByRole('navigation', { name: '주 메뉴' }).first()).toBeHidden();

  await tabs.getByRole('link', { name: '생활' }).click();
  await expect(page).toHaveURL(`${base}/modules`);
  await expect(page.getByRole('heading', { name: '생활 모듈' })).toBeVisible();

  await tabs.getByRole('link', { name: '일정' }).click();
  await expect(page.getByRole('heading', { name: '일정' })).toBeVisible();
  await expect(page.getByText('이 공간에서 꺼져 있는 모듈입니다.')).toBeVisible();

  await page.getByRole('button', { name: '빠른 기록' }).click();
  const sheet = page.getByRole('dialog', { name: '빠른 기록' });
  await expect(sheet.getByText('식재료')).toBeVisible();
  await page.keyboard.press('Escape');

  await tabs.getByRole('link', { name: '내 정보' }).click();
  await expect(page.getByRole('heading', { name: '내 정보' })).toBeVisible();
  await expect(page.getByRole('link', { name: /공간 설정/ })).toBeVisible();

  // 가로 스크롤이 생기지 않아야 한다
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
