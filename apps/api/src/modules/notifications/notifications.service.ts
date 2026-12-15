import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';

export type NotificationChannel = 'WECHAT_SUBSCRIBE' | 'SMS' | 'IN_APP' | 'WECOM';

export type NotificationTemplate =
  | 'GROUP_ALMOST_READY'
  | 'GROUP_SUCCESS'
  | 'GROUP_CANCELLED_REFUND'
  | 'PAY_TIMEOUT'
  | 'CLASS_REMINDER'
  | 'TASK_ASSIGNED';

export interface NotificationPayload {
  template: NotificationTemplate;
  channel?: NotificationChannel;
  shopId?: number;
  userId?: number;
  openid?: string;
  phone?: string;
  orderId?: number;
  slotId?: number;
  taskId?: number;
  receiverType?: 'WX_USER' | 'STAFF' | 'USER_ACCOUNT' | 'OPS_USER';
  receiverName?: string;
  /** 业务幂等键，同一业务事件重复触发时只落一条 */
  bizKey?: string;
  data: Record<string, string | number>;
}

const CHANNEL_MAP: Record<NotificationChannel, 'MINI_SUBSCRIBE' | 'SMS' | 'INBOX' | 'WECOM'> = {
  WECHAT_SUBSCRIBE: 'MINI_SUBSCRIBE',
  SMS: 'SMS',
  IN_APP: 'INBOX',
  WECOM: 'WECOM',
};

/**
 * 通知模块边界（PRD v2 §7.5）：
 * - V2.0 不接真实订阅消息/短信，但通知记录必须落库（notification_record），供门店/运营对账；
 * - 后续替换 send() 的 provider 即可，调用方只传模板 + 业务字段；
 * - 失败不阻断主流程（与 AI 同样的降级原则）。
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(private readonly db: DatabaseService) {}

  async send(payload: NotificationPayload): Promise<{
    queued: boolean;
    template: NotificationTemplate;
    notificationId: number | null;
  }> {
    const channel = payload.channel ?? 'IN_APP';
    const audience = payload.template === 'TASK_ASSIGNED' ? 'STAFF' : 'PLAYER';
    const receiverType =
      payload.receiverType ?? (audience === 'STAFF' ? 'STAFF' : 'WX_USER');
    const receiverId = Number(payload.userId ?? 0);
    const dedupKey = createHash('sha256')
      .update(
        [
          payload.template,
          receiverType,
          receiverId,
          payload.orderId ?? '',
          payload.slotId ?? '',
          payload.taskId ?? '',
          payload.bizKey ?? Date.now(),
        ].join('|'),
      )
      .digest('hex');

    let notificationId: number | null = null;
    if (this.db.enabled) {
      try {
        const result = await this.db.execute(
          `INSERT INTO notification_record
             (scene_code, channel, audience, receiver_type, receiver_id, receiver_name, phone_masked,
              shop_id, order_id, slot_id, task_id, biz_key, dedup_key, status, sent_at, payload)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SENT', NOW(), ?)
           ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
          [
            payload.template.slice(0, 16),
            CHANNEL_MAP[channel],
            audience,
            receiverType,
            receiverId,
            payload.receiverName ?? null,
            payload.phone ? `${payload.phone.slice(0, 3)}****${payload.phone.slice(-4)}` : null,
            payload.shopId ?? null,
            payload.orderId ?? null,
            payload.slotId ?? null,
            payload.taskId ?? null,
            payload.bizKey ?? null,
            dedupKey,
            JSON.stringify({ mock: true, template: payload.template, data: payload.data }),
          ],
        );
        notificationId = Number(result.insertId) || null;
      } catch {
        // 通知落库失败不影响主流程，由日志与监控兜底
      }
    }

    this.logger.log(
      JSON.stringify({
        mock: true,
        channel,
        template: payload.template,
        shopId: payload.shopId ?? null,
        userId: payload.userId ?? null,
        data: payload.data,
      }),
    );
    return { queued: true, template: payload.template, notificationId };
  }

  listTemplates(): Array<{ key: NotificationTemplate; channels: NotificationChannel[] }> {
    return [
      { key: 'GROUP_ALMOST_READY', channels: ['WECHAT_SUBSCRIBE', 'IN_APP'] },
      { key: 'GROUP_SUCCESS', channels: ['WECHAT_SUBSCRIBE', 'SMS', 'IN_APP'] },
      { key: 'GROUP_CANCELLED_REFUND', channels: ['WECHAT_SUBSCRIBE', 'SMS', 'IN_APP'] },
      { key: 'PAY_TIMEOUT', channels: ['WECHAT_SUBSCRIBE', 'IN_APP'] },
      { key: 'CLASS_REMINDER', channels: ['WECHAT_SUBSCRIBE', 'SMS'] },
      { key: 'TASK_ASSIGNED', channels: ['WECHAT_SUBSCRIBE', 'SMS', 'WECOM'] },
    ];
  }
}
