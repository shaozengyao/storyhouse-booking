import type { Executor } from '../../database/sql-executor';
import { addMinutes } from './datetime';
import { settleRefundSuccess } from './refund-settlement';

/**
 * B2.7-2 分项退款（票款 / 加购项 / 押金）：
 * - 规则码与 addon_sku.refund_rule_code 同一套，另加 R_DEPOSIT（押金只展示不执行）；
 * - 分项金额只按「已收 − 已退」计算，规则算出 0 的落 EXCLUDED（给中文原因，不参与审批）；
 * - 只有票款分项真正退款才把订单置 REFUNDED 并释放座位/角色；
 *   只退加购（含妆造/摄影/租赁）时订单保持 CONFIRMED，角色与座位都保留；
 * - 应用账号 sh_app 无 DELETE：加购项退款 = status='REFUNDED' + active_flag=NULL。
 */

export type RefundItemType = 'TICKET' | 'ADDON' | 'DEPOSIT';
export type RefundItemStatus =
  | 'REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUCCESS'
  | 'FAILED'
  | 'EXCLUDED';
export type RefundItemRuleCode =
  | 'R_TICKET'
  | 'R_24H'
  | 'R_48H'
  | 'R_AFTER_DELIVERY'
  | 'R_RENTAL'
  | 'R_NO_REFUND'
  | 'R_DEPOSIT';
export type RefundItemMode = 'FULL' | 'ADDON' | 'DIFF' | 'LEGACY';

export const REFUND_ITEM_RULE_LABELS: Record<RefundItemRuleCode, string> = {
  R_TICKET: '随票款退改规则',
  R_24H: '开场前 24 小时免费退，之后不退',
  R_48H: '开场前 48 小时免费退，之后不退',
  R_AFTER_DELIVERY: '交付后不退',
  R_RENTAL: '取件前 24 小时免费退，取件后不退（押金另计）',
  R_NO_REFUND: '已履约，不退',
  R_DEPOSIT: '押金线下单独办理，不计营收',
};

/** 玩家端可读的分项状态（不暴露内部枚举） */
export const REFUND_ITEM_STATUS_TEXT: Record<RefundItemStatus, string> = {
  REQUESTED: '待门店确认',
  APPROVED: '已批准，退款处理中',
  REJECTED: '未通过',
  SUCCESS: '已退款',
  FAILED: '退款失败，门店处理中',
  EXCLUDED: '不可退',
};

export const REFUND_ITEM_TYPE_LABELS: Record<RefundItemType, string> = {
  TICKET: '票款',
  ADDON: '加购项',
  DEPOSIT: '押金',
};

export function isRefundItemRuleCode(value: string): value is RefundItemRuleCode {
  return Object.prototype.hasOwnProperty.call(REFUND_ITEM_RULE_LABELS, value);
}

export interface AddonRefundContext {
  skuType: string;
  ruleCode: string;
  status: string;
  paidAmount: number;
  refundedAmount: number;
  slotStartAt: string;
  now: string;
  fulfilledAt?: string | null;
}

export interface RefundItemAmount {
  amount: number;
  ruleCode: RefundItemRuleCode;
  ruleText: string;
  /** 不可退原因（中文，玩家可见）；可退时为空字符串 */
  reason: string;
}

/**
 * 加购项按规则算可退金额（纯函数，便于单测）：
 * - 已开始服务（IN_SERVICE）或已完成（DONE）→ 0；
 * - 门店/系统已取消但已收款的项 → 全额退（服务未发生，不能静默吞钱）；
 * - R_24H / R_48H / R_RENTAL 按开场时间窗；R_NO_REFUND 恒为 0。
 */
