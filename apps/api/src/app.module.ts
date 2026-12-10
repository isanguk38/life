import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { AuditService } from './core/audit/audit.service';
import { AuthController } from './core/auth/auth.controller';
import { AuthGuard } from './core/auth/auth.guard';
import { AuthService } from './core/auth/auth.service';
import { CsrfGuard } from './core/auth/csrf.guard';
import { PasswordService } from './core/auth/password.service';
import { SessionService } from './core/auth/session.service';
import { HealthController } from './core/health/health.controller';
import { ModuleRegistryController } from './core/module-registry/module-registry.controller';
import { ModuleRegistryService } from './core/module-registry/module-registry.service';
import { WorkspaceGuard } from './core/permissions/workspace.guard';
import { UsersController } from './core/users/users.controller';
import { UsersService } from './core/users/users.service';
import { InvitationsService } from './core/workspace/invitations.service';
import {
  InvitationAcceptController,
  WorkspaceInvitationsController,
  WorkspacesController,
} from './core/workspace/workspaces.controller';
import { WorkspacesService } from './core/workspace/workspaces.service';
import { env, isProduction } from './infrastructure/env';
import { PrismaModule } from './infrastructure/prisma.service';
import { DashboardController } from './modules/dashboard/dashboard.controller';
import { DashboardService } from './modules/dashboard/dashboard.service';
import { FilesController } from './modules/files/files.controller';
import { FilesService } from './modules/files/files.service';
import { StorageService } from './modules/files/storage.service';
import { FinanceController } from './modules/finance/finance.controller';
import { FinanceService } from './modules/finance/finance.service';
import { FoodController } from './modules/food/food.controller';
import { FoodService } from './modules/food/food.service';
import { InventoryController } from './modules/inventory/inventory.controller';
import { InventoryService } from './modules/inventory/inventory.service';
import { ShoppingController } from './modules/shopping/shopping.controller';
import { ShoppingService } from './modules/shopping/shopping.service';
import { SpaceController } from './modules/space/space.controller';
import { SpaceService } from './modules/space/space.service';

/**
 * Phase 1: core 시스템 + dashboard 모듈. Phase 2: finance, space, inventory, food, shopping, files.
 * 도메인 모듈이 늘어나면 core/* 와 modules/* 를 각각 Nest 모듈로 묶어 분리한다.
 */
@Module({
  imports: [
    PrismaModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: env().LOG_LEVEL,
        redact: {
          paths: [
            'req.headers.cookie',
            'req.headers.authorization',
            'req.headers["x-csrf-token"]',
            'res.headers["set-cookie"]',
            '*.password',
            '*.currentPassword',
            '*.newPassword',
            '*.token',
            '*.refreshToken',
          ],
          censor: '[REDACTED]',
        },
        transport: isProduction() || env().LOG_LEVEL === 'silent' ? undefined : { target: 'pino-pretty', options: { singleLine: true } },
        autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
      },
    }),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: () => env().GLOBAL_RATE_LIMIT }]),
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({ secret: env().JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' }, verifyOptions: { algorithms: ['HS256'] } }),
    }),
  ],
  controllers: [
    HealthController,
    AuthController,
    UsersController,
    WorkspacesController,
    WorkspaceInvitationsController,
    InvitationAcceptController,
    ModuleRegistryController,
    DashboardController,
    FilesController,
    FinanceController,
    SpaceController,
    InventoryController,
    FoodController,
    ShoppingController,
  ],
  providers: [
    // 전역 가드 순서: Rate limit → CSRF → 인증
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    AuditService,
    PasswordService,
    SessionService,
    AuthService,
    UsersService,
    WorkspacesService,
    InvitationsService,
    WorkspaceGuard,
    ModuleRegistryService,
    DashboardService,
    StorageService,
    FilesService,
    FinanceService,
    SpaceService,
    InventoryService,
    FoodService,
    ShoppingService,
  ],
})
export class AppModule {}
