import { ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { AuditService } from '../../common/audit/audit.service';
import type { Executor } from '../../database/sql-executor';
import {
  computeAddonRefund,
  insertAddonRefundItems,
  releaseAddonCapacity,
  settleRefundRecordSuccess,
} from '../../common/utils/refund-item';
import { DatabaseService } from '../../database/database.service';
import { planServiceWindow, reservationExpireAt, resourceCapacityFor } from './addon-plan';

interface ActiveAddonRow {
  id: number;
  slotId: number;
  skuId: number;
  skuType: string;
  skuName: string;
  qty: number;
  amount: number;
  paidAmount: number;
  refundedAmount: number;
  depositAmount: number;
  refundRuleCode: string;
  status: string;
  fulfilledAt: string | null;
  durationMin: number;
  resourceType: string | null;
  capacityPerSlot: number;
}

export interface MigrationTarget {
  slotId: number;
  startAt: string;
  endAt: string;
}

export interface MigrationCancelledItem {
  addonId: number;
  name: string;
  qty: number;
  refundAmount: number;
  ruleText: string;
  reason: string;
}

export interface MigrationPreview {
  migratable: Array<{ addonId: number; name: string; qty: number; serviceStartAt: string | null }>;
  cancelled: MigrationCancelledItem[];
  blockedReason: string | null;
}

export interface MigrationResult {
  migrated: Array<{ addonId: number; name: string; qty: number }>;
  cancelled: MigrationCancelledItem[];
  refundNo: string | null;
  refundAmount: number;
}

/**
 * B2.7-2 改期加购迁移：
 * - 新场次同 SKU / 同资源位有余量 → 迁移（改 slot_id 与服务时间窗，不重收费、不产生退款单）；
 * - 无余量或时间窗不成立 → 明确取消该加购项、释放原场次容量，并按退款规则生成分项退款；
 * - 已 IN_SERVICE / DONE 的加购项不允许改签（入口置灰 + 原因）；
 * - 原场次容量释放与新场次占用在同一事务内完成，失败即整体回滚，不静默丢项。
 */
@Injectable()
export class AddonMigrationService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  /** 改签确认页前置预览：列出可迁移项、将取消项与退款金额（AC-CP-12） */
  async previewForOrder(input: {
    orderId: number;
    fromSlotStartAt: string;
    target: MigrationTarget;
    now: string;
  }): Promise<MigrationPreview> {
    const addons = await this.loadActiveAddons(this.db, input.orderId, false);
    const blocked = this.blockedReason(addons);
    if (blocked) {
      return { migratable: [], cancelled: [], blockedReason: blocked };
    }

    const migratable: MigrationPreview['migratable'] = [];
    const cancelled: MigrationCancelledItem[] = [];
    const planned = new Map<string, number>();

    for (const addon of addons) {
      const plan = planServiceWindow({
        skuType: addon.skuType as never,
        durationMin: Number(addon.durationMin),
        slotStartAt: input.target.startAt,
        slotEndAt: input.target.endAt,
      });
      let reason = plan.ok ? '' : (plan.message ?? '新场次时间窗不足');
      if (!reason) {
        reason = await this.checkCapacity(this.db, input.target, addon, planned);
      }
      if (!reason) {
        this.reservePlanned(planned, addon);
        migratable.push({
          addonId: addon.id,
          name: addon.skuName,
          qty: addon.qty,
          serviceStartAt: plan.serviceStartAt,
        });
        continue;
      }
      const refund = computeAddonRefund({
        skuType: addon.skuType,
        ruleCode: addon.refundRuleCode,
        status: addon.status,
        paidAmount: addon.paidAmount,
        refundedAmount: addon.refundedAmount,
        slotStartAt: input.fromSlotStartAt,
        now: input.now,
        fulfilledAt: addon.fulfilledAt,
      });
      cancelled.push({
        addonId: addon.id,
        name: addon.skuName,
        qty: addon.qty,
        refundAmount: refund.amount,
        ruleText: refund.ruleText,
        reason: refund.amount > 0 ? reason : `${reason}；${refund.reason}`,
      });
    }

    return { migratable, cancelled, blockedReason: null };
  }

  /**
   * 改期事务内执行迁移。调用方必须已把订单 slot_id 更新为目标场次，
   * 且在同一事务内调用（原场次释放 / 新场次占用 / 退款单创建同进同退）。
   */
  async migrateForReschedule(
    runner: QueryRunner,
    input: {
      orderId: number;
      shopId: number;
      fromSlotId: number;
      fromSlotStartAt: string;
      target: MigrationTarget;
      now: string;
      requestSource: 'PLAYER' | 'SHOP';
      operatorId: number;
      reason: string;
    },
  ): Promise<MigrationResult> {
    const addons = await this.loadActiveAddons(runner, input.orderId, true);
    const blocked = this.blockedReason(addons);
    if (blocked) {
      throw new UnprocessableEntityException({ code: 42200, message: blocked });
    }

    const migrated: MigrationResult['migrated'] = [];
    const cancelled: MigrationCancelledItem[] = [];
    const cancelIds: number[] = [];

    for (const addon of addons) {
      const plan = planServiceWindow({
        skuType: addon.skuType as never,
        durationMin: Number(addon.durationMin),
        slotStartAt: input.target.startAt,
        slotEndAt: input.target.endAt,
      });
      let failReason = plan.ok ? '' : (plan.message ?? '新场次时间窗不足');
      if (!failReason) {
        failReason = await this.tryConsumeCapacity(runner, input.target, addon);
      }
      if (!failReason && plan.ok) {
        const updated = (await runner.query(
          `UPDATE order_addon
              SET slot_id = ?, service_start_at = ?, service_end_at = ?,
                  reserve_expire_at = CASE WHEN reserve_expire_at IS NULL THEN NULL ELSE ? END
            WHERE id = ? AND active_flag = 1`,
          [
            input.target.slotId,
            plan.serviceStartAt,
            plan.serviceEndAt,
            reservationExpireAt(input.target.startAt),
            addon.id,
          ],
        )) as { affectedRows?: number };
        if (Number(updated.affectedRows ?? 0) === 1) {
          await releaseAddonCapacity(runner, addon.slotId, addon.skuId, addon.qty);
          migrated.push({ addonId: addon.id, name: addon.skuName, qty: addon.qty });
          continue;
        }
        // 加购项已被其他操作改动：回收本次占用的目标容量后按失败处理
        await releaseAddonCapacity(runner, input.target.slotId, addon.skuId, addon.qty);
        failReason = '加购项状态已变化，无法迁移';
      }
      const refund = computeAddonRefund({
        skuType: addon.skuType,
        ruleCode: addon.refundRuleCode,
        status: addon.status,
        paidAmount: addon.paidAmount,
        refundedAmount: addon.refundedAmount,
        slotStartAt: input.fromSlotStartAt,
        now: input.now,
        fulfilledAt: addon.fulfilledAt,
      });
      cancelled.push({
        addonId: addon.id,
        name: addon.skuName,
        qty: addon.qty,
        refundAmount: refund.amount,
        ruleText: refund.ruleText,
        reason: refund.amount > 0 ? failReason : `${failReason}；${refund.reason}`,
      });
      if (refund.amount > 0) {
        cancelIds.push(addon.id);
      }
    }

    // 1) 先按原状态与时间窗生成分项（此时加购项仍是 PAID，规则才算得准）
    let refundNo: string | null = null;
    let refundAmount = 0;
    let refundId = 0;
    if (cancelIds.length) {
      refundNo = `RFA${Date.now()}${input.orderId}`.slice(0, 32);
      const inserted = (await runner.query(
        `INSERT INTO refund_record
           (order_id, refund_no, amount, reason, status, requested_by, request_source, item_mode)
         VALUES (?, ?, 1, ?, ?, ?, ?, 'ADDON')`,
        [
          input.orderId,
          refundNo,
          input.reason,
          input.requestSource === 'SHOP' ? 'PENDING' : 'REQUESTED',
          input.operatorId,
          input.requestSource,
        ],
      )) as { insertId?: number };
      refundId = Number(inserted.insertId ?? 0);
      refundAmount = await insertAddonRefundItems(runner, {
        refundId,
        orderId: input.orderId,
        addonIds: cancelIds,
        now: input.now,
        itemStatus: input.requestSource === 'SHOP' ? 'APPROVED' : 'REQUESTED',
        slotStartAt: input.fromSlotStartAt,
      });
    }

    // 2) 取消加购项（无 DELETE）并释放原场次容量。
    //    ISS-01：可退 >0 用 RESCHEDULE_NO_CAPACITY；可退 =0 用 ZERO_REFUND，且 0 元不建退款单。
    for (const item of cancelled) {
      const addon = addons.find((row) => row.id === item.addonId);
      if (!addon) continue;
      const cancelReason =
        item.refundAmount > 0 ? 'RESCHEDULE_NO_CAPACITY' : 'RESCHEDULE_NO_CAPACITY_ZERO_REFUND';
      const updated = (await runner.query(
        `UPDATE order_addon
            SET status = 'CANCELLED', active_flag = NULL, cancel_reason = ?
          WHERE id = ? AND active_flag = 1`,
        [cancelReason, addon.id],
      )) as { affectedRows?: number };
      // 同一 order_addon 只取消一次：已 active_flag=NULL 的行不再参与迁移或二次退款
      if (Number(updated.affectedRows ?? 0) !== 1) {
        continue;
      }
      await releaseAddonCapacity(runner, addon.slotId, addon.skuId, addon.qty);
      if (Number(addon.paidAmount) === 0) {
        await runner.query(
          'UPDATE booking_order SET addon_amount = GREATEST(addon_amount - ?, 0) WHERE id = ?',
          [Number(addon.amount), input.orderId],
        );
      }
      await this.audit.write({
        shopId: input.shopId,
        action: 'ADDON_STATUS_CHANGE',
        objectType: 'order_addon',
        objectId: addon.id,
        reason: item.reason,
        before: { status: addon.status },
        after: {
          status: 'CANCELLED',
          releaseCause: 'RESCHEDULE',
          refundAmount: item.refundAmount,
          migrated: false,
        },
        appSource: 'SYSTEM',
      });
    }

    // 3) 门店改签：立即执行退款；玩家改签：退款单留在队列待门店审批
    if (refundId && input.requestSource === 'SHOP' && refundAmount > 0) {
      await settleRefundRecordSuccess(
        runner,
        { releaseSeats: async () => undefined },
        {
          refundId,
          orderId: input.orderId,
          now: input.now,
          cancelReason: input.reason,
          cancelBy: 'SHOP',
          approvedBy: input.operatorId,
        },
      );
    }
    if (refundId && input.requestSource === 'PLAYER') {
      await runner.query(
        `UPDATE booking_order SET refund_status = 'PENDING' WHERE id = ? AND status <> 'REFUNDED'`,
        [input.orderId],
      );
    }

    return { migrated, cancelled, refundNo, refundAmount };
  }

  private blockedReason(addons: ActiveAddonRow[]): string | null {
    const inService = addons.find((addon) => ['IN_SERVICE', 'DONE'].includes(addon.status));
    if (inService) {
      return `「${inService.skuName}」已开始服务或已完成，无法改签，请联系门店处理`;
    }
    return null;
  }

  private async loadActiveAddons(
    exec: Executor,
    orderId: number,
    lock: boolean,
  ): Promise<ActiveAddonRow[]> {
    const rows = (await exec.query(
      `SELECT a.id, a.slot_id AS slotId, a.sku_id AS skuId, a.sku_type AS skuType,
              a.sku_name AS skuName, a.qty, a.amount, a.paid_amount AS paidAmount,
              a.refunded_amount AS refundedAmount, a.deposit_amount AS depositAmount,
              a.refund_rule_code AS refundRuleCode, a.status, a.fulfilled_at AS fulfilledAt,
              s.duration_min AS durationMin, s.resource_type AS resourceType,
              s.capacity_per_slot AS capacityPerSlot
         FROM order_addon a
         JOIN addon_sku s ON s.id = a.sku_id
        WHERE a.order_id = ? AND a.active_flag = 1
        ORDER BY a.id ${lock ? 'FOR UPDATE' : ''}`,
      [orderId],
    )) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      slotId: Number(row.slotId),
      skuId: Number(row.skuId),
      skuType: String(row.skuType ?? ''),
      skuName: String(row.skuName ?? ''),
      qty: Number(row.qty ?? 0),
      amount: Number(row.amount ?? 0),
      paidAmount: Number(row.paidAmount ?? 0),
      refundedAmount: Number(row.refundedAmount ?? 0),
      depositAmount: Number(row.depositAmount ?? 0),
      refundRuleCode: String(row.refundRuleCode ?? 'R_TICKET'),
      status: String(row.status ?? 'PENDING'),
      fulfilledAt: row.fulfilledAt ? String(row.fulfilledAt).slice(0, 19) : null,
      durationMin: Number(row.durationMin ?? 0),
      resourceType: row.resourceType ? String(row.resourceType) : null,
      capacityPerSlot: Number(row.capacityPerSlot ?? 0),
    }));
  }

  /** 预览用：只计算余量，不写库 */
  private async checkCapacity(
    exec: Executor,
    target: MigrationTarget,
    addon: ActiveAddonRow,
    planned: Map<string, number>,
  ): Promise<string> {
    const need = Number(addon.qty);
    const skuKey = `sku:${addon.skuId}`;
    const slotRows = (await exec.query(
      'SELECT capacity, sold FROM addon_slot_capacity WHERE slot_id = ? AND sku_id = ?',
      [target.slotId, addon.skuId],
    )) as Array<{ capacity: number; sold: number }>;
    const capacity = Number(slotRows[0]?.capacity ?? addon.capacityPerSlot);
    const sold = Number(slotRows[0]?.sold ?? 0) + (planned.get(skuKey) ?? 0);
    if (capacity < sold + need) {
      return `新场次「${addon.skuName}」余量不足（剩 ${Math.max(0, capacity - sold)} 位）`;
    }
    if (!addon.resourceType) {
      return '';
    }
    const resourceKey = `res:${addon.resourceType}`;
    const resourceLimit = await this.resourceCapacity(exec, target, addon.resourceType);
    const usedRows = (await exec.query(
      'SELECT sold FROM addon_resource_capacity WHERE slot_id = ? AND resource_type = ?',
      [target.slotId, addon.resourceType],
    )) as Array<{ sold: number }>;
    const used = Number(usedRows[0]?.sold ?? 0) + (planned.get(resourceKey) ?? 0);
    if (resourceLimit < used + need) {
      return `新场次资源位不足（剩 ${Math.max(0, resourceLimit - used)} 位）`;
    }
    return '';
  }

  private reservePlanned(planned: Map<string, number>, addon: ActiveAddonRow): void {
    planned.set(`sku:${addon.skuId}`, (planned.get(`sku:${addon.skuId}`) ?? 0) + addon.qty);
    if (addon.resourceType) {
      planned.set(
        `res:${addon.resourceType}`,
        (planned.get(`res:${addon.resourceType}`) ?? 0) + addon.qty,
      );
    }
  }

  /** 事务内占用目标场次容量：SKU 主闸门 + 资源位兜底，任一失败回收并返回原因 */
  private async tryConsumeCapacity(
    exec: Executor,
    target: MigrationTarget,
    addon: ActiveAddonRow,
  ): Promise<string> {
    await exec.query(
      `INSERT IGNORE INTO addon_slot_capacity (shop_id, slot_id, sku_id, capacity, sold)
       SELECT shop_id, ?, ?, ?, 0 FROM addon_sku WHERE id = ?`,
      [target.slotId, addon.skuId, addon.capacityPerSlot, addon.skuId],
    );
    await exec.query(
      'UPDATE addon_slot_capacity SET capacity = ? WHERE slot_id = ? AND sku_id = ?',
      [addon.capacityPerSlot, target.slotId, addon.skuId],
    );
    const reserved = (await exec.query(
      `UPDATE addon_slot_capacity SET sold = sold + ?
        WHERE slot_id = ? AND sku_id = ? AND sold + ? <= capacity`,
      [addon.qty, target.slotId, addon.skuId, addon.qty],
    )) as { affectedRows?: number };
    if (Number(reserved.affectedRows ?? 0) !== 1) {
      return `新场次「${addon.skuName}」余量不足`;
    }
    if (addon.resourceType) {
      const capacity = await this.resourceCapacity(exec, target, addon.resourceType);
      if (capacity <= 0) {
        await releaseAddonCapacity(exec, target.slotId, addon.skuId, addon.qty);
        return '新场次未配置对应资源位，无法迁移';
      }
      const shopRows = (await exec.query('SELECT shop_id AS shopId FROM addon_sku WHERE id = ?', [
        addon.skuId,
      ])) as Array<{ shopId: number }>;
      await exec.query(
        `INSERT IGNORE INTO addon_resource_capacity (shop_id, slot_id, resource_type, capacity, sold)
         VALUES (?, ?, ?, ?, 0)`,
        [Number(shopRows[0]?.shopId ?? 0), target.slotId, addon.resourceType, capacity],
      );
      const resourceReserved = (await exec.query(
        `UPDATE addon_resource_capacity SET sold = sold + ?
          WHERE slot_id = ? AND resource_type = ? AND sold + ? <= capacity`,
        [addon.qty, target.slotId, addon.resourceType, addon.qty],
      )) as { affectedRows?: number };
      if (Number(resourceReserved.affectedRows ?? 0) !== 1) {
        await releaseAddonCapacity(exec, target.slotId, addon.skuId, addon.qty);
        return '新场次资源位不足';
      }
    }
    return '';
  }

  private async resourceCapacity(
    exec: Executor,
    target: MigrationTarget,
    resourceType: string,
  ): Promise<number> {
    const shopRows = (await exec.query(
      `SELECT COALESCE(SUM(capacity), 0) AS total FROM addon_resource
        WHERE resource_type = ? AND status = 'ACTIVE'
          AND shop_id = (SELECT shop_id FROM slot WHERE id = ?)`,
      [resourceType, target.slotId],
    )) as Array<{ total: number }>;
    const total = Number(shopRows[0]?.total ?? 0);
    const durationMin = Math.max(
      0,
      Math.round(
        (new Date(`${target.endAt.replace(' ', 'T')}+08:00`).getTime() -
          new Date(`${target.startAt.replace(' ', 'T')}+08:00`).getTime()) /
          60000,
      ),
    );
    return resourceCapacityFor({
      resourceType: resourceType as never,
      totalCapacity: total,
      slotDurationMin: durationMin,
    });
  }
}