export function computeAddonRefund(ctx: AddonRefundContext): RefundItemAmount {
  const ruleCode = (isRefundItemRuleCode(ctx.ruleCode) ? ctx.ruleCode : 'R_TICKET') as RefundItemRuleCode;
  const ruleText = REFUND_ITEM_RULE_LABELS[ruleCode];
  const base = Math.max(0, Number(ctx.paidAmount) - Number(ctx.refundedAmount));
  const zero = (reason: string): RefundItemAmount => ({ amount: 0, ruleCode, ruleText, reason });

  if (base <= 0) {
    return zero('该加购项已无可退金额');
  }
  if (ctx.status === 'DONE' || ctx.status === 'IN_SERVICE') {
    return zero('该项已开始服务，按规则不可退');
  }
  if (ctx.status === 'CANCELLED') {
    return { amount: base, ruleCode, ruleText, reason: '' };
  }

  const slotStartAt = String(ctx.slotStartAt).slice(0, 19);
  if (ruleCode === 'R_NO_REFUND') {
    return zero('该项已履约，按规则不可退');
  }
  if (ruleCode === 'R_24H' && ctx.now > addMinutes(slotStartAt, -24 * 60)) {
    return zero('距开场不足 24 小时，按规则不可退');
  }
  if (ruleCode === 'R_48H' && ctx.now > addMinutes(slotStartAt, -48 * 60)) {
    return zero('距开场不足 48 小时，按规则不可退');
  }
  if (ruleCode === 'R_RENTAL') {
    if (ctx.fulfilledAt) {
      return zero('服装已取件，押金与租金按线下规则处理');
    }
    if (ctx.now > addMinutes(slotStartAt, -24 * 60)) {
      return zero('距开场不足 24 小时，租赁按规则不可退');
    }
  }
  if (ruleCode === 'R_AFTER_DELIVERY' && ctx.fulfilledAt) {
    return zero('作品已交付，按规则不可退');
  }
  return { amount: base, ruleCode, ruleText, reason: '' };
}

export interface OrderRefundBase {
  orderId: number;
  shopId: number;
  slotId: number;
  status: string;
  seats: number;
  paidAmount: number;
  refundedAmount: number;
  addonAmount: number;
  slotStartAt: string;
  userId: number | null;
  contactPhone: string | null;
}

export async function loadOrderRefundBase(exec: Executor, orderId: number): Promise<OrderRefundBase> {
  const rows = (await exec.query(
    `SELECT o.id AS orderId, o.shop_id AS shopId, o.slot_id AS slotId, o.status, o.seats,
            o.paid_amount AS paidAmount, o.refunded_amount AS refundedAmount,
            o.addon_amount AS addonAmount, o.user_id AS userId, o.contact_phone AS contactPhone,
            s.start_at AS slotStartAt
       FROM booking_order o
       JOIN slot s ON s.id = o.slot_id
      WHERE o.id = ?`,
    [orderId],
  )) as Array<Record<string, unknown>>;
  const row = rows[0];
  if (!row) {
    throw new Error(`退款分项失败：订单 ${orderId} 不存在`);
  }
  return {
    orderId: Number(row.orderId),
    shopId: Number(row.shopId),
    slotId: Number(row.slotId),
    status: String(row.status),
    seats: Number(row.seats ?? 0),
    paidAmount: Number(row.paidAmount ?? 0),
    refundedAmount: Number(row.refundedAmount ?? 0),
    addonAmount: Number(row.addonAmount ?? 0),
    slotStartAt: String(row.slotStartAt).slice(0, 19),
    userId: row.userId === null || row.userId === undefined ? null : Number(row.userId),
    contactPhone: (row.contactPhone as string | null) ?? null,
  };
}

interface OrderAddonRefundRow {
  id: number;
  shopId: number;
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
  activeFlag: number | null;
}

