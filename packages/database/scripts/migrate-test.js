// 통합 테스트 DB(DATABASE_URL_TEST)에 마이그레이션을 적용한다.
// 안전장치: DB 이름에 "test"가 없으면 실행을 거부한다.
const { execSync } = require('node:child_process');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST가 설정되지 않았습니다');
const dbName = new URL(url).pathname.slice(1);
if (!dbName.includes('test')) throw new Error(`테스트 DB 이름에 "test"가 없습니다: ${dbName}`);

execSync('npx prisma migrate deploy', {
  cwd: path.resolve(__dirname, '..'),
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url },
});
