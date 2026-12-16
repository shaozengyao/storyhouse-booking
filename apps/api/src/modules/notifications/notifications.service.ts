import { createHash } from 'crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { toIso, todayLocal } from '../../common/utils/datetime';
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
  | 'REFUND_RESULT_B25'
  | 'REFUND_REQUESTED'
  | 'TASK_ASSIGNED'
  | 'WEEKLY_REPORT'
  | 'FAVORITE_NEW_SLOT'
  | 'NPC_GAP_INVITE'
  | 'NPC_GAP_ALERT'
  | 'CHARACTER_ASSIGNED';

/** PRD §7.5 通知场景码：落 notification_record.scene_code（D-27） */
export const SCENE_CODES: Record<NotificationTemplate, string> = {
  GROUP_ALMOST_READY: 'N-02',
  PAY_TIMEOUT: 'N-03',
  GROUP_SUCCESS: 'N-04',
  CLASS_REMINDER: 'N-05',
  GROUP_CANCELLED_REFUND: 'N-06',
  REFUND_RESULT: 'N-07',
  /** B2.5 C-03/C-04 退款结果（玩家）：B2.6-2b 起改用 N-23，N-20 让位给角色确认 */
  REFUND_RESULT_B25: 'N-23',
  /** B2.5 C-04 玩家退款申请（门店待办） */
  REFUND_REQUESTED: 'N-19',
  TASK_ASSIGNED: 'N-11',
  WEEKLY_REPORT: 'N-16',
  /** B2.5 C-11 关注门店新场次（站内） */
  FAVORITE_NEW_SLOT: 'N-18',
  /** B2.5 ⑤ NPC 缺口补位邀请（员工站内） */
  NPC_GAP_INVITE: 'N-21',
  /** B2.5 ⑤ 开场前 2h 缺口汇总（店长站内） */
  NPC_GAP_ALERT: 'N-22',
  /** B2.6-2b 开场前 24h 角色已定（玩家站内） */
  CHARACTER_ASSIGNED: 'N-20',
};