async function loadAddonRows(
  exec: Executor,
  orderId: number,
  addonIds?: number[],
): Promise<OrderAddonRefundRow[]> {
  const params: unknown[] = [orderId];
  let filter = '';
  if (addonIds) {
    if (!addonIds.length) {
      return [];
    }
    filter = ` AND a.id IN (${addonIds.map(() => '?').join(',')})`;
    params.push(...addonIds);
  }
  const rows = (await exec.query(
    `SELECT a.id, a.shop_id AS shopId, a.slot_id AS slotId, a.sku_id AS skuId,
            a.sku_type AS skuType, a.sku_name AS skuName, a.qty, a.amount,
            a.paid_amount AS paidAmount, a.refunded_amount AS refundedAmount,
            a.deposit_amount AS depositAmount, a.refund_rule_code AS refundRuleCode,
            a.status, a.fulfilled_at AS fulfilledAt, a.active_flag AS activeFlag
       FROM order_addon a
      WHERE a.order_id = ?${filter}
      ORDER BY a.id`,
    params,
  )) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: Number(row.id),
    shopId: Number(row.shopId),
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
    activeFlag: row.activeFlag === null || row.activeFlag === undefined ? null : Number(row.activeFlag),
  }));
}

interface InsertRefundItemInput {
  shopId: number;
  orderId: number;
  refundId: number;
  itemType: RefundItemType;
  refId: number;
  skuType?: string;
  itemName: string;
  ruleCode: RefundItemRuleCode;
  ruleText: string;
  baseAmount: number;
  amount: number;
  status: RefundItemStatus;
  reason?: string;
}

async function insertItem(exec: Executor, input: InsertRefundItemInput): Promise<void> {
  const excluded = input.amount <= 0;
  await exec.query(
    `INSERT IGNORE INTO refund_item
       (shop_id, order_id, refund_id, item_type, ref_id, sku_type, item_name, rule_code, rule_text,
        base_amount, amount, status, reject_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.shopId,
      input.orderId,
      input.refundId,
      input.itemType,
      input.refId,
      input.skuType ?? '',
      input.itemName.slice(0, 50),
      input.ruleCode,
      input.ruleText.slice(0, 120),
      Math.max(0, input.baseAmount),
      Math.max(0, input.amount),
      excluded ? 'EXCLUDED' : input.status,
      excluded ? (input.reason ?? '按规则不可退') : null,
    ],
  );
}

/** 按未驳回分项重算退款单应退金额（EXCLUDED 不计入；金额 0 时保留原值，check 约束要求 >0） */
export async function refreshRefundRecordAmount(exec: Executor, refundId: number): Promise<number> {
  const rows = (await exec.query(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM refund_item
      WHERE refund_id = ? AND status NOT IN ('REJECTED','EXCLUDED')`,
    [refundId],
  )) as Array<{ total: number }>;
  const total = Number(rows[0]?.total ?? 0);
  if (total > 0) {
    await exec.query('UPDATE refund_record SET amount = ? WHERE id = ?', [total, refundId]);
  }
  return total;
}

/**
 * 整单退款分项：票款 + 所有已收未退的加购项（含已取消但未退款的项，不能静默吞钱），
 * 租赁押金单列一条 EXCLUDED（仅展示，不执行）。
 */
