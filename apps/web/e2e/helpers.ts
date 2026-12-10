import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'e2e-password-123';
let n = 0;
export const email = (tag: string) => `${tag}.${Date.now()}.${n++}@e2e.test`;

/** 회원가입 후 대시보드 도착까지 */
export async function signup(page: Page, name: string, address = email('user')): Promise<string> {
  await page.goto('/signup');
  await page.getByLabel('이름').fill(name);
  await page.getByLabel('이메일').fill(address);
  await page.getByLabel('비밀번호').fill(PASSWORD);
  await page.getByRole('button', { name: '가입하기' }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
  return address;
}

export function workspaceBase(page: Page): string {
  const match = page.url().match(/\/w\/[0-9a-f-]{36}/);
  if (!match) throw new Error(`not in a workspace: ${page.url()}`);
  return match[0];
}
