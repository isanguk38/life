import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { env, isProduction } from './infrastructure/env';

async function main(): Promise<void> {
  const config = env(); // 설정 오류면 여기서 즉시 종료
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  configureApp(app);

  if (!isProduction()) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Life OS API')
        .setDescription('Everything in your life, connected. — 변경 요청에는 X-CSRF-Token 헤더가 필요합니다 (GET /auth/csrf).')
        .setVersion('0.1.0')
        .addCookieAuth('lifeos_at')
        .build(),
    );
    SwaggerModule.setup('api/docs', app, doc);
  }

  await app.listen(config.API_PORT);
}

void main();
