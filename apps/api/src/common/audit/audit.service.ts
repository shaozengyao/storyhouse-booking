import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { DatabaseService } from '../../database/database.service';
import { appSourceOf } from '../utils/app-source';
import { getTraceId, markAuditWritten } from '../trace/trace.storage';

export interface AuditEntry {
  shopId?: number | null;
  actor?: AuthUser | null;
  action: string;
  objectType: string;
  objectId: number | string;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  /** 默认按 actor 角色推断，系统任务可显式指定 */
  appSource?: 'MINI' | 'STORE' | 'OPS' | 'STAFF' | 'SYSTEM';
}

/** 审计日志：PRD R18 要求价格、取消、退款、改签、放行、派单变更留痕 */
@Injectable()
export class AuditService {
  constructor(private readonly db: DatabaseService) {}

  async write(entry: AuditEntry): Promise<void> {
    markAuditWritten();
    try {
      await this.insert(entry);
    } catch {
      // 审计失败不阻断主流程，由日志与监控兜底
    }
  }

  /** 审计必须成功的场景（如报表导出）：失败即抛错，调用方不得静默返回结果 */
  async writeStrict(entry: AuditEntry): Promise<void> {
    markAuditWritten();
    await this.insert(entry);
  }

  private async insert(entry: AuditEntry): Promise<void> {
    await this.db.execute(
      `INSERT INTO audit_log
         (shop_id, actor_id, actor_role, app_source, action, object_type, object_id, reason,
          before_data, after_data, ip, trace_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.shopId ? Number(entry.shopId) : null,
        entry.actor ? Number(entry.actor.userId) : null,
        entry.actor?.roles?.[0] ?? null,
        entry.appSource ?? appSourceOf(entry.actor),
        entry.action,
        entry.objectType,
        Number(entry.objectId),
        entry.reason ?? null,
        entry.before ? JSON.stringify(entry.before) : null,
        entry.after ? JSON.stringify(entry.after) : null,
        entry.ip ?? null,
        getTraceId() ?? null,
      ],
    );
  }
}
