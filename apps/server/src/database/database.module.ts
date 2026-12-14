import { DynamicModule, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule, TypeOrmModuleOptions } from '@nestjs/typeorm';
import '../config/bootstrap-env';
import type { AppConfiguration } from '../config/configuration';

/**
 * 数据库连接（MySQL 8 + TypeORM）。
 *
 * 约定：
 * - synchronize 永远为 false，表结构由 DBA 的迁移脚本维护；
 * - 不在此处声明业务实体，feature 模块用 TypeOrmModule.forFeature 注册；
 * - DB_ENABLED=false 时跳过连接，便于本地无 MySQL 时联调前端与单测。
 */
@Module({})
export class DatabaseModule {
  static register(): DynamicModule {
    if (process.env.DB_ENABLED === 'false') {
      return { module: DatabaseModule };
    }

    return {
      module: DatabaseModule,
      imports: [
        TypeOrmModule.forRootAsync({
          inject: [ConfigService],
          useFactory: (configService: ConfigService<AppConfiguration, true>): TypeOrmModuleOptions => ({
            type: 'mysql',
            host: configService.get('db.host', { infer: true }),
            port: configService.get('db.port', { infer: true }),
            username: configService.get('db.username', { infer: true }),
            password: configService.get('db.password', { infer: true }),
            database: configService.get('db.database', { infer: true }),
            charset: 'utf8mb4_0900_ai_ci',
            timezone: configService.get('db.timezone', { infer: true }),
            synchronize: false,
            autoLoadEntities: true,
            logging: configService.get('db.logging', { infer: true })
              ? ['query', 'error']
              : ['error'],
            retryAttempts: 3,
            retryDelay: 2000,
            extra: {
              connectionLimit: 10,
            },
          }),
        }),
      ],
    };
  }
}
