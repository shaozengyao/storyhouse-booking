import { Injectable, Logger } from '@nestjs/common';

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
  data: Record<string, string | number>;
}

/**
 * 通知模块边界（PRD v2 §7.5）：
 * - V2.0 只落结构化日志，不接真实订阅消息/短信；
 * - 后续替换 send() 的 provider 即可，调用方只传模板 + 业务字段；
 * - 失败不阻断主流程（与 AI 同样的降级原则）。
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  send(payload: NotificationPayload): { queued: boolean; template: NotificationTemplate } {
    this.logger.log(
      JSON.stringify({
        mock: true,
        channel: payload.channel ?? 'IN_APP',
        template: payload.template,
        shopId: payload.shopId ?? null,
        userId: payload.userId ?? null,
        data: payload.data,
      }),
    );
    return { queued: true, template: payload.template };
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