export async function insertFullOrderRefundItems(
  exec: Executor,
  input: { refundId: number; orderId: number; now: string; itemStatus: 'REQUESTED' | 'APPROVED' },
): Promise<number> {
  const base = await loadOrderRefundBase(exec, input.orderId);
  const addons = await loadAddonRows(exec, input.orderId);
  const addonPaid = addons.reduce((sum, row) => sum + Number(row.paidAmount), 0);
  // 整单口径：取消/流局/门店整单退都要写 FULL，否则结算会按 LEGACY 不释放座位与角色
  await exec.query(`UPDATE refund_record SET item_mode = 'FULL' WHERE id = ?`, [input.refundId]);

  const successRows = (await exec.query(
    `SELECT COALESCE(SUM(amount), 0) AS refunded FROM refund_item
      WHERE order_id = ? AND item_type = 'TICKET' AND status = 'SUCCESS'`,
    [input.orderId],
  )) as Array<{ refunded: number }>;
  const ticketSuccess = Number(successRows[0]?.refunded ?? 0);
  const ticketBase = Math.max(0, base.paidAmount - addonPaid - ticketSuccess);

  await insertItem(exec, {
    shopId: base.shopId,
    orderId: base.orderId,
    refundId: input.refundId,
    itemType: 'TICKET',
    refId: 0,
    itemName: '票款',
    ruleCode: 'R_TICKET',
    ruleText: REFUND_ITEM_RULE_LABELS.R_TICKET,
    baseAmount: ticketBase,
    amount: ticketBase,
    status: input.itemStatus,
    reason: '票款已无可退金额',
  });

  for (const addon of addons) {
    if (Number(addon.paidAmount) - Number(addon.refundedAmount) <= 0) {
      continue;
    }
    const refund = computeAddonRefund({
      skuType: addon.skuType,
      ruleCode: addon.refundRuleCode,
      status: addon.status,
      paidAmount: addon.paidAmount,
      refundedAmount: addon.refundedAmount,
      slotStartAt: base.slotStartAt,
      now: input.now,
      fulfilledAt: addon.fulfilledAt,
    });
    await insertItem(exec, {
      shopId: base.shopId,
      orderId: base.orderId,
      refundId: input.refundId,
      itemType: 'ADDON',
      refId: addon.id,
      skuType: addon.skuType,
      itemName: `${addon.skuName} × ${addon.qty}`,
      ruleCode: refund.ruleCode,
      ruleText: refund.ruleText,
      baseAmount: Math.max(0, addon.paidAmount - addon.refundedAmount),
      amount: refund.amount,
      status: input.itemStatus,
      reason: refund.reason,
    });
    await insertDepositItem(exec, base, input.refundId, addon, input.itemStatus);
  }

  return refreshRefundRecordAmount(exec, input.refundId);
}

/** 押金分项：金额 0、EXCLUDED，只做展示；押金赔付规则本期不执行 */
async function insertDepositItem(
  exec: Executor,
  base: OrderRefundBase,
  refundId: number,
  addon: OrderAddonRefundRow,
  itemStatus: 'REQUESTED' | 'APPROVED',
): Promise<void> {
  if (Number(addon.depositAmount) <= 0) {
    return;
  }
  await insertItem(exec, {
    shopId: base.shopId,
    orderId: base.orderId,
    refundId,
    itemType: 'DEPOSIT',
    refId: addon.id,
    skuType: addon.skuType,
    itemName: `${addon.skuName}押金`,
    ruleCode: 'R_DEPOSIT',
    ruleText: REFUND_ITEM_RULE_LABELS.R_DEPOSIT,
    baseAmount: 0,
    amount: 0,
    status: itemStatus,
    reason: REFUND_ITEM_RULE_LABELS.R_DEPOSIT,
  });
}

/** 只退加购：按传入的加购项生成分项（票款不动、角色不释放） */
export async function insertAddonRefundItems(
  exec: Executor,
  input: {
    refundId: number;
    orderId: number;
    addonIds: number[];
    now: string;
    itemStatus: 'REQUESTED' | 'APPROVED';
    /** 改签迁移：按原场次时间窗算规则，避免订单已切到新场次后口径漂移 */
    slotStartAt?: string;
  },
): Promise<number> {
  const base = await loadOrderRefundBase(exec, input.orderId);
  const addons = await loadAddonRows(exec, input.orderId, input.addonIds);
  const slotStartAt = input.slotStartAt ?? base.slotStartAt;
  await exec.query(`UPDATE refund_record SET item_mode = 'ADDON' WHERE id = ?`, [input.refundId]);
  for (const addon of addons) {
    if (Number(addon.paidAmount) - Number(addon.refundedAmount) <= 0) {
      continue;
    }
    const refund = computeAddonRefund({
      skuType: addon.skuType,
      ruleCode: addon.refundRuleCode,
      status: addon.status,
      paidAmount: addon.paidAmount,
      refundedAmount: addon.refundedAmount,
      slotStartAt,
      now: input.now,
      fulfilledAt: addon.fulfilledAt,
    });
    await insertItem(exec, {
      shopId: base.shopId,
      orderId: base.orderId,
      refundId: input.refundId,
      itemType: 'ADDON',
      refId: addon.id,
      skuType: addon.skuType,
      itemName: `${addon.skuName} × ${addon.qty}`,
      ruleCode: refund.ruleCode,
      ruleText: refund.ruleText,
      baseAmount: Math.max(0, addon.paidAmount - addon.refundedAmount),
      amount: refund.amount,
      status: input.itemStatus,
      reason: refund.reason,
    });
    await insertDepositItem(exec, base, input.refundId, addon, input.itemStatus);
  }
  return refreshRefundRecordAmount(exec, input.refundId);
}

