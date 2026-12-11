/**
 * e2e 테스트 환경: 반드시 테스트 DB(DATABASE_URL_TEST)를 사용한다.
 * DB 이름에 "test"가 없으면 즉시 실패해 개발/운영 데이터 삭제를 막는다.
 */
const testUrl = process.env.DATABASE_URL_TEST;
if (!testUrl) throw new Error('DATABASE_URL_TEST가 필요합니다 (.env)');
if (!new URL(testUrl).pathname.includes('test')) throw new Error('DATABASE_URL_TEST의 DB 이름에 "test"가 포함되어야 합니다');

process.env.DATABASE_URL = testUrl;
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
// 테스트는 워커를 돌리지 않고 OutboxProcessor.drain()으로 직접 처리해 결과를 결정적으로 확인한다
process.env.BACKGROUND_WORKER = 'off';
process.env.AUTH_RATE_LIMIT = '100000';
process.env.GLOBAL_RATE_LIMIT = '100000';
// 파일 업로드 테스트는 개발 버킷과 분리된 테스트 버킷을 쓴다
process.env.S3_BUCKET = 'lifeos-test';
