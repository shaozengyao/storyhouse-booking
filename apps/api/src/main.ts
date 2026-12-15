import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import type { AppConfiguration } from './config/configuration';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  configureApp(app);

  const configService = app.get(ConfigService<AppConfiguration, true>);
  const port = configService.get('port', { infer: true });
  const prefix = configService.get('apiPrefix', { infer: true });

  await app.listen(port, '0.0.0.0');

  Logger.log(`API 已启动：http://127.0.0.1:${port}/${prefix}`, 'Bootstrap');
  Logger.log(`健康检查：http://127.0.0.1:${port}/${prefix}/health`, 'Bootstrap');
}

void bootstrap();
