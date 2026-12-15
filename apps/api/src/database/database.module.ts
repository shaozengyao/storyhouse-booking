import { DynamicModule, Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule, TypeOrmModuleOptions } from '@nestjs/typeorm';
import '../config/bootstrap-env';
import type { AppConfiguration } from '../config/configuration';
import { DatabaseService } from './database.service';

/**
 * 数据库连接（MySQL 8 + TypeORM）。
 *
 * 约定：
 * - synchronize 永远为 false，表结构由 DBA 的 schema.sql 维护；
 * - 不在此处声明业务实体，V1 使用 DatabaseService 参数化 SQL；
 * - DB_ENABLED=false 时跳过连接，便于本地无 MySQL 时只跑健康检查与前端联调。
 */
@Global()
@Module({})
export class DatabaseModule {
  static register(): DynamicModule {
    if (process.env.DB_ENABLED === 'false') {
      return { module: DatabaseModule, providers: [DatabaseService], exports: [DatabaseService] };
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
            charset: 'utf8mb4',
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
              dateStrings: true,
              // MySQL 8 默认 caching_sha2_password：首次连接需取服务端公钥，
              // 否则报 PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED。生产已启用 TLS 也应显式允许。
              allowPublicKeyRetrieval: true,
            },
          }),
        }),
      ],
      providers: [DatabaseService],
      exports: [DatabaseService],
    };
  }
}
