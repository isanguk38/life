/** 통합 테스트: 실제 PostgreSQL(DATABASE_URL_TEST)을 사용한다. */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testRegex: '.*\.e2e-spec\.ts$',
  setupFiles: ['<rootDir>/setup-env.ts'],
  testTimeout: 30000,
};