/** 改签退差：票款单分项，只做留痕，不释放座位/角色 */
export async function insertDiffRefundItem(
  exec: Executor,
  input: { refundId: number; orderId: number; amount: number; status?: RefundItemStatus },
): Promise<void> {
  const base = await loadOrderRefundBase(exec, input.orderId);
  await exec.query(`UPDATE refund_record SET item_mode = 'DIFF' WHERE id = ?`, [input.refundId]);
  await insertItem(exec, {
    shopId: base.shopId,
    orderId: base.orderId,
    refundId: input.refundId,
    itemType: 'TICKET',
    refId: 0,
    itemName: '票款',
    ruleCode: 'R_TICKET',
    ruleText: REFUND_ITEM_RULE_LABELS.R_TICKET,
    baseAmount: input.amount,
    amount: input.amount,
    status: input.status ?? 'SUCCESS',
  });
}

interface RefundItemRow {
  id: number;
  itemType: RefundItemType;
  refId: number;
  amount: number;
  status: string;
}

interface SlotReleaser {
  releaseSeats(slotId: number, seats: number, exec: Executor): Promise<void>;
}

export interface SettleRefundRecordInput {
  refundId: number;
  orderId: number;
  now: string;
  cancelReason?: string;
  cancelBy?: string;
  providerRefundId?: string | null;
  approvedBy?: number | null;
}

export interface SettleRefundRecordResult {
  fullyRefunded: boolean;
  releasedSeats: boolean;
  orderStatus: string;
  slotId: number;
  seats: number;
  shopId: number;
  userId: number | null;
  contactPhone: string | null;
  paidAmount: number;
  refundedAmount: number;
  itemMode: RefundItemMode;
  refundedThisTime: number;
}

/**
 * 分项退款成功回写（人工登记 / 自动退款 worker / 门店执行共用）：
 * - 只执行 APPROVED 分项；每项用条件更新挡重复退款与超额退款（影响 0 行 → 抛错由调用方转 422）；
 * - ADDON / DIFF 模式订单状态不变，只累加 refunded_amount；
 * - FULL 且票款分项成功 → 订单 REFUNDED、释放座位、释放角色（release_cause=REFUND）；
 * - 没有分项的历史退款单走原整单结算，保持老数据可退。
 */
