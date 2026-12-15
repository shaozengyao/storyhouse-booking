import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { AppConfiguration } from '../config/configuration';

type DatabaseStatus = 'up' | 'down' | 'skipped';

export interface HealthResult {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  env: string;
  uptimeSec: number;
  time: string;
  db: {
    status: DatabaseStatus;
    latencyMs: number;
    message?: string;
  };
}

const DB_PROBE_TIMEOUT_MS = 1500;

@Injectable()
export class HealthService {
  private readonly logger = new Logger('Health');

  constructor(
    private readonly configService: ConfigService<AppConfiguration, true>,
    @Optional() private readonly dataSource?: DataSource,
  ) {}

  async check(): Promise<HealthResult> {
    const db = await this.probeDatabase();

    return {
      status: db.status === 'down' ? 'degraded' : 'ok',
      service: this.configService.get('appName', { infer: true }),
      version: this.configService.get('appVersion', { infer: true }),
      env: this.configService.get('nodeEnv', { infer: true }),
      uptimeSec: Math.round(process.uptime()),
      time: new Date().toISOString(),
      db,
    };
  }

  private async probeDatabase(): Promise<HealthResult['db']> {
    if (!this.configService.get('db.enabled', { infer: true })) {
      return { status: 'skipped', latencyMs: 0, message: 'DB_ENABLED=false，未建立数据库连接' };
    }

    if (!this.dataSource?.isInitialized) {
      return { status: 'down', latencyMs: 0, message: '数据库连接未初始化' };
    }

    const startedAt = Date.now();
    let timer: NodeJS.Timeout | undefined;

    try {
      await Promise.race([
        this.dataSource.query('SELECT 1'),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('数据库探测超时')),
            DB_PROBE_TIMEOUT_MS,
          );
        }),
      ]);

      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch (error) {
      const message = error instanceof Error ? error.message : '数据库探测失败';
      this.logger.error(`数据库健康检查失败: ${message}`);

      return { status: 'down', latencyMs: Date.now() - startedAt, message };
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
