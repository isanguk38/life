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
import { MfaController } from './core/auth/mfa.controller';
import { MfaService } from './core/auth/mfa.service';
import { CsrfGuard } from './core/auth/csrf.guard';
import { EventsService } from './core/events/events.service';
import { OutboxProcessor } from './core/events/outbox.processor';
import { GraphController } from './core/graph/graph.controller';
import { GraphService } from './core/graph/graph.service';
import { LinksService } from './core/graph/links.service';
import { PasswordService } from './core/auth/password.service';
import { SessionService } from './core/auth/session.service';
import { HealthController } from './core/health/health.controller';
import { MetricsService } from './core/health/metrics.service';
import { ExportController } from './core/export/export.controller';
import { ExportService } from './core/export/export.service';
import { NotificationsController } from './core/notifications/notifications.controller';
import { NotificationsService } from './core/notifications/notifications.service';
import { SchedulerService } from './core/scheduler/scheduler.service';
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
import { AutomationActions } from './modules/automation/automation.actions';
import { AutomationController } from './modules/automation/automation.controller';
import { AutomationEngine } from './modules/automation/automation.engine';
import { AutomationService } from './modules/automation/automation.service';
import { CalendarController } from './modules/calendar/calendar.controller';
import { CalendarService } from './modules/calendar/calendar.service';
import { DashboardController } from './modules/dashboard/dashboard.controller';
import { DashboardService } from './modules/dashboard/dashboard.service';
import { FilesController } from './modules/files/files.controller';
import { FilesService } from './modules/files/files.service';
import { StorageService } from './modules/files/storage.service';
import { CaptureDeviceGuard } from './modules/finance/capture-device.guard';
import { CaptureDeviceController, CaptureManageController } from './modules/finance/capture.controller';
import { CaptureService } from './modules/finance/capture.service';
import { FinanceController } from './modules/finance/finance.controller';
import { FinanceService } from './modules/finance/finance.service';
import { FoodController } from './modules/food/food.controller';
import { FoodService } from './modules/food/food.service';
import { InventoryController } from './modules/inventory/inventory.controller';
import { InventoryService } from './modules/inventory/inventory.service';
import { MaintenanceController } from './modules/maintenance/maintenance.controller';
import { MaintenanceService } from './modules/maintenance/maintenance.service';
import { ShoppingController } from './modules/shopping/shopping.controller';
import { ShoppingService } from './modules/shopping/shopping.service';
import { SpaceController } from './modules/space/space.controller';
import { SpaceService } from './modules/space/space.service';
import { SubscriptionController } from './modules/subscription/subscription.controller';
import { SubscriptionService } from './modules/subscription/subscription.service';
import { TasksController } from './modules/tasks/tasks.controller';
import { TasksService } from './modules/tasks/tasks.service';
import { FamilyController } from './modules/family/family.controller';
import { FamilyService } from './modules/family/family.service';
import { QrController, QrOpenController } from './modules/qr/qr.controller';
import { HealthLogController } from './modules/health/health.controller';
import { HealthLogService } from './modules/health/health.service';
import { VehicleController } from './modules/vehicle/vehicle.controller';
import { VehicleService } from './modules/vehicle/vehicle.service';
import { DocumentsController } from './modules/documents/documents.controller';
import { DocumentsService } from './modules/documents/documents.service';
import { SpaceLayoutService } from './modules/space/space-layout.service';
import { CustomController, TemplatesController } from './modules/custom/custom.controller';
import { CustomService } from './modules/custom/custom.service';
import { QrService } from './modules/qr/qr.service';
import { PushController } from './core/push/push.controller';
import { PushService } from './core/push/push.service';
import { LiveController } from './core/live/live.controller';
import { LiveService } from './core/live/live.service';

/**
 * Phase 1: core 시스템 + dashboard 모듈. Phase 2: finance, space, inventory, food, shopping, files.
 * Phase 2.5: finance 결제 알림 수집 (capture).
 * Phase 3: 도메인 이벤트(Outbox)·Life Graph·통합 검색 + tasks, calendar, maintenance, subscription.
 * Phase 4: 자동화(규칙 엔진·실행기)·스케줄러·앱 안 알림. 같은 모듈을 HTTP 없이 띄우면 백그라운드 워커(worker.ts).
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
    MfaController,
    ExportController,
    UsersController,
    WorkspacesController,
    WorkspaceInvitationsController,
    InvitationAcceptController,
    ModuleRegistryController,
    DashboardController,
    FilesController,
    FinanceController,
    CaptureManageController,
    CaptureDeviceController,
    SpaceController,
    InventoryController,
    FoodController,
    ShoppingController,
    TasksController,
    CalendarController,
    MaintenanceController,
    SubscriptionController,
    FamilyController,
    QrController,
    HealthLogController,
    VehicleController,
    DocumentsController,
    CustomController,
    TemplatesController,
    QrOpenController,
    PushController,
    LiveController,
    GraphController,
    NotificationsController,
    AutomationController,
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
    MfaService,
    MetricsService,
    ExportService,
    UsersService,
    WorkspacesService,
    InvitationsService,
    WorkspaceGuard,
    ModuleRegistryService,
    DashboardService,
    CaptureService,
    CaptureDeviceGuard,
    StorageService,
    FilesService,
    FinanceService,
    SpaceService,
    InventoryService,
    FoodService,
    ShoppingService,
    EventsService,
    OutboxProcessor,
    LinksService,
    TasksService,
    FamilyService,
    QrService,
    PushService,
    LiveService,
    MaintenanceService,
    HealthLogService,
    VehicleService,
    DocumentsService,
    SpaceLayoutService,
    CustomService,
    SubscriptionService,
    CalendarService,
    GraphService,
    NotificationsService,
    SchedulerService,
    AutomationActions,
    AutomationEngine,
    AutomationService,
  ],
})
export class AppModule {}