/** 关键节点（成局/流局/开场提醒/退款结果）订阅消息失败时补站内 + 短信兜底（D-11） */
const FALLBACK_CHANNELS: Partial<Record<NotificationTemplate, NotificationChannel[]>> = {
  GROUP_SUCCESS: ['IN_APP', 'SMS'],
  GROUP_CANCELLED_REFUND: ['IN_APP', 'SMS'],
  CLASS_REMINDER: ['IN_APP', 'SMS'],
  REFUND_RESULT: ['IN_APP', 'SMS'],
  REFUND_RESULT_B25: ['IN_APP', 'SMS'],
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
  /** 接收者主键；玩家必须传 wx_user.id，员工传 staff.id（DBA P1-06） */
  receiverId?: number;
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

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async send(payload: NotificationPayload): Promise<{
    queued: boolean;
    template: NotificationTemplate;
    notificationId: number | null;
    /** 真实通道未接入时明确告知，不返回 SENT */
    deliveryStatus: 'MOCK_SENT' | 'EXTERNAL_BLOCKED' | 'PENDING';
    externalBlocked: boolean;
  }> {
    const channel = payload.channel ?? 'IN_APP';
    const provider: NotificationProvider = payload.provider ?? 'MOCK';
    const status = provider === 'MOCK' ? 'MOCK_SENT' : 'PENDING';
    const externalBlocked = provider === 'MOCK' && channel === 'WECHAT_SUBSCRIBE';
    const audience =
      payload.template === 'TASK_ASSIGNED' ||
      payload.template === 'REFUND_REQUESTED' ||
      payload.template === 'NPC_GAP_INVITE'
        ? 'STAFF'
        : payload.template === 'WEEKLY_REPORT' || payload.template === 'NPC_GAP_ALERT'
          ? 'SHOP'
          : 'PLAYER';
    const receiverType =
      payload.receiverType ?? (audience === 'STAFF' ? 'STAFF' : 'WX_USER');
    const receiverId = Number(payload.receiverId ?? payload.userId ?? 0);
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
              phone_masked, shop_id, order_id, slot_id, task_id, biz_key, dedup_key, status,
              fail_code, sent_at, payload)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            externalBlocked ? 'EXTERNAL_BLOCKED' : null,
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
        mock: provider === 'MOCK',
        channel,
        template: payload.template,
        shopId: payload.shopId ?? null,
        userId: payload.userId ?? null,
        data: payload.data,
      }),
    );
    return {
      queued: true,
      template: payload.template,
      notificationId,
      deliveryStatus: externalBlocked ? 'EXTERNAL_BLOCKED' : status,
      externalBlocked,
    };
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
      { key: 'REFUND_RESULT_B25', channels: ['IN_APP', 'SMS'] },
      { key: 'REFUND_REQUESTED', channels: ['IN_APP'] },
      { key: 'TASK_ASSIGNED', channels: ['WECHAT_SUBSCRIBE', 'SMS', 'WECOM'] },
      { key: 'WEEKLY_REPORT', channels: ['IN_APP', 'WECHAT_SUBSCRIBE', 'WECOM'] },
      { key: 'FAVORITE_NEW_SLOT', channels: ['IN_APP'] },
      { key: 'NPC_GAP_INVITE', channels: ['IN_APP'] },
      { key: 'NPC_GAP_ALERT', channels: ['IN_APP'] },
      { key: 'CHARACTER_ASSIGNED', channels: ['IN_APP'] },
    ];
  }

  /**
   * 玩家站内信收件人统一解析（与 N-04 同口径）：
   * 优先 booking_order.wx_user_id → WX_USER；无微信身份才退回 user_account.id。
   * 退款结果 N-23 曾直接用 user_account.id，导致玩家消息中心按 wx_user.id 查不到。
   */
  async resolvePlayerReceiver(
    orderId: number,
    fallback: { userId?: number | null; phone?: string | null } = {},
  ): Promise<{
    receiverType: 'WX_USER' | 'USER_ACCOUNT';
    receiverId: number;
    phone?: string;
  }> {
    let wxUserId: number | null = null;
    let userId: number | null = fallback.userId ?? null;
    let contactPhone: string | null = fallback.phone ?? null;
    if (this.db.enabled) {
      const row = await this.db.queryOne<Record<string, unknown>>(
        `SELECT wx_user_id AS wxUserId, user_id AS userId, contact_phone AS contactPhone
           FROM booking_order WHERE id = ?`,
        [orderId],
      );
      if (row) {
        wxUserId = row.wxUserId === null || row.wxUserId === undefined ? null : Number(row.wxUserId);
        userId = row.userId === null || row.userId === undefined ? userId : Number(row.userId);
        contactPhone = (row.contactPhone as string | null) ?? contactPhone;
      }
    }
    return {
      receiverType: wxUserId ? 'WX_USER' : 'USER_ACCOUNT',
      receiverId: Number(wxUserId ?? userId ?? 0),
      phone: contactPhone ?? undefined,
    };
  }

  // ------------------------------------------------------------ B1-2 玩家消息中心（PL-17）

  /** 单一未读数接口：tabBar 红点、「我的」徽标、PL-17 分组数字都只读这个值 */
  async miniUnreadCount(
    user: AuthUser,
  ): Promise<{ count: number; groups: Record<string, number> }> {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!this.db.enabled || !wxUserId) {
      return { count: 0, groups: { GROUP: 0, ORDER: 0, REFUND: 0, CAST: 0, SYSTEM: 0 } };
    }
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN scene_code IN ('N-02','N-03') THEN 1 ELSE 0 END) AS groupCount,
              SUM(CASE WHEN scene_code IN ('N-04','N-05','N-11') THEN 1 ELSE 0 END) AS orderCount,
              SUM(CASE WHEN scene_code IN ('N-06','N-07','N-23') THEN 1 ELSE 0 END) AS refundCount,
              SUM(CASE WHEN scene_code = 'N-20' THEN 1 ELSE 0 END) AS castCount,
              SUM(CASE WHEN scene_code NOT IN ('N-02','N-03','N-04','N-05','N-06','N-07','N-11','N-18','N-19','N-20','N-23')
                        THEN 1 ELSE 0 END) AS systemCount
        FROM notification_record
        WHERE channel = 'INBOX' AND receiver_type = 'WX_USER' AND receiver_id = ?
          AND read_at IS NULL AND status NOT IN ('CANCELLED','FAILED')`,
      [wxUserId],
    );
    return {
      count: Number(row?.total ?? 0),
      groups: {
        GROUP: Number(row?.groupCount ?? 0),
        ORDER: Number(row?.orderCount ?? 0),
        REFUND: Number(row?.refundCount ?? 0),
        CAST: Number(row?.castCount ?? 0),
        SYSTEM: Number(row?.systemCount ?? 0),
      },
    };
  }

  async miniMessages(
    user: AuthUser,
    options: { group?: string; cursor?: number; limit?: number },
  ): Promise<{ list: Array<Record<string, unknown>>; nextCursor: number | null }> {
    const wxUserId = Number(user.wxUserId ?? 0);
    const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 50);
    if (!this.db.enabled || !wxUserId) {
      return { list: [], nextCursor: null };
    }
    const group = (options.group ?? 'ALL').toUpperCase();
    const where = [
      "channel = 'INBOX'",
      "receiver_type = 'WX_USER'",
      'receiver_id = ?',
      "status NOT IN ('CANCELLED','FAILED')",
    ];
    const params: unknown[] = [wxUserId];
    const scenes = MESSAGE_SCENES[group];
    if (scenes) {
      where.push(`scene_code IN (${scenes.map(() => '?').join(',')})`);
      params.push(...scenes);
    }
    if (options.cursor) {
      where.push('id < ?');
      params.push(Number(options.cursor));
    }
    params.push(limit);

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT id, scene_code AS sceneCode, order_id AS orderId, slot_id AS slotId,
              status, read_at AS readAt, created_at AS createdAt, payload
         FROM notification_record
        WHERE ${where.join(' AND ')}
        ORDER BY id DESC LIMIT ?`,
      params,
    );

    return {
      list: rows.map((row) => this.buildMessage(row)),
      nextCursor: rows.length === limit ? Number(rows[rows.length - 1].id) : null,
    };
  }

  async miniMarkRead(user: AuthUser, messageId: number): Promise<{ id: number; readAt: string }> {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new NotFoundException({ code: 40400, message: '没有找到你的消息' });
    }
    const result = await this.db.execute(
      `UPDATE notification_record
          SET read_at = COALESCE(read_at, NOW()), status = 'READ'
        WHERE id = ? AND channel = 'INBOX' AND receiver_type = 'WX_USER' AND receiver_id = ?`,
      [messageId, wxUserId],
    );
    if (Number(result.affectedRows ?? 0) === 0) {
      throw new NotFoundException({ code: 40400, message: '没有找到你的消息' });
    }
    const row = await this.db.queryOne<{ readAt: string }>(
      'SELECT read_at AS readAt FROM notification_record WHERE id = ?',
      [messageId],
    );
    return { id: messageId, readAt: toIso(row?.readAt ?? '') ?? '' };
  }

  async miniMarkAllRead(user: AuthUser): Promise<{ updated: number }> {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      return { updated: 0 };
    }
    const result = await this.db.execute(
      `UPDATE notification_record
          SET read_at = COALESCE(read_at, NOW()), status = 'READ'
        WHERE channel = 'INBOX' AND receiver_type = 'WX_USER' AND receiver_id = ?
          AND read_at IS NULL AND status NOT IN ('CANCELLED','FAILED')`,
      [wxUserId],
    );
    return { updated: Number(result.affectedRows ?? 0) };
  }

  // ------------------------------------------------------------ B1-2 门店拼场提醒回执（PS-10）

  /** 提醒状态三态由服务端聚合（未提醒 / 已提醒 / 玩家已读），前端不猜测 */
  async slotReminderStates(
    user: AuthUser,
    shopId: string,
    slotIds: number[],
  ): Promise<Record<string, SlotReminderState>> {
    assertShopAccess(user, shopId);
    const ids = slotIds.filter((id) => Number.isFinite(id) && id > 0).slice(0, 100);
    if (!ids.length) {
      return {};
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT slot_id AS slotId, id, biz_key AS bizKey, scene_code AS sceneCode,
              read_at AS readAt, created_at AS createdAt
         FROM notification_record
        WHERE channel = 'INBOX' AND audience = 'PLAYER'
          AND slot_id IN (${ids.map(() => '?').join(',')})
        ORDER BY id DESC`,
      ids,
    );

    const states: Record<string, SlotReminderState> = {};
    for (const slotId of ids) {
      const slotRows = rows.filter((row) => Number(row.slotId) === slotId);
      if (!slotRows.length) {
        states[String(slotId)] = { state: 'UNREMINDED', lastAt: null, source: null, sceneCode: null, remindAgainAt: null };
        continue;
      }
      const latest = slotRows[0];
      const latestBatch = slotRows.filter(
        (row) => String(row.bizKey ?? '').split(':').slice(0, 4).join(':') ===
          String(latest.bizKey ?? '').split(':').slice(0, 4).join(':'),
      );
      const read = latestBatch.some((row) => row.readAt);
      const source = String(latest.bizKey ?? '').includes(':manual:') ? 'MANUAL' : 'AUTO';
      const lastManual = slotRows.find((row) => String(row.bizKey ?? '').includes(':manual:'));
      const lastManualMs = lastManual ? toMs(lastManual.createdAt) : null;
      const remindAgainAt = lastManualMs
        ? new Date(lastManualMs + 30 * 60 * 1000).toISOString()
        : null;
      states[String(slotId)] = {
        state: read ? 'READ' : 'REMINDED',
        lastAt: toIso(latest.createdAt as string),
        source,
        sceneCode: String(latest.sceneCode),
        remindAgainAt,
      };
    }
    return states;
  }

  async slotReminderLogs(
    user: AuthUser,
    slotId: number,
  ): Promise<Array<Record<string, unknown>>> {
    const slot = await this.db.queryOne<{ shopId: number }>(
      'SELECT shop_id AS shopId FROM slot WHERE id = ?',
      [slotId],
    );
    if (!slot) {
      throw new NotFoundException({ code: 40400, message: '场次不存在' });
    }
    assertShopAccess(user, String(slot.shopId));
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT id, scene_code AS sceneCode, biz_key AS bizKey, status, sent_at AS sentAt,
              read_at AS readAt, created_at AS createdAt
         FROM notification_record
        WHERE channel = 'INBOX' AND audience = 'PLAYER' AND slot_id = ?
        ORDER BY id DESC LIMIT 20`,
      [slotId],
    );
    return rows.map((row) => ({
      id: String(row.id),
      sceneCode: String(row.sceneCode),
      source: String(row.bizKey ?? '').includes(':manual:') ? 'MANUAL' : 'AUTO',
      sentAt: toIso(row.sentAt as string),
      readAt: toIso(row.readAt as string),
      createdAt: toIso(row.createdAt as string),
    }));
  }

  /** 手动提醒：30 分钟幂等，写站内消息 + 审计；不影响交易主流程 */
  async remindSlot(user: AuthUser, slotId: number, ip?: string | null) {
    const slot = await this.db.queryOne<{
      id: number;
      shopId: number;
      status: string;
      startAt: string;
      groupDeadline: string | null;
      minPlayers: number;
      soldSeats: number;
      themeName: string;
      roomName: string;
    }>(
      `SELECT s.id, s.shop_id AS shopId, s.status, s.start_at AS startAt,
              s.group_deadline AS groupDeadline, s.min_players AS minPlayers,
              s.sold_seats AS soldSeats, t.name AS themeName, r.name AS roomName
         FROM slot s JOIN theme t ON t.id = s.theme_id JOIN room r ON r.id = s.room_id
        WHERE s.id = ?`,
      [slotId],
    );
    if (!slot) {
      throw new NotFoundException({ code: 40400, message: '场次不存在' });
    }
    assertShopAccess(user, String(slot.shopId));
    if (!user.roles.some((role) => [Role.SHOP_MANAGER, Role.FRONT_DESK].includes(role))) {
      throw new ForbiddenException({ code: 40300, message: '当前角色不能发送拼场提醒' });
    }
    if (!['PUBLISHED', 'LOCKED'].includes(String(slot.status))) {
      throw new UnprocessableEntityException({ code: 42200, message: '该场次已不可提醒' });
    }
    const nowMs = Date.now();
    const deadlineMs = toMs(slot.groupDeadline ?? slot.startAt);
    if (deadlineMs !== null && deadlineMs <= nowMs) {
      throw new UnprocessableEntityException({ code: 42200, message: '拼场已截止，无法提醒' });
    }

    const lastManual = await this.db.queryOne<{ createdAt: string }>(
      `SELECT created_at AS createdAt FROM notification_record
        WHERE channel = 'INBOX' AND slot_id = ? AND biz_key LIKE '%:manual:%'
        ORDER BY id DESC LIMIT 1`,
      [slotId],
    );
    if (lastManual) {
      const lastMs = toMs(lastManual.createdAt);
      const remainMs = lastMs === null ? 0 : lastMs + 30 * 60 * 1000 - nowMs;
      if (remainMs > 0) {
        throw new ConflictException({
          code: 40900,
          message: `${Math.ceil(remainMs / 60000)} 分钟后方可再次提醒`,
        });
      }
    }

    const orders = await this.db.query<Record<string, unknown>>(
      `SELECT o.id AS orderId, o.wx_user_id AS wxUserId, o.user_id AS userId,
              o.contact_phone AS contactPhone
         FROM booking_order o
        WHERE o.slot_id = ? AND o.paid_amount > 0
          AND o.status IN ('PENDING_GROUP','CONFIRMED','CHECKED_IN')`,
      [slotId],
    );
    const diff = Math.max(0, Number(slot.minPlayers) - Number(slot.soldSeats));
    const nearDeadline = deadlineMs !== null && deadlineMs - nowMs <= 30 * 60 * 1000;
    const template: NotificationTemplate = nearDeadline ? 'PAY_TIMEOUT' : 'GROUP_ALMOST_READY';
    const bucket = Math.floor(nowMs / (30 * 60 * 1000));
    const data = {
      slotId,
      diff,
      themeName: String(slot.themeName),
      roomName: String(slot.roomName),
      startAt: toIso(slot.startAt) ?? '',
      groupDeadline: toIso(slot.groupDeadline) ?? '',
    };

    let sent = 0;
    for (const order of orders) {
      const wxUserId = Number(order.wxUserId ?? 0);
      if (!wxUserId) {
        continue;
      }
      const result = await this.send({
        template,
        channel: 'IN_APP',
        shopId: Number(slot.shopId),
        receiverType: 'WX_USER',
        receiverId: wxUserId,
        phone: order.contactPhone ? String(order.contactPhone) : undefined,
        orderId: Number(order.orderId),
        slotId,
        bizKey: `slot:${slotId}:manual:${bucket}:${order.orderId}`,
        data,
      });
      if (result.notificationId) {
        sent += 1;
      }
    }

    await this.audit.write({
      shopId: Number(slot.shopId),
      actor: user,
      action: 'SLOT_REMIND_MANUAL',
      objectType: 'slot',
      objectId: slotId,
      reason: `拼场手动提醒：还差 ${diff} 人`,
      after: { sent, diff, sceneCode: SCENE_CODES[template] },
      ip: ip ?? null,
    });

    return {
      slotId: String(slotId),
      sent,
      diff,
      sceneCode: SCENE_CODES[template],
      state: 'REMINDED' as const,
      remindAgainAt: new Date(nowMs + 30 * 60 * 1000).toISOString(),
    };
  }

  /** 截止前 2h / 30min 自动提醒（N-02 / N-03），按 bizKey 幂等，扫描重复不新增 */
  async scanGroupReminders(): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    const slots = await this.db.query<Record<string, unknown>>(
      `SELECT s.id AS slotId, s.shop_id AS shopId, s.min_players AS minPlayers,
              s.sold_seats AS soldSeats, s.start_at AS startAt, s.group_deadline AS groupDeadline,
              t.name AS themeName, r.name AS roomName
         FROM slot s JOIN theme t ON t.id = s.theme_id JOIN room r ON r.id = s.room_id
        WHERE s.status IN ('PUBLISHED','LOCKED') AND s.group_deadline IS NOT NULL
          AND s.group_deadline > NOW()
          AND s.group_deadline <= DATE_ADD(NOW(), INTERVAL 2 HOUR)
          AND s.sold_seats < s.min_players
        ORDER BY s.group_deadline LIMIT 100`,
    );

    let sent = 0;
    for (const slot of slots) {
      const slotId = Number(slot.slotId);
      const diff = Math.max(0, Number(slot.minPlayers) - Number(slot.soldSeats));
      const deadlineMs = toMs(slot.groupDeadline);
      const nearDeadline = deadlineMs !== null && deadlineMs - Date.now() <= 30 * 60 * 1000;
      const template: NotificationTemplate = nearDeadline ? 'PAY_TIMEOUT' : 'GROUP_ALMOST_READY';
      const sceneCode = SCENE_CODES[template];

      const orders = await this.db.query<Record<string, unknown>>(
        `SELECT o.id AS orderId, o.wx_user_id AS wxUserId, o.contact_phone AS contactPhone
           FROM booking_order o
          WHERE o.slot_id = ? AND o.paid_amount > 0
            AND o.status IN ('PENDING_GROUP','CONFIRMED','CHECKED_IN')`,
        [slotId],
      );
      for (const order of orders) {
        const wxUserId = Number(order.wxUserId ?? 0);
        if (!wxUserId) {
          continue;
        }
        await this.send({
          template,
          channel: 'IN_APP',
          shopId: Number(slot.shopId),
          receiverType: 'WX_USER',
          receiverId: wxUserId,
          phone: order.contactPhone ? String(order.contactPhone) : undefined,
          orderId: Number(order.orderId),
          slotId,
          bizKey: `slot:${slotId}:auto:${sceneCode}:${order.orderId}`,
          data: {
            slotId,
            diff,
            themeName: String(slot.themeName),
            roomName: String(slot.roomName),
            startAt: toIso(slot.startAt as string) ?? '',
            groupDeadline: toIso(slot.groupDeadline as string) ?? '',
          },
        });
        sent += 1;
      }
    }
    return sent;
  }

  /**
   * N-18 关注门店新场次（B2.5 C-11）：
   * 每日 10:00 扫描「近 24h 新建 + 未来 7 天开场 + 仍有位」的场次，只发站内信；
   * bizKey = fav:<wxUserId>:<slotId> 保证同一场次重复扫描不重复生成；
   * 频控：同一玩家同一门店每日最多 1 条（不推送营销）。
   */
  async scanFavoriteNewSlots(): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    const slots = await this.db.query<Record<string, unknown>>(
      `SELECT f.wx_user_id AS wxUserId, f.shop_id AS shopId, s.id AS slotId,
              s.start_at AS startAt, s.min_players AS minPlayers, s.sold_seats AS soldSeats,
              t.name AS themeName, r.name AS roomName, sh.name AS shopName
         FROM customer_favorite f
         JOIN slot s ON s.shop_id = f.shop_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         JOIN shop sh ON sh.id = s.shop_id
        WHERE f.target_type = 'SHOP' AND f.removed_at IS NULL AND sh.status = 'ACTIVE'
          AND s.status IN ('PUBLISHED','LOCKED') AND s.mini_visible = 1
          AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED'
          AND s.start_at > NOW() AND s.start_at <= DATE_ADD(NOW(), INTERVAL 7 DAY)
          AND s.created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY)
          AND s.sold_seats < s.max_players
        ORDER BY s.start_at, f.wx_user_id LIMIT 200`,
    );
    if (!slots.length) {
      return 0;
    }

    // 当日已发过的（玩家, 门店）组合不再发送，避免关注多家场次时刷屏
    const sentToday = await this.db.query<{ wxUserId: number; shopId: number }>(
      `SELECT receiver_id AS wxUserId, shop_id AS shopId FROM notification_record
        WHERE channel = 'INBOX' AND scene_code = 'N-18' AND status NOT IN ('CANCELLED','FAILED')
          AND shop_id IS NOT NULL AND created_at >= ?`,
      [`${todayLocal()} 00:00:00`],
    );
    const capped = new Set(sentToday.map((row) => `${Number(row.wxUserId)}:${Number(row.shopId)}`));

    let sent = 0;
    for (const slot of slots) {
      const wxUserId = Number(slot.wxUserId);
      const shopId = Number(slot.shopId);
      const capKey = `${wxUserId}:${shopId}`;
      if (capped.has(capKey)) {
        continue;
      }
      await this.send({
        template: 'FAVORITE_NEW_SLOT',
        channel: 'IN_APP',
        shopId,
        receiverType: 'WX_USER',
        receiverId: wxUserId,
        slotId: Number(slot.slotId),
        bizKey: `fav:${wxUserId}:${slot.slotId}`,
        data: {
          slotId: Number(slot.slotId),
          diff: Math.max(0, Number(slot.minPlayers) - Number(slot.soldSeats)),
          shopName: String(slot.shopName),
          themeName: String(slot.themeName),
          roomName: String(slot.roomName),
          startAt: toIso(slot.startAt as string) ?? '',
        },
      });
      capped.add(capKey);
      sent += 1;
    }
    return sent;
  }

  /**
   * N-20 角色确认（B2.6-2b）：开场前 24h ± 30min 扫描。
   * - 只对仍生效（active_flag=1）的分配发「你的角色已定」；
   * - 从未分配过的订单发「由主持安排」兜底；已释放/已拒绝的订单不发；
   * - 场次/订单取消或退款不发；bizKey=N-20:<orderId>，重复扫描只落一条；
   * - 发送成功后写 slot_character_cast.notified_at，供对账与人工兜底。
   */
  async scanCharacterAssignedReminders(now: string = nowLocal(), slotId?: number): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    const slots = await this.db.query<Record<string, unknown>>(
      `SELECT s.id AS slotId, s.shop_id AS shopId, s.start_at AS startAt,
              t.name AS themeName
         FROM slot s JOIN theme t ON t.id = s.theme_id
        WHERE s.status IN ('PUBLISHED','LOCKED','CONFIRMED')
          AND s.start_at > ?
          AND s.start_at >= DATE_ADD(?, INTERVAL 1410 MINUTE)
          AND s.start_at <= DATE_ADD(?, INTERVAL 1470 MINUTE)
          ${slotId ? 'AND s.id = ?' : ''}
        ORDER BY s.start_at, s.id LIMIT 100`,
      slotId ? [now, now, now, slotId] : [now, now, now],
    );
    let sent = 0;
    for (const slot of slots) {
      const orders = await this.db.query<Record<string, unknown>>(
        `SELECT o.id AS orderId, o.wx_user_id AS wxUserId, o.user_id AS userId,
                o.contact_phone AS contactPhone,
                k.id AS castId, k.character_id AS characterId,
                c.name AS characterName, c.archetype AS characterArchetype,
                (SELECT COUNT(*) FROM slot_character_cast h WHERE h.order_id = o.id) AS castHistory,
                (SELECT COUNT(*) FROM notification_record n
                  WHERE n.order_id = o.id AND n.scene_code = 'N-20') AS notified
           FROM booking_order o
           LEFT JOIN slot_character_cast k ON k.order_id = o.id AND k.active_flag = 1
           LEFT JOIN theme_character c ON c.id = k.character_id
          WHERE o.slot_id = ? AND o.status IN ('PENDING_PAY','PENDING_GROUP','CONFIRMED')
          ORDER BY o.id`,
        [Number(slot.slotId)],
      );
      for (const order of orders) {
        if (Number(order.notified ?? 0) > 0) {
          continue;
        }
        const hasActiveCast = Boolean(order.castId);
        // 释放/拒绝后不再发：有历史但当前没有生效角色
        if (!hasActiveCast && Number(order.castHistory ?? 0) > 0) {
          continue;
        }
        const result = await this.send({
          template: 'CHARACTER_ASSIGNED',
          channel: 'IN_APP',
          shopId: Number(slot.shopId),
          receiverType: order.wxUserId ? 'WX_USER' : 'USER_ACCOUNT',
          receiverId: Number(order.wxUserId ?? order.userId ?? 0),
          phone: order.contactPhone ? String(order.contactPhone) : undefined,
          orderId: Number(order.orderId),
          slotId: Number(slot.slotId),
          bizKey: `N-20:${order.orderId}`,
          data: hasActiveCast
            ? {
                variant: 'ASSIGNED',
                orderId: Number(order.orderId),
                themeName: String(slot.themeName ?? ''),
                startAt: toIso(slot.startAt as string) ?? '',
                characterId: Number(order.characterId),
                characterName: String(order.characterName ?? ''),
                archetype: String(order.characterArchetype ?? ''),
              }
            : {
                variant: 'UNASSIGNED',
                orderId: Number(order.orderId),
                themeName: String(slot.themeName ?? ''),
                startAt: toIso(slot.startAt as string) ?? '',
              },
        });
        if (!result.notificationId) {
          continue;
        }
        sent += 1;
        if (hasActiveCast) {
          await this.db
            .execute(
              `UPDATE slot_character_cast
                  SET notified_at = COALESCE(notified_at, NOW(3))
                WHERE id = ? AND active_flag = 1`,
              [Number(order.castId)],
            )
            .catch(() => undefined);
        }
      }
    }
    return sent;
  }

  private buildMessage(row: Record<string, unknown>): Record<string, unknown> {
    const scene = String(row.sceneCode);
    const data = parsePayloadData(row.payload);
    const group = MESSAGE_GROUPS[scene] ?? 'SYSTEM';
    const themeName = String(data.themeName ?? '场次');
    const startLabel = formatMessageTime(String(data.startAt ?? ''));
    const deadlineLabel = formatMessageTime(String(data.groupDeadline ?? ''));
    const diff = Number(data.diff ?? 0);
    let title = '系统通知';
    let body = String(data.message ?? '有一则新的系统通知');
    let actionLabel = '查看';
    let actionType: 'SLOT' | 'ORDER' | 'NONE' = 'NONE';
    if (scene === 'N-02') {
      title = `还差 ${diff} 人成局`;
      body = `${themeName} ${startLabel}，${deadlineLabel} 截止`;
      actionLabel = '邀请';
      actionType = 'SLOT';
    } else if (scene === 'N-03') {
      title = '拼场即将截止';
      body = `还差 ${diff} 人，${deadlineLabel} 截止，邀请好友`;
      actionLabel = '邀请';
      actionType = 'SLOT';
    } else if (scene === 'N-04') {
      title = '已成局';
      body = `${themeName} ${startLabel}，请提前 15 分钟到店`;
      actionLabel = '查看';
      actionType = 'ORDER';
    } else if (scene === 'N-05') {
      title = '开场提醒';
      body = `${themeName} ${startLabel}，出示核销码入场`;
      actionLabel = '查看';
      actionType = 'ORDER';
    } else if (scene === 'N-06' || scene === 'N-07') {
      const amount = Number(data.amount ?? 0);
      title = scene === 'N-06' ? '已退款' : '退款进度';
      body = amount
        ? `${(amount / 100).toFixed(2)} 元已原路退回，1–3 个工作日到账`
        : `${themeName} 退款处理中`;
      actionLabel = '退款进度';
      actionType = 'ORDER';
    } else if (scene === 'N-20') {
      const characterName = String(data.characterName ?? '');
      const archetype = String(data.archetype ?? '');
      if (String(data.variant ?? 'ASSIGNED') === 'UNASSIGNED') {
        title = '角色安排提醒';
        body = `${themeName} ${startLabel}，你的角色将由主持在开场前安排，到店后凭核销码换装`;
      } else {
        title = '你的角色已定';
        body = `${themeName} ${startLabel}，你演${characterName}${
          archetype ? `（${archetype}）` : ''
        }。到店后凭核销码换装`;
      }
      actionLabel = '查看角色';
      actionType = 'ORDER';
    } else if (scene === 'N-23') {
      const status = String(data.status ?? 'PENDING');
      const amount = Number(data.amount ?? 0);
      if (status === 'SUCCESS') {
        title = '退款到账';
        body = amount
          ? `${(amount / 100).toFixed(2)} 元已原路退回，1–3 个工作日到账`
          : `${themeName} 退款已完成`;
      } else if (status === 'REJECTED') {
        title = '退款申请未通过';
        body = String(data.reason ?? '如有疑问请联系门店');
      } else if (status === 'FAILED') {
        title = '退款异常';
        body = '退款处理失败，门店会尽快联系你';
      } else {
        title = '退款进度';
        body = '门店已受理退款，正在处理中';
      }
      actionLabel = '退款进度';
      actionType = 'ORDER';
    } else if (scene === 'N-18') {
      const shopName = String(data.shopName ?? '你关注的门店');
      const diff = Number(data.diff ?? 0);
      title = `${shopName} 有新场次`;
      body = `${themeName} ${startLabel} 开场，${diff > 0 ? `还差 ${diff} 人成局` : '已成局，可预订'}`;
      actionLabel = '去看看';
      actionType = 'SLOT';
    }
    return {
      id: String(row.id),
      group,
      sceneCode: scene,
      title,
      body,
      actionLabel,
      actionType,
      orderId: row.orderId ? String(row.orderId) : null,
      slotId: row.slotId ? String(row.slotId) : null,
      read: Boolean(row.readAt),
      createdAt: toIso(row.createdAt as string),
    };
  }
}

