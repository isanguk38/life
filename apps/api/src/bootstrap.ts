import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { MetricsService } from './core/health/metrics.service';
import { env } from './infrastructure/env';

/** main.ts와 e2e 테스트가 같은 설정을 쓰도록 공통화 */
export function configureApp(app: INestApplication): void {
  const express = app as NestExpressApplication;
  // Next.js 프록시(로컬)·Nginx 뒤에서 실제 클라이언트 IP로 rate limit 하기 위함
  express.set('trust proxy', env().TRUST_PROXY);
  express.disable('x-powered-by');
  app.useLogger(app.get(Logger));
  app.use(app.get(MetricsService).middleware());
  app.use(helmet());
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
}