export async function settleRefundRecordSuccess(
  exec: Executor,
  slots: SlotReleaser,
  input: SettleRefundRecordInput,
): Promise<SettleRefundRecordResult> {
  const recordRows = (await exec.query(
    `SELECT id, order_id AS orderId, amount, status, item_mode AS itemMode,
            refunded_amount AS refundedAmount
       FROM refund_record WHERE id = ? FOR UPDATE`,
    [input.refundId],
  )) as Array<{
    id: number;
    orderId: number;
    amount: number;
    status: string;
    itemMode: string;
    refundedAmount: number;
  }>;
  const record = recordRows[0];
  if (!record) {
    throw new Error(`退款回写失败：退款单 ${input.refundId} 不存在`);
  }
  if (Number(record.orderId) !== Number(input.orderId)) {
    throw new Error('退款回写失败：退款单与订单不匹配');
  }

  const base = await loadOrderRefundBase(exec, input.orderId);
  await exec.query('SELECT id FROM slot WHERE id = ? FOR UPDATE', [base.slotId]);

  const items = (await exec.query(
    `SELECT id, item_type AS itemType, ref_id AS refId, amount, status
       FROM refund_item WHERE refund_id = ? FOR UPDATE`,
    [input.refundId],
  )) as RefundItemRow[];

  if (!items.length) {
    // 历史退款单（改造前）：沿用整单结算，再补记录级汇总
    const settled = await settleRefundSuccess(exec, slots, {
      orderId: input.orderId,
      amount: Number(record.amount),
      now: input.now,
      cancelReason: input.cancelReason,
      cancelBy: input.cancelBy,
    });
    await exec.query(
      `UPDATE refund_record
          SET status = 'SUCCESS', finished_at = ?, refunded_amount = ?,
              provider_refund_id = COALESCE(?, provider_refund_id),
              approved_by = COALESCE(approved_by, ?), approved_at = COALESCE(approved_at, ?)
        WHERE id = ?`,
      [
        input.now,
        Number(record.amount),
        input.providerRefundId ?? null,
        input.approvedBy ?? null,
        input.now,
        input.refundId,
      ],
    );
    return {
      fullyRefunded: settled.fullyRefunded,
      releasedSeats: settled.releasedSeats,
      orderStatus: settled.orderStatus,
      slotId: settled.slotId,
      seats: settled.seats,
      shopId: settled.shopId,
      userId: settled.userId,
      contactPhone: settled.contactPhone,
      paidAmount: settled.paidAmount,
      refundedAmount: settled.refundedAmount,
      itemMode: 'LEGACY',
      refundedThisTime: Number(record.amount),
    };
  }

  const itemMode = (record.itemMode as RefundItemMode) ?? 'LEGACY';
  let refundedThisTime = 0;
  let ticketRefunded = false;

  for (const item of items) {
    if (item.status !== 'APPROVED' || Number(item.amount) <= 0) {
      continue;
    }
    const amount = Number(item.amount);
    if (item.itemType === 'ADDON') {
      const rows = (await exec.query(
        `SELECT id, shop_id AS shopId, slot_id AS slotId, sku_id AS skuId, qty,
                amount, paid_amount AS paidAmount, refunded_amount AS refundedAmount, active_flag AS activeFlag
           FROM order_addon WHERE id = ? AND order_id = ? FOR UPDATE`,
        [Number(item.refId), input.orderId],
      )) as Array<{
        id: number;
        shopId: number;
        slotId: number;
        skuId: number;
        qty: number;
        amount: number;
        paidAmount: number;
        refundedAmount: number;
        activeFlag: number | null;
      }>;
      const addon = rows[0];
      if (!addon || Number(addon.paidAmount) - Number(addon.refundedAmount) < amount) {
        throw new RefundItemConflictError('该加购项已退款或金额已变化，请刷新后重试');
      }
      const wasActive = Number(addon.activeFlag) === 1;
      const updated = (await exec.query(
        `UPDATE order_addon
            SET refunded_amount = refunded_amount + ?,
                status = 'REFUNDED', active_flag = NULL
          WHERE id = ? AND active_flag IS NOT NULL AND paid_amount - refunded_amount >= ?`,
        [amount, addon.id, amount],
      )) as { affectedRows?: number };
      let applied = Number(updated.affectedRows ?? 0) === 1;
      if (!applied) {
        // 已取消/已释放的加购项（active_flag=NULL）也要把已收的钱退掉
        const fallback = (await exec.query(
          `UPDATE order_addon
              SET refunded_amount = refunded_amount + ?, status = 'REFUNDED'
            WHERE id = ? AND refunded_amount + ? <= paid_amount`,
          [amount, addon.id, amount],
        )) as { affectedRows?: number };
        applied = Number(fallback.affectedRows ?? 0) === 1;
      }
      if (!applied) {
        throw new RefundItemConflictError('该加购项已退款或金额已变化，请刷新后重试');
      }
      if (wasActive) {
        await releaseAddonCapacity(exec, Number(addon.slotId), Number(addon.skuId), Number(addon.qty));
      }
      await exec.query(
        'UPDATE booking_order SET addon_amount = GREATEST(addon_amount - ?, 0) WHERE id = ?',
        [amount, input.orderId],
      );
      await markItemSuccess(exec, item.id, input.now);
      refundedThisTime += amount;
      continue;
    }
    if (item.itemType === 'TICKET') {
      await markItemSuccess(exec, item.id, input.now);
      refundedThisTime += amount;
      if (itemMode === 'FULL') {
        ticketRefunded = true;
      }
    }
    // DEPOSIT 分项不执行（线下单独办理）
  }

  const fullRefund = itemMode === 'FULL' && ticketRefunded;
  const releasedSeats = fullRefund && base.status !== 'REFUNDED';

  if (fullRefund) {
    await exec.query(
      `UPDATE booking_order
          SET refunded_amount = refunded_amount + ?, refund_status = 'SUCCESS',
              status = 'REFUNDED',
              cancelled_at = COALESCE(cancelled_at, ?),
              cancel_reason = COALESCE(cancel_reason, ?),
              cancel_by = COALESCE(cancel_by, ?)
        WHERE id = ?`,
      [
        refundedThisTime,
        input.now,
        input.cancelReason ?? '退款完成',
        input.cancelBy ?? 'SHOP',
        input.orderId,
      ],
    );
    if (releasedSeats) {
      await slots.releaseSeats(base.slotId, base.seats, exec);
    }
    // 未退的加购项（规则算出 0）终止服务并释放容量，但保留其收入（不可退）
    await cancelRemainingAddons(exec, input.orderId, input.now);
    // 只有票款退才释放角色；只退加购不进入本分支
    await exec.query(
      `UPDATE slot_character_cast
          SET status = 'RELEASED', active_flag = NULL, release_cause = 'REFUND',
              release_reason = ?, released_at = ?
        WHERE order_id = ? AND active_flag = 1`,
      ['订单已整单退款，角色自动释放', input.now, input.orderId],
    );
  } else {
    await exec.query(
      `UPDATE booking_order SET refunded_amount = refunded_amount + ?, refund_status = 'SUCCESS'
        WHERE id = ?`,
      [refundedThisTime, input.orderId],
    );
  }

  await exec.query(
    `UPDATE refund_record
        SET status = 'SUCCESS', refunded_amount = refunded_amount + ?,
            finished_at = ?, provider_refund_id = COALESCE(?, provider_refund_id),
            approved_by = COALESCE(approved_by, ?), approved_at = COALESCE(approved_at, ?)
      WHERE id = ?`,
    [
      refundedThisTime,
      input.now,
      input.providerRefundId ?? null,
      input.approvedBy ?? null,
      input.now,
      input.refundId,
    ],
  );

  const finalRows = (await exec.query(
    'SELECT refunded_amount AS refundedAmount, status FROM booking_order WHERE id = ?',
    [input.orderId],
  )) as Array<{ refundedAmount: number; status: string }>;

  return {
    fullyRefunded: fullRefund,
    releasedSeats,
    orderStatus: String(finalRows[0]?.status ?? (fullRefund ? 'REFUNDED' : base.status)),
    slotId: base.slotId,
    seats: base.seats,
    shopId: base.shopId,
    userId: base.userId,
    contactPhone: base.contactPhone,
    paidAmount: base.paidAmount,
    refundedAmount: Number(finalRows[0]?.refundedAmount ?? base.refundedAmount + refundedThisTime),
    itemMode,
    refundedThisTime,
  };
}

