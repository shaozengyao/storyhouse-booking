import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { nowLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';

export type NotificationChannel = 'WECHAT_SUBSCRIBE' | 'SMS' | 'IN_APP' | 'WECOM';

export type NotificationTemplate =
  | 'GROUP_ALMOST_READY'
  | 'GROUP_SUCCESS'
  | 'GROUP_CANCELLED_REFUND'
  | 'PAY_TIMEOUT'
  | 'CLASS_REMINDER'
  | 'REFUND_RESULT'
  | 'TASK_ASSIGNED';

/** PRD §7.5 通知场景码：落 notification_record.scene_code（D-27） */
export const SCENE_CODES: Record<NotificationTemplate, string> = {
  GROUP_ALMOST_READY: 'N-02',
  PAY_TIMEOUT: 'N-03',
  GROUP_SUCCESS: 'N-04',
  CLASS_REMINDER: 'N-05',
  GROUP_CANCELLED_REFUND: 'N-06',
  REFUND_RESULT: 'N-07',
  TASK_ASSIGNED: 'N-11',
};

/** 关键节点（成局/流局/开场提醒/退款结果）订阅消息失败时补站内 + 短信兜底（D-11） */
const FALLBACK_CHANNELS: Partial<Record<NotificationTemplate, NotificationChannel[]>> = {
  GROUP_SUCCESS: ['IN_APP', 'SMS'],
  GROUP_CANCELLED_REFUND: ['IN_APP', 'SMS'],
  CLASS_REMINDER: ['IN_APP', 'SMS'],
  REFUND_RESULT: ['IN_APP', 'SMS'],
};

export type NotificationProvider = 'MOCK' | 'WECHAT' | 'SMS' | 'INBOX' | 'WECOM';

export interface NotificationPayload {
  template: NotificationTemplate;
  channel?: NotificationChannel;
  /** 默认 MOCK；真实渠道接入后显式传入，且只有回执齐全才允许 SENT */
  provider?: NotificationProvider;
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
    const provider: NotificationProvider = payload.provider ?? 'MOCK';
    const status = provider === 'MOCK' ? 'MOCK_SENT' : 'PENDING';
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
             (scene_code, channel, provider, audience, receiver_type, receiver_id, receiver_name,
              phone_masked, shop_id, order_id, slot_id, task_id, biz_key, dedup_key, status, sent_at, payload)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
          [
            SCENE_CODES[payload.template] ?? payload.template.slice(0, 16),
            CHANNEL_MAP[channel],
            provider,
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
            status,
            provider === 'MOCK' ? nowLocal() : null,
            JSON.stringify({ mock: provider === 'MOCK', template: payload.template, data: payload.data }),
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

  /**
   * 关键节点发送：订阅消息为主，站内 + 短信兜底（D-11）。
   * V2.0 仍为 mock 落库，但通道与场景码按正式口径记录，便于对账与后续替换 provider。
   */
  async sendWithFallback(payload: NotificationPayload): Promise<{
    queued: boolean;
    template: NotificationTemplate;
    channels: NotificationChannel[];
    notificationIds: Array<number | null>;
  }> {
    const channels: NotificationChannel[] = [
      payload.channel ?? 'WECHAT_SUBSCRIBE',
      ...(FALLBACK_CHANNELS[payload.template] ?? []),
    ];
    const notificationIds: Array<number | null> = [];
    for (const channel of channels) {
      const result = await this.send({
        ...payload,
        channel,
        bizKey: payload.bizKey ? `${payload.bizKey}:${channel.toLowerCase()}` : undefined,
      });
      notificationIds.push(result.notificationId);
    }
    return { queued: true, template: payload.template, channels, notificationIds };
  }

  listTemplates(): Array<{ key: NotificationTemplate; channels: NotificationChannel[] }> {
    return [
      { key: 'GROUP_ALMOST_READY', channels: ['WECHAT_SUBSCRIBE', 'IN_APP'] },
      { key: 'GROUP_SUCCESS', channels: ['WECHAT_SUBSCRIBE', 'IN_APP', 'SMS'] },
      { key: 'GROUP_CANCELLED_REFUND', channels: ['WECHAT_SUBSCRIBE', 'IN_APP', 'SMS'] },
      { key: 'PAY_TIMEOUT', channels: ['WECHAT_SUBSCRIBE', 'IN_APP'] },
      { key: 'CLASS_REMINDER', channels: ['WECHAT_SUBSCRIBE', 'IN_APP', 'SMS'] },
      { key: 'REFUND_RESULT', channels: ['WECHAT_SUBSCRIBE', 'IN_APP', 'SMS'] },
      { key: 'TASK_ASSIGNED', channels: ['WECHAT_SUBSCRIBE', 'SMS', 'WECOM'] },
    ];
  }
}
