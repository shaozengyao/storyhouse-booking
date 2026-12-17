import { Injectable } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { AuditService } from '../../common/audit/audit.service';
import { DatabaseService } from '../../database/database.service';

interface ActiveAddonRow {
  id: number;
  orderId: number;
  shopId: number;
  slotId: number;
  skuId: number;
  qty: number;
  amount: number;
  paidAmount: number;
  orderStatus: string;
  orderSlotId: number;
}

/**
 * 加购容量释放（B2.7-1）：
 * - 订单状态流转（取消 / 退款 / 改期）必须在**订单事务内**调用，保证「状态变了但容量没放」不会出现；
 * - 面板/看板打开时仍保留一次兜底扫描，但两条路径共用 `active_flag = 1 → NULL` 的条件更新，
 *   谁先成功谁放容量，不会重复扣减（失败方 affectedRows=0 直接跳过）；
 * - 已收款的加购项只释放容量、不冲减 `addon_amount`（应收=实收，冲减留给 B2.7-2 分项退款），
 *   未收款的取消同时冲减应收，避免对账出现「实收 > 应收」的假差异。
 */
@Injectable()
export class AddonReleaseService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  /** 订单进入不可继续服务的状态：释放该订单所有占用中的加购项（事务内调用） */
  async releaseForOrder(runner: QueryRunner, orderId: number, reason: string): Promise<number> {
    const rows = (await runner.query(
      `SELECT a.id, a.order_id AS orderId, a.shop_id AS shopId, a.slot_id AS slotId, a.sku_id AS skuId,
              a.qty, a.amount, a.paid_amount AS paidAmount, o.status AS orderStatus,
              o.slot_id AS orderSlotId
         FROM order_addon a
         JOIN booking_order o ON o.id = a.order_id
        WHERE a.order_id = ? AND a.active_flag = 1
        FOR UPDATE`,
      [orderId],
    )) as ActiveAddonRow[];
    return this.cancelRows(runner, orderId, rows, reason);
  }

  /** 改期：只释放「不再属于当前场次」的加购项（事务内、订单 slot_id 已更新后调用） */
  async releaseSupersededForOrder(
    runner: QueryRunner,
    orderId: number,
    reason: string,
  ): Promise<number> {
    const rows = (await runner.query(
      `SELECT a.id, a.order_id AS orderId, a.shop_id AS shopId, a.slot_id AS slotId, a.sku_id AS skuId,
              a.qty, a.amount, a.paid_amount AS paidAmount, o.status AS orderStatus,
              o.slot_id AS orderSlotId
         FROM order_addon a
         JOIN booking_order o ON o.id = a.order_id
        WHERE a.order_id = ? AND a.active_flag = 1 AND o.slot_id <> a.slot_id
        FOR UPDATE`,
      [orderId],
    )) as ActiveAddonRow[];
    return this.cancelRows(runner, orderId, rows, reason);
  }

  /**
   * 兜底扫描（面板/看板打开时）：订单已取消/已退款，或订单改期后遗留的旧场次加购项。
   * 正常情况下订单事务已释放，这里只兜历史数据与异常中断，不会重复释放。
   */
  async releaseLazily(orderId: number): Promise<number> {
    const rows = await this.db.query<ActiveAddonRow>(
      `SELECT a.id, a.order_id AS orderId, a.shop_id AS shopId, a.slot_id AS slotId, a.sku_id AS skuId,
              a.qty, a.amount, a.paid_amount AS paidAmount, o.status AS orderStatus,
              o.slot_id AS orderSlotId
         FROM order_addon a
         JOIN booking_order o ON o.id = a.order_id
        WHERE a.order_id = ? AND a.active_flag = 1
          AND (o.status IN ('CANCELLED','REFUNDED') OR o.slot_id <> a.slot_id)`,
      [orderId],
    );
    if (!rows.length) {
      return 0;
    }
    const released = await this.db.transaction((runner) =>
      this.cancelRows(runner, orderId, rows, null),
    );
    return released;
  }

  /**
   * B2.7-3 线上预订过期清扫：开场仍未到店/未确认的 RESERVED 自动取消并释放容量。
   * 未收款，不生成退款单；按 active_flag 条件更新保证与订单事务互斥、不重复扣减。
   */
  async expireOnlineReservations(now: string, limit = 200): Promise<number> {
    const rows = await this.db.query<ActiveAddonRow>(
      `SELECT a.id, a.order_id AS orderId, a.shop_id AS shopId, a.slot_id AS slotId, a.sku_id AS skuId,
              a.qty, a.amount, a.paid_amount AS paidAmount, o.status AS orderStatus,
              o.slot_id AS orderSlotId
         FROM order_addon a
         JOIN booking_order o ON o.id = a.order_id
        WHERE a.status = 'RESERVED' AND a.active_flag = 1
          AND a.reserve_expire_at IS NOT NULL AND a.reserve_expire_at <= ?
        ORDER BY a.id
        LIMIT ?`,
      [now, limit],
    );
    if (!rows.length) {
      return 0;
    }
    return this.db.transaction((runner) =>
      this.cancelRows(runner, 0, rows, '预订超时未到店，已自动释放', 'RESERVED_TIMEOUT'),
    );
  }

  /** 统一取消 + 放容量 + 冲应收；`reason` 为空表示兜底扫描（按订单状态给默认文案） */
  private async cancelRows(
    runner: QueryRunner,
    orderId: number,
    rows: ActiveAddonRow[],
    reason: string | null,
    releaseCause?: 'RESERVED_TIMEOUT',
  ): Promise<number> {
    let released = 0;
    for (const row of rows) {
      const cancelledByOrder = ['CANCELLED', 'REFUNDED'].includes(String(row.orderStatus));
      const finalReason =
        reason ??
        (cancelledByOrder ? '订单已取消，加购项自动释放' : '订单已改期，加购项需到店重新加购');
      const updated = (await runner.query(
        `UPDATE order_addon
            SET status = 'CANCELLED', active_flag = NULL, cancel_reason = ?
          WHERE id = ? AND active_flag = 1`,
        [finalReason, row.id],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        // 已被订单事务/另一次扫描释放，跳过，避免重复扣减
        continue;
      }
      await runner.query(
        `UPDATE addon_slot_capacity SET sold = GREATEST(sold - ?, 0)
          WHERE slot_id = ? AND sku_id = ?`,
        [Number(row.qty), Number(row.slotId), Number(row.skuId)],
      );
      const sku = (await runner.query(
        'SELECT resource_type AS resourceType FROM addon_sku WHERE id = ?',
        [Number(row.skuId)],
      )) as Array<{ resourceType: string | null }>;
      if (sku[0]?.resourceType) {
        await runner.query(
          `UPDATE addon_resource_capacity SET sold = GREATEST(sold - ?, 0)
            WHERE slot_id = ? AND resource_type = ?`,
          [Number(row.qty), Number(row.slotId), sku[0].resourceType],
        );
      }
      // 未收款的取消才冲减应收；已收款的等 B2.7-2 分项退款
      if (Number(row.paidAmount) === 0) {
        await runner.query(
          'UPDATE booking_order SET addon_amount = GREATEST(addon_amount - ?, 0) WHERE id = ?',
          [Number(row.amount), Number(row.orderId ?? orderId)],
        );
      }
      released += 1;
      await this.audit.write({
        shopId: Number(row.shopId),
        action: 'ADDON_STATUS_CHANGE',
        objectType: 'order_addon',
        objectId: Number(row.id),
        reason: finalReason,
        before: { status: 'ACTIVE' },
        after: {
          status: 'CANCELLED',
          releaseCause: releaseCause ?? (cancelledByOrder ? 'ORDER' : 'RESCHEDULE'),
          capacityReleased: Number(row.qty),
        },
        appSource: 'SYSTEM',
      });
    }
    return released;
  }
}