/** 分项冲突（重复退款/超额退款）：由调用方转 422 */
export class RefundItemConflictError extends Error {}

async function markItemSuccess(exec: Executor, itemId: number, now: string): Promise<void> {
  await exec.query(
    `UPDATE refund_item SET status = 'SUCCESS', finished_at = ?, fail_reason = NULL
      WHERE id = ? AND status = 'APPROVED'`,
    [now, itemId],
  );
}

/** 整单退款后，剩余占用中的加购项一律终止服务并释放容量（已收不退的保留收入） */
async function cancelRemainingAddons(exec: Executor, orderId: number, now: string): Promise<void> {
  const rows = (await exec.query(
    `SELECT id, slot_id AS slotId, sku_id AS skuId, qty, amount, paid_amount AS paidAmount
       FROM order_addon WHERE order_id = ? AND active_flag = 1 FOR UPDATE`,
    [orderId],
  )) as Array<{
    id: number;
    slotId: number;
    skuId: number;
    qty: number;
    amount: number;
    paidAmount: number;
  }>;
  for (const row of rows) {
    const updated = (await exec.query(
      `UPDATE order_addon
          SET status = 'CANCELLED', active_flag = NULL, cancel_reason = ?
        WHERE id = ? AND active_flag = 1`,
      ['订单已整单退款，未退加购项终止服务', row.id],
    )) as { affectedRows?: number };
    if (Number(updated.affectedRows ?? 0) !== 1) {
      continue;
    }
    await releaseAddonCapacity(exec, Number(row.slotId), Number(row.skuId), Number(row.qty));
    if (Number(row.paidAmount) === 0) {
      await exec.query(
        'UPDATE booking_order SET addon_amount = GREATEST(addon_amount - ?, 0) WHERE id = ?',
        [Number(row.amount), orderId],
      );
    }
  }
}

