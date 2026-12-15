import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { traceIdMiddleware } from './common/middleware/trace-id.middleware';
import type { AppConfiguration } from './config/configuration';

/**
 * 应用装配：main.ts 与 e2e 测试共用，避免两套配置漂移。
 */
export function configureApp(app: INestApplication): void {
  const configService = app.get(ConfigService<AppConfiguration, true>);

  app.setGlobalPrefix(configService.get('apiPrefix', { infer: true }));
  app.use(traceIdMiddleware);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      stopAtFirstError: true,
    }),
  );

  const corsOrigins = configService.get('corsOrigins', { infer: true });
  app.enableCors({
    origin: corsOrigins.includes('*') ? true : corsOrigins,
    credentials: true,
    exposedHeaders: ['x-trace-id'],
  });

  app.enableShutdownHooks();
}