const MESSAGE_GROUPS: Record<string, 'GROUP' | 'ORDER' | 'REFUND' | 'CAST' | 'SYSTEM'> = {
  'N-02': 'GROUP',
  'N-03': 'GROUP',
  'N-04': 'ORDER',
  'N-05': 'ORDER',
  'N-11': 'ORDER',
  'N-06': 'REFUND',
  'N-07': 'REFUND',
  'N-23': 'REFUND',
  'N-20': 'CAST',
  'N-18': 'SYSTEM',
};

const MESSAGE_SCENES: Record<string, string[] | null> = {
  ALL: null,
  GROUP: ['N-02', 'N-03'],
  ORDER: ['N-04', 'N-05', 'N-11'],
  REFUND: ['N-06', 'N-07', 'N-23'],
  CAST: ['N-20'],
  SYSTEM: ['N-18'],
};

export interface SlotReminderState {
  state: 'UNREMINDED' | 'REMINDED' | 'READ';
  lastAt: string | null;
  source: 'AUTO' | 'MANUAL' | null;
  sceneCode: string | null;
  remindAgainAt: string | null;
}

function parsePayloadData(raw: unknown): Record<string, unknown> {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object' && 'data' in parsed) {
      return ((parsed as { data?: Record<string, unknown> }).data ?? {}) as Record<string, unknown>;
    }
    return (parsed ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function toMs(value: unknown): number | null {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  const text = String(value).trim().replace(' ', 'T');
  const zoned = /[zZ]|[+-]\d{2}:?\d{2}$/.test(text) ? text : `${text}+08:00`;
  const ms = new Date(zoned).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function formatMessageTime(value: string): string {
  if (!value) {
    return '';
  }
  return value.slice(5, 16).replace('T', ' ');
}