export async function releaseAddonCapacity(
  exec: Executor,
  slotId: number,
  skuId: number,
  qty: number,
): Promise<void> {
  await exec.query(
    `UPDATE addon_slot_capacity SET sold = GREATEST(sold - ?, 0)
      WHERE slot_id = ? AND sku_id = ?`,
    [qty, slotId, skuId],
  );
  const rows = (await exec.query('SELECT resource_type AS resourceType FROM addon_sku WHERE id = ?', [
    skuId,
  ])) as Array<{ resourceType: string | null }>;
  const resourceType = rows[0]?.resourceType;
  if (resourceType) {
    await exec.query(
      `UPDATE addon_resource_capacity SET sold = GREATEST(sold - ?, 0)
        WHERE slot_id = ? AND resource_type = ?`,
      [qty, slotId, resourceType],
    );
  }
}

export interface RefundItemView {
  id: string;
  itemType: RefundItemType;
  itemTypeLabel: string;
  itemName: string;
  skuType: string;
  ruleCode: string;
  ruleText: string;
  baseAmount: number;
  amount: number;
  status: string;
  statusText: string;
  rejectReason: string | null;
  failReason: string | null;
  approvedAt: string | null;
  finishedAt: string | null;
}

/** 退款分项展示：门店端保留内部状态，玩家端只给中文文案 */
export function mapRefundItems(
  rows: Array<Record<string, unknown>>,
  options: { player: boolean },
): RefundItemView[] {
  return rows.map((row) => {
    const status = String(row.status) as RefundItemStatus;
    const type = String(row.itemType) as RefundItemType;
    const ruleCode = String(row.ruleCode ?? 'R_TICKET');
    const ruleText = String(row.ruleText ?? REFUND_ITEM_RULE_LABELS.R_TICKET);
    return {
      id: String(row.id),
      itemType: type,
      itemTypeLabel: type === 'TICKET' ? '票款' : type === 'DEPOSIT' ? '押金' : '加购服务',
      itemName: String(row.itemName ?? ''),
      skuType: String(row.skuType ?? ''),
      ruleCode,
      ruleText,
      baseAmount: Number(row.baseAmount ?? 0),
      amount: Number(row.amount ?? 0),
      status,
      statusText: REFUND_ITEM_STATUS_TEXT[status] ?? '处理中',
      rejectReason:
        options.player && status === 'EXCLUDED'
          ? (row.rejectReason as string | null) ?? '按规则不可退'
          : (row.rejectReason as string | null) ?? null,
      failReason: (row.failReason as string | null) ?? null,
      approvedAt: (row.approvedAt as string | null) ?? null,
      finishedAt: (row.finishedAt as string | null) ?? null,
    };
  });
}
