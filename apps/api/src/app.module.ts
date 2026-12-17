import './config/bootstrap-env';

import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuthModule } from './auth/auth.module';
import { CashierModule } from './modules/cashier/cashier.module';
import { FinanceModule } from './modules/finance/finance.module';
import { ClientGateGuard } from './common/client-gate/client-gate.guard';
import { ClientGateModule } from './common/client-gate/client-gate.module';
import { CommonModule } from './common/common.module';
import { IdempotencyModule } from './common/idempotency/idempotency.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PlatformPermissionGuard } from './common/guards/platform-permission.guard';
import { PlatformScopeGuard } from './common/guards/platform-scope.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { StaffScopeGuard } from './common/guards/staff-scope.guard';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { ParamValidationInterceptor } from './common/interceptors/param-validation.interceptor';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import configuration from './config/configuration';
import { validateEnv } from './config/env.validation';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { AiModule } from './modules/ai/ai.module';
import { AddonsModule } from './modules/addons/addons.module';
import { StoreAuditModule } from './modules/audit-logs/store-audit.module';
import { CastingModule } from './modules/casting/casting.module';
import { CharactersModule } from './modules/characters/characters.module';
import { ChecklistsModule } from './modules/checklists/checklists.module';
import { ExportsModule } from './modules/exports/exports.module';
import { ImportsModule } from './modules/imports/imports.module';
import { MediaModule } from './modules/media/media.module';
import { MiniModule } from './modules/mini/mini.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OffersModule } from './modules/offers/offers.module';
import { OpsAuthModule } from './modules/ops-auth/ops-auth.module';
import { OpsConsoleModule } from './modules/ops-console/ops-console.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PublicModule } from './modules/public/public.module';
import { RefundsModule } from './modules/refunds/refunds.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { ShopsModule } from './modules/shops/shops.module';
import { SlotsModule } from './modules/slots/slots.module';
import { StaffModule } from './modules/staff/staff.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { TasksModule } from './modules/tasks/tasks.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
      validate: validateEnv,
      envFilePath: ['.env'],
    }),
    DatabaseModule.register(),
    CommonModule,
    ClientGateModule,
    IdempotencyModule,
    HealthModule,
    AuthModule,
    MediaModule,
    ShopsModule,
    SlotsModule,
    OrdersModule,
    CashierModule,
    FinanceModule,
    RefundsModule,
    PaymentsModule,
    TasksModule,
    ChecklistsModule,
    ReportsModule,
    PublicModule,
    MiniModule,
    AiModule,
    NotificationsModule,
    OffersModule,
    ImportsModule,
    SubscriptionsModule,
    SchedulerModule,
    StaffModule,
    CharactersModule,
    CastingModule,
    AddonsModule,
    OpsAuthModule,
    OpsConsoleModule,
    ExportsModule,
    StoreAuditModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: ClientGateGuard },
    { provide: APP_GUARD, useClass: PlatformScopeGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PlatformPermissionGuard },
    { provide: APP_GUARD, useClass: StaffScopeGuard },
    { provide: APP_INTERCEPTOR, useClass: ParamValidationInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
