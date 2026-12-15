import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { NotificationTemplate } from '../notifications/notifications.service';
import type { GrantSubscriptionDto, TestSubscriptionDto } from './dto/subscription.dto';
import {
  SUBSCRIPTION_BLOCK_REASON,
  SUBSCRIPTION_TEMPLATES,
  findSubscriptionTemplate,
  type SubscriptionTemplateCode,
} from './subscription-templates';

interface GrantRow {
  id: number;
  templateCode: string;
  sceneCode: string | null;
  status: string;
  grantedAt: string | null;
  rejectUntil: string | null;
  expireAt: string | null;
  sourcePage: string | null;
  createdAt: string;
}

/**
 * B2-5 订阅消息（3 条模板）：
 * - 授权/拒绝落 subscribe_grant，拒绝后 7 天静默（R-22）；
 * - 同一用户 + 模板的 ACCEPT 未消费时幂等返回，不重复堆积；
 * - 真实下发未接入：发送接口只写 notification_record 的 EXTERNAL_BLOCKED，不返回 SENT。
 */
@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  templates() {
    return {
      templates: SUBSCRIPTION_TEMPLATES,
      delivery: 'EXTERNAL_BLOCKED',
      externalDependency: SUBSCRIPTION_BLOCK_REASON,
    };
  }

  async listGrants(user: AuthUser) {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new ForbiddenException({ code: 40300, message: '当前账号没有玩家身份' });
    }
    const rows = await this.db.query<GrantRow>(
      `SELECT id, template_code AS templateCode, scene_code AS sceneCode, status,
              granted_at AS grantedAt, reject_until AS rejectUntil, expire_at AS expireAt,
              source_page AS sourcePage, created_at AS createdAt
         FROM subscribe_grant WHERE wx_user_id = ?
        ORDER BY id DESC LIMIT 50`,
      [wxUserId],
    );
    return rows.map((row) => this.mapGrant(row));
  }

  async applyGrant(user: AuthUser, dto: GrantSubscriptionDto) {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new ForbiddenException({ code: 40300, message: '当前账号没有玩家身份' });
    }
    const template = findSubscriptionTemplate(dto.templateCode);
    if (!template) {
      throw new NotFoundException({ code: 40400, message: '订阅模板不存在' });
    }
    const now = nowLocal();

    if (dto.action === 'REJECT') {
      const activeReject = await this.db.queryOne<GrantRow>(
        `SELECT id, template_code AS templateCode, scene_code AS sceneCode, status,
                granted_at AS grantedAt, reject_until AS rejectUntil, expire_at AS expireAt,
                source_page AS sourcePage, created_at AS createdAt
           FROM subscribe_grant
          WHERE wx_user_id = ? AND template_code = ? AND status = 'REJECT'
            AND reject_until > NOW()
          ORDER BY id DESC LIMIT 1`,
        [wxUserId, template.code],
      );
      if (activeReject) {
        return {
          ...this.mapGrant(activeReject),
          duplicated: true,
          notice: '已记录拒绝授权，7 天内不再弹窗',
        };
      }
      const rejectUntil = this.addDays(now, 7);
      const result = await this.db.execute(
        `INSERT INTO subscribe_grant
           (wx_user_id, template_code, scene_code, scope, status, reject_until, source_page)
         VALUES (?, ?, ?, ?, 'REJECT', ?, ?)`,
        [
          wxUserId,
          template.code,
          dto.sceneCode ?? template.sceneCodes[0],
          template.scope,
          rejectUntil,
          dto.sourcePage ?? null,
        ],
      );
      return {
        id: String(result.insertId),
        templateCode: template.code,
        status: 'REJECT',
        rejectUntil: toIso(rejectUntil),
        duplicated: false,
        notice: '已记录拒绝授权，7 天内不再弹窗',
      };
    }

    const activeAccept = await this.db.queryOne<GrantRow>(
      `SELECT id, template_code AS templateCode, scene_code AS sceneCode, status,
              granted_at AS grantedAt, reject_until AS rejectUntil, expire_at AS expireAt,
              source_page AS sourcePage, created_at AS createdAt
         FROM subscribe_grant
        WHERE wx_user_id = ? AND template_code = ? AND status = 'ACCEPT'
          AND (expire_at IS NULL OR expire_at > NOW())
        ORDER BY id DESC LIMIT 1`,
      [wxUserId, template.code],
    );
    if (activeAccept) {
      return { ...this.mapGrant(activeAccept), duplicated: true };
    }

    const result = await this.db.execute(
      `INSERT INTO subscribe_grant
         (wx_user_id, template_code, scene_code, scope, status, granted_at, source_page)
       VALUES (?, ?, ?, ?, 'ACCEPT', ?, ?)`,
      [
        wxUserId,
        template.code,
        dto.sceneCode ?? template.sceneCodes[0],
        template.scope,
        now,
        dto.sourcePage ?? null,
      ],
    );
    return {
      id: String(result.insertId),
      templateCode: template.code,
      status: 'ACCEPT',
      grantedAt: toIso(now),
      duplicated: false,
    };
  }

  /** 门店端只读汇总：授权状态与模板状态，不含玩家身份 */
  async summary() {
    const rows = await this.db.query<{ templateCode: string; status: string; total: number }>(
      `SELECT template_code AS templateCode, status, COUNT(*) AS total
         FROM subscribe_grant GROUP BY template_code, status`,
    );
    return {
      templates: SUBSCRIPTION_TEMPLATES.map((template) => {
        const own = rows.filter((row) => row.templateCode === template.code);
        return {
          ...template,
          acceptCount: Number(own.find((row) => row.status === 'ACCEPT')?.total ?? 0),
          rejectCount: Number(own.find((row) => row.status === 'REJECT')?.total ?? 0),
          consumedCount: Number(own.find((row) => row.status === 'CONSUMED')?.total ?? 0),
        };
      }),
      delivery: 'EXTERNAL_BLOCKED',
      externalDependency: SUBSCRIPTION_BLOCK_REASON,
      updatedAt: nowLocal(),
    };
  }

  /**
   * 发送验证：真实通道未接入时返回 EXTERNAL_BLOCKED，并落一条 MOCK_SENT/EXTERNAL_BLOCKED 记录；
   * 同一天同一模板同一接收人去重，重复调用不新增记录。
   */
  async testSend(user: AuthUser, dto: TestSubscriptionDto) {
    const template = findSubscriptionTemplate(dto.templateCode);
    if (!template) {
      throw new NotFoundException({ code: 40400, message: '订阅模板不存在' });
    }
    const receiverId = Number(dto.receiverId ?? user.userId);
    const bizKey = `subscribe:${template.code}:${receiverId}:${todayLocal()}`;
    const existing = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM notification_record WHERE biz_key = ? LIMIT 1',
      [bizKey],
    );
    if (existing) {
      return {
        templateCode: template.code as SubscriptionTemplateCode,
        status: 'EXTERNAL_BLOCKED',
        notificationId: String(existing.id),
        deduplicated: true,
        reason: SUBSCRIPTION_BLOCK_REASON,
      };
    }
    const result = await this.notifications.send({
      template: template.notificationTemplate as NotificationTemplate,
      channel: 'WECHAT_SUBSCRIBE',
      provider: 'MOCK',
      receiverType: 'USER_ACCOUNT',
      receiverId,
      receiverName: user.name,
      bizKey,
      data: { templateCode: template.code, sceneCode: template.sceneCodes[0] },
    });
    return {
      templateCode: template.code as SubscriptionTemplateCode,
      status: result.externalBlocked ? 'EXTERNAL_BLOCKED' : result.deliveryStatus,
      notificationId: result.notificationId ? String(result.notificationId) : null,
      deduplicated: false,
      reason: SUBSCRIPTION_BLOCK_REASON,
    };
  }

  private mapGrant(row: GrantRow) {
    return {
      id: String(row.id),
      templateCode: row.templateCode,
      sceneCode: row.sceneCode,
      status: row.status,
      grantedAt: toIso(row.grantedAt),
      rejectUntil: toIso(row.rejectUntil),
      expireAt: toIso(row.expireAt),
      sourcePage: row.sourcePage,
      createdAt: toIso(row.createdAt),
    };
  }

  private addDays(value: string, days: number): string {
    const date = new Date(`${value.slice(0, 19).replace(' ', 'T')}+08:00`);
    const next = new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
    const shifted = new Date(next.getTime() + 8 * 3600 * 1000);
    return shifted.toISOString().slice(0, 19).replace('T', ' ');
  }
}
