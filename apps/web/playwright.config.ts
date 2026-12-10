import { defineConfig, devices } from '@playwright/test';

/**
 * 브라우저 테스트. API(4000)와 웹(3000) 개발 서버를 사용한다 (이미 떠 있으면 재사용).
 * 테스트 계정은 매 실행마다 고유 이메일(@e2e.test)로 개발 DB에 생성된다.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testIgnore: /mobile\.spec/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec/ },
  ],
  webServer: [
    { command: 'pnpm --filter @life-os/api dev', url: 'http://localhost:4000/api/v1/health', reuseExistingServer: true, timeout: 120_000, cwd: '../..' },
    { command: 'pnpm --filter @life-os/web dev', url: 'http://localhost:3000/login', reuseExistingServer: true, timeout: 120_000, cwd: '../..' },
  ],
});
