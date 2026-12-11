import 'reflect-metadata';

/**
 * 백그라운드 워커 엔트리포인트 (Phase 4). HTTP를 열지 않고 Outbox 이벤트 처리·자동화 실행·스케줄러만 돌린다.
 * 운영에서는 API를 BACKGROUND_WORKER=off로 띄우고 이 프로세스를 따로 띄운다. 여러 개 띄워도 SKIP LOCKED·unique 키로 안전하다.
 */
async function main(): Promise<void> {
  process.env.BACKGROUND_WORKER = 'inline'; // env()가 처음 읽히기 전에 설정 (아래에서 동적 import)
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('./app.module');
  const { env } = await import('./infrastructure/env');
  env();
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  const { Logger } = await import('nestjs-pino');
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  app.get(Logger).log('백그라운드 워커 시작 (Outbox · 자동화 · 스케줄러)');
}

void main();
