import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { Role } from '../../common/enums/role.enum';
import { addMinutes, nowLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { providerOf } from '../cashier/cashier-pricing';
import { OrdersService } from '../orders/orders.service';
import { AddonReleaseService } from './addon-release.service';
import {
  ADDON_SKU_TYPES,
  ADDON_RESOURCE_TYPES,
  REFUND_RULE_LABELS,
  RESOURCE_TYPE_LABELS,
  SKU_TYPE_LABELS,
  defaultRefundRule,
  defaultResourceType,
  isBeforeShowType,
  planServiceWindow,
  referenceResourceCapacity,
  resourceCapacityFor,
  SUGGEST_BUFFER_MINUTES,
  type AddonResourceType,
  type AddonSkuType,
  type RefundRuleCode,
} from './addon-plan';
import type {
  AddAddonDto,
  AddonPaymentDto,
  AddonStatusDto,
  SaveAddonConfigDto,
} from './dto/addon.dto';

/** 订单不允许再加购/收款的状态（加购不改订单主状态机，只做闸门） */
const ADDON_LOCKED_ORDER_STATUS = ['CANCELLED', 'REFUNDED', 'REFUNDING', 'COMPLETED', 'NO_SHOW'];
/** 可登记加购收款的状态 */
const ADDON_PAYABLE_STATUS = ['PENDING', 'PAID'];

interface ShopSkuRow {
  id: number;
  shopId: number;
  themeId: number | null;
  skuType: AddonSkuType;
  name: string;
  subtitle: string;
  price: number;
  depositAmount: number;
  durationMin: number;
  bufferMin: number;
  capacityPerSlot: number;
  resourceType: AddonResourceType | null;
  refundRuleCode: RefundRuleCode;
  leadMinutes: number;
  sizes: unknown;
  photosIncluded: number;
  status: string;
  sortNo: number;
}

/**
 * B2.7-1 加购（妆造 / 摄影 / 服装租赁）：
 * - 门店配置 SKU 与资源位（无 DELETE：下架 = status）；
 * - 收银台到店加购 + 收款登记（payment_record pay_type=EXTRA + addon_payment 分摊）；
 * - 容量双闸门：每场每 SKU（门店填写）+ 每场每资源类型（资源位兜底），
 *   并发下用条件更新 `sold + ? <= capacity`，影响 0 行即 40900；
 * - 取消/退款/改期释放容量；状态流转不可跳步；不改 booking_order.status。
 */
@Injectable()
export class AddonsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly idempotency: IdempotencyService,
    private readonly addonRelease: AddonReleaseService,
  ) {}

  // ---------------------------------------------------------------- 门店配置

  /** 门店加购配置：SKU + 资源位 + 资源上限（配置页展示与校验口径同源） */
  async getStoreConfig(user: AuthUser, shopIdRaw?: string | number) {
    const shopId = Number(shopIdRaw ?? user.shopIds[0]);
    if (!Number.isFinite(shopId) || shopId <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '请选择门店' });
    }
    assertShopAccess(user, shopId);

    const [skuRows, resourceRows, themes] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT ${SKU_COLUMNS} FROM addon_sku s WHERE s.shop_id = ? ORDER BY s.sort_no, s.id`,
        [shopId],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT r.id, r.resource_type AS resourceType, r.name, r.capacity, r.status, r.sort_no AS sortNo
           FROM addon_resource r
          WHERE r.shop_id = ?
          ORDER BY r.resource_type, r.sort_no, r.id`,
        [shopId],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT t.id, t.name FROM theme t
          WHERE t.shop_id = ? AND t.status = 'ACTIVE'
          ORDER BY t.id`,
        [shopId],
      ),
    ]);

    const resources = resourceRows.map((row) => ({
      id: String(row.id),
      resourceType: String(row.resourceType),
      resourceTypeLabel: RESOURCE_TYPE_LABELS[String(row.resourceType) as AddonResourceType],
      name: String(row.name ?? ''),
      capacity: Number(row.capacity ?? 0),
      status: String(row.status ?? 'ACTIVE'),
      sortNo: Number(row.sortNo ?? 0),
    }));
    const skus = skuRows.map((row) => this.mapStoreSku(row));

    return {
      shopId: String(shopId),
      resources,
      skus,
      limits: this.buildLimitView(resources, skus),
      /** 线上加购总开关：本期固定关闭，且不提供开启入口（B2.7-3 接支付后再放开） */
      onlinePurchaseEnabled: await this.getOnlineAddonEnabled(shopId),
      onlineSwitchLocked: true,
      themes: themes.map((row) => ({ id: String(row.id), name: String(row.name ?? '') })),
      meta: {
        skuTypes: ADDON_SKU_TYPES.map((type) => ({ value: type, label: SKU_TYPE_LABELS[type] })),
        resourceTypes: ADDON_RESOURCE_TYPES.map((type) => ({
          value: type,
          label: RESOURCE_TYPE_LABELS[type],
        })),
        refundRules: Object.entries(REFUND_RULE_LABELS).map(([value, label]) => ({ value, label })),
      },
    };
  }

  /** 全量保存：未提交的 SKU/资源位按上下架处理，不物理删除 */
  async saveStoreConfig(user: AuthUser, dto: SaveAddonConfigDto) {
    const shopId = Number(dto.shopId ?? user.shopIds[0]);
    if (!Number.isFinite(shopId) || shopId <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '请选择门店' });
    }
    assertShopAccess(user, shopId);
    this.assertConfigRoles(user);

    const resources = dto.resources ?? [];
    const limitView = this.buildLimitView(
      resources.map((item, index) => ({
        id: item.id ?? `new-${index}`,
        resourceType: item.resourceType,
        name: item.name,
        capacity: item.capacity,
        status: item.status ?? 'ACTIVE',
        sortNo: item.sortNo ?? index,
      })),
      dto.skus.map((item, index) => ({
        id: item.id ?? `new-${index}`,
        skuType: item.skuType,
        resourceType: item.resourceType ?? defaultResourceType(item.skuType as AddonSkuType),
        capacityPerSlot: item.capacityPerSlot ?? 0,
        status: item.status ?? 'ONLINE',
      })),
    );
    const overflow = limitView.find((item) => item.overflow);
    if (overflow) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `${RESOURCE_TYPE_LABELS[overflow.resourceType as AddonResourceType]}容量不足：同类型 SKU 每场容量之和 ${overflow.used} 超过资源上限 ${overflow.limit}，请减少容量或增加资源位`,
      });
    }

    const themeIds = dto.skus
      .map((item) => item.themeId)
      .filter((value): value is string => Boolean(value));
    if (themeIds.length) {
      const rows = await this.db.query<{ id: number }>(
        `SELECT id FROM theme WHERE shop_id = ? AND id IN (${themeIds.map(() => '?').join(',')})`,
        [shopId, ...themeIds.map((id) => Number(id))],
      );
      const found = new Set(rows.map((row) => Number(row.id)));
      const missing = themeIds.find((id) => !found.has(Number(id)));
      if (missing) {
        throw new UnprocessableEntityException({ code: 42200, message: '绑定的主题不存在或不属于本店' });
      }
    }

    await this.db.transaction(async (runner) => {
      const keptSkuIds: number[] = [];
      for (const [index, item] of dto.skus.entries()) {
        const skuType = item.skuType as AddonSkuType;
        const refundRuleCode =
          (item.refundRuleCode as RefundRuleCode | undefined) ?? defaultRefundRule(skuType);
        const resourceType =
          item.resourceType === undefined
            ? defaultResourceType(skuType)
            : (item.resourceType as AddonResourceType | null);
        const values = [
          item.themeId ? Number(item.themeId) : null,
          skuType,
          item.name.trim(),
          (item.subtitle ?? '').trim(),
          item.price,
          item.depositAmount ?? 0,
          item.durationMin ?? 30,
          item.bufferMin ?? 20,
          item.capacityPerSlot ?? 0,
          resourceType,
          refundRuleCode,
          item.leadMinutes ?? 0,
          item.sizes?.length ? JSON.stringify(item.sizes) : null,
          item.photosIncluded ?? 0,
          item.status ?? 'ONLINE',
          item.sortNo ?? index,
        ];
        if (item.id && /^\d+$/.test(item.id)) {
          const updated = (await runner.query(
            `UPDATE addon_sku
                SET theme_id = ?, sku_type = ?, name = ?, subtitle = ?, price = ?, deposit_amount = ?,
                    duration_min = ?, buffer_min = ?, capacity_per_slot = ?, resource_type = ?,
                    refund_rule_code = ?, lead_minutes = ?, sizes = ?, photos_included = ?,
                    status = ?, sort_no = ?
              WHERE id = ? AND shop_id = ?`,
            [...values, Number(item.id), shopId],
          )) as { affectedRows?: number };
          if (Number(updated.affectedRows ?? 0) === 0) {
            throw new UnprocessableEntityException({
              code: 42200,
              message: '加购项不存在或不属于本店，请刷新后重试',
            });
          }
          keptSkuIds.push(Number(item.id));
        } else {
          const inserted = (await runner.query(
            `INSERT INTO addon_sku
               (shop_id, theme_id, sku_type, name, subtitle, price, deposit_amount, duration_min,
                buffer_min, capacity_per_slot, resource_type, refund_rule_code, lead_minutes,
                sizes, photos_included, status, sort_no)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [shopId, ...values],
          )) as { insertId?: number };
          keptSkuIds.push(Number(inserted.insertId ?? 0));
        }
      }
      // 未提交的 SKU 下架（不物理删除，历史订单快照仍可查）
      await runner.query(
        `UPDATE addon_sku SET status = 'OFFLINE'
          WHERE shop_id = ? AND status = 'ONLINE'
            AND id NOT IN (${keptSkuIds.length ? keptSkuIds.map(() => '?').join(',') : '0'})`,
        [shopId, ...keptSkuIds],
      );

      const keptResourceIds: number[] = [];
      for (const [index, item] of resources.entries()) {
        if (item.id && /^\d+$/.test(item.id)) {
          const updated = (await runner.query(
            `UPDATE addon_resource
                SET resource_type = ?, name = ?, capacity = ?, status = ?, sort_no = ?
              WHERE id = ? AND shop_id = ?`,
            [
              item.resourceType,
              item.name.trim(),
              item.capacity,
              item.status ?? 'ACTIVE',
              item.sortNo ?? index,
              Number(item.id),
              shopId,
            ],
          )) as { affectedRows?: number };
          if (Number(updated.affectedRows ?? 0) === 0) {
            throw new UnprocessableEntityException({
              code: 42200,
              message: '资源位不存在或不属于本店，请刷新后重试',
            });
          }
          keptResourceIds.push(Number(item.id));
        } else {
          const inserted = (await runner.query(
            `INSERT INTO addon_resource (shop_id, resource_type, name, capacity, status, sort_no)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
              shopId,
              item.resourceType,
              item.name.trim(),
              item.capacity,
              item.status ?? 'ACTIVE',
              item.sortNo ?? index,
            ],
          )) as { insertId?: number };
          keptResourceIds.push(Number(inserted.insertId ?? 0));
        }
      }
      await runner.query(
        `UPDATE addon_resource SET status = 'INACTIVE'
          WHERE shop_id = ? AND status = 'ACTIVE'
            AND id NOT IN (${keptResourceIds.length ? keptResourceIds.map(() => '?').join(',') : '0'})`,
        [shopId, ...keptResourceIds],
      );
    });

    await this.audit.write({
      shopId,
      actor: user,
      action: 'ADDON_CONFIG_SAVE',
      objectType: 'addon_sku',
      objectId: shopId,
      before: null,
      after: {
        skuCount: dto.skus.length,
        onlineSkuCount: dto.skus.filter((item) => (item.status ?? 'ONLINE') === 'ONLINE').length,
        resourceCount: resources.length,
      },
    });

    return this.getStoreConfig(user, shopId);
  }

  // ---------------------------------------------------------------- 收银台

  /** 订单加购工作区：已购项 + 收款 + 可加购 SKU（含余量与建议到场时间） */
  async getCashierOrderAddons(user: AuthUser, orderId: string) {
    const order = await this.orders.loadOrder(Number(orderId), user);
    assertShopAccess(user, order.shopId);
    await this.releaseInvalidOrderAddons(order.orderId);

    const [addonRows, paymentRows, skuRows, slotRow] = await Promise.all([
      this.loadOrderAddonRows(order.orderId),
      this.loadAddonPayments(order.orderId),
      this.loadSellableSkus(order.shopId, order.themeId, order.slotId),
      this.loadSlotWindow(order.slotId),
    ]);

    const addons = addonRows.map((row) => this.mapOrderAddon(row));
    const activeAddons = addons.filter((item) => item.active);
    const addonAmount = activeAddons.reduce((sum, item) => sum + item.amount, 0);
    const addonPaid = activeAddons.reduce((sum, item) => sum + item.paidAmount, 0);
    const depositAmount = activeAddons.reduce((sum, item) => sum + item.depositAmount, 0);

    return {
      order: {
        orderId: String(order.orderId),
        orderNo: order.orderNo,
        status: order.status,
        themeId: String(order.themeId),
        themeName: order.themeName,
        roomName: order.roomName,
        slotId: String(order.slotId),
        slotStartAt: toIso(order.slotStartAt),
        slotEndAt: toIso(order.slotEndAt),
        contactName: order.contactName,
        seats: order.seats,
      },
      slot: slotRow,
      addons,
      payments: paymentRows,
      summary: {
        addonAmount,
        addonPaid,
        addonDue: Math.max(0, addonAmount - addonPaid),
        depositAmount,
        orderTotalAmount: order.totalAmount,
        orderPaidAmount: order.paidAmount,
        payable: !ADDON_LOCKED_ORDER_STATUS.includes(order.status),
      },
      skuOptions: skuRows.map((sku) => this.mapSkuOption(sku, order, slotRow)),
    };
  }

  /**
   * 到店加购（收银台）：容量双闸门 + 同单同 SKU 累加 + 可选立即收款。
   * 落 idempotency_record：同 Key 同请求体回放首次结果（连点不重复加购），
   * 同 Key 不同请求体 422，同 Key 并发处理中 409。
   */
  async addAddons(user: AuthUser, orderId: string, dto: AddAddonDto, idempotencyKey?: string) {
    const order = await this.orders.loadOrder(Number(orderId), user);
    assertShopAccess(user, order.shopId);
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }
    return this.idempotency.run(
      `POST:/api/store/cashier/orders/${order.orderId}/addons`,
      key,
      {
        orderId: String(order.orderId),
        operatorId: String(user.userId),
        skuId: dto.skuId,
        qty: dto.qty,
        collectMode: dto.collectMode ?? 'LATER',
        payMethod: dto.payMethod ?? null,
      },
      () => this.createAddon(user, order.orderId, dto),
      async () => {
        // 回放前仍校验门店与订单可见性，避免跨店拿到他人结果
        assertShopAccess(user, order.shopId);
      },
      { resourceType: 'order_addon' },
    );
  }

  /** 实际加购写入（被幂等包装调用，失败时由 Idempotency 记录 FAILED 允许同 Key 重试） */
  private async createAddon(user: AuthUser, orderIdNum: number, dto: AddAddonDto) {
    const order = await this.orders.loadOrder(orderIdNum, user);
    assertShopAccess(user, order.shopId);
    await this.releaseInvalidOrderAddons(order.orderId);
    if (ADDON_LOCKED_ORDER_STATUS.includes(order.status)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单当前状态不可加购',
      });
    }

    const sku = await this.loadSku(order.shopId, dto.skuId);
    if (!sku) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '加购项不存在或已下架，请刷新后重试',
      });
    }
    const slot = await this.loadSlotWindow(order.slotId);
    const plan = planServiceWindow({
      skuType: sku.skuType,
      durationMin: sku.durationMin,
      slotStartAt: slot.startAt,
      slotEndAt: slot.endAt,
    });
    if (!plan.ok) {
      throw new UnprocessableEntityException({ code: 42200, message: plan.message });
    }
    if (sku.capacityPerSlot <= 0) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该加购项本场未开放，请选择其他服务',
      });
    }

    const result = await this.db.transaction(async (runner) => {
      await this.consumeSkuCapacity(runner, order.shopId, order.slotId, sku, dto.qty);
      if (sku.resourceType) {
        await this.consumeResourceCapacity(runner, order.shopId, order.slotId, sku, dto.qty, slot);
      }
      const resourceId = sku.resourceType
        ? await this.pickResource(runner, order.shopId, sku.resourceType)
        : null;

      const existing = await runner.query(
        `SELECT id, qty, unit_price AS unitPrice, paid_amount AS paidAmount, amount
           FROM order_addon WHERE order_id = ? AND sku_id = ? AND active_flag = 1 FOR UPDATE`,
        [order.orderId, sku.id],
      ) as Array<{ id: number; qty: number; unitPrice: number; paidAmount: number; amount: number }>;
      const current = existing[0];
      const deltaAmount = sku.price * dto.qty;
      let addonId: number;
      if (current) {
        const qty = Number(current.qty) + dto.qty;
        const amount = Number(current.unitPrice) * qty;
        addonId = Number(current.id);
        await runner.query(
          `UPDATE order_addon
              SET qty = ?, amount = ?, deposit_amount = ?, service_start_at = ?, service_end_at = ?,
                  status = CASE WHEN paid_amount >= ? THEN 'PAID' ELSE status END
            WHERE id = ? AND active_flag = 1`,
          [qty, amount, sku.depositAmount * qty, plan.serviceStartAt, plan.serviceEndAt, amount, addonId],
        );
      } else {
        const inserted = (await runner.query(
          `INSERT INTO order_addon
             (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price,
              deposit_amount, amount, refund_rule_code, status, active_flag,
              service_start_at, service_end_at, resource_id, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 1, ?, ?, ?, ?)`,
          [
            order.shopId,
            order.orderId,
            order.slotId,
            sku.id,
            sku.skuType,
            sku.name,
            dto.qty,
            sku.price,
            sku.depositAmount * dto.qty,
            deltaAmount,
            sku.refundRuleCode,
            plan.serviceStartAt,
            plan.serviceEndAt,
            resourceId,
            Number(user.userId),
          ],
        )) as { insertId?: number };
        addonId = Number(inserted.insertId ?? 0);
      }

      await runner.query('UPDATE booking_order SET addon_amount = addon_amount + ? WHERE id = ?', [
        deltaAmount,
        order.orderId,
      ]);

      return { addonId, deltaAmount };
    }).catch((error) => {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException({
          code: 40900,
          message: '该加购项正在被其他操作修改，请刷新后重试',
        });
      }
      throw error;
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ADDON_CREATE',
      objectType: 'order_addon',
      objectId: result.addonId,
      before: null,
      after: {
        orderId: String(order.orderId),
        skuId: String(sku.id),
        skuName: sku.name,
        qty: dto.qty,
        amount: result.deltaAmount,
        serviceStartAt: plan.serviceStartAt,
        serviceEndAt: plan.serviceEndAt,
      },
    });

    if (dto.collectMode === 'IMMEDIATE') {
      // 开单已整体幂等：内部收款直接走执行体，不再要求第二个 Idempotency-Key
      await this.executeAddonPayment(user, String(order.orderId), String(result.addonId), {
        amount: result.deltaAmount,
        payMethod: dto.payMethod ?? 'CASH',
        collectedNote: dto.note,
      });
    }

    return this.getCashierOrderAddons(user, String(order.orderId));
  }

  /**
   * 加购收款登记入口：落 idempotency_record（与开单同一套实现）。
   * 同 Key 同请求体回放首次结果，不重复写 payment_record/addon_payment、
   * 不重复累加 booking_order.paid_amount / order_addon.paid_amount；
   * 同 Key 不同请求体 422；并发处理中 409；首次失败允许同 Key 重试。
   */
  async registerAddonPayment(
    user: AuthUser,
    orderId: string,
    addonId: string,
    dto: AddonPaymentDto,
    idempotencyKey?: string,
  ) {
    const order = await this.orders.loadOrder(Number(orderId), user);
    assertShopAccess(user, order.shopId);
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }
    return this.idempotency.run(
      `POST:/api/store/cashier/orders/${order.orderId}/addons/${addonId}/payments`,
      key,
      {
        orderId: String(order.orderId),
        addonId: String(addonId),
        operatorId: String(user.userId),
        amount: dto.amount,
        payMethod: dto.payMethod,
        collectedNote: dto.collectedNote ?? null,
      },
      () => this.executeAddonPayment(user, orderId, addonId, dto),
      async () => {
        assertShopAccess(user, order.shopId);
      },
      { resourceType: 'order_addon' },
    );
  }

  /** 实际收款写入：写 payment_record(EXTRA) + addon_payment 分摊，同步订单实收 */
  private async executeAddonPayment(
    user: AuthUser,
    orderId: string,
    addonId: string,
    dto: AddonPaymentDto,
  ) {
    const order = await this.orders.loadOrder(Number(orderId), user);
    assertShopAccess(user, order.shopId);
    if (ADDON_LOCKED_ORDER_STATUS.includes(order.status)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单当前状态不可登记加购收款',
      });
    }
    const addon = await this.db.queryOne<{
      id: number;
      amount: number;
      paidAmount: number;
      status: string;
      activeFlag: number | null;
    }>(
      `SELECT id, amount, paid_amount AS paidAmount, status, active_flag AS activeFlag
         FROM order_addon WHERE id = ? AND order_id = ?`,
      [Number(addonId), order.orderId],
    );
    if (!addon) {
      throw new NotFoundException({ code: 40400, message: '加购项不存在' });
    }
    if (addon.activeFlag !== 1) {
      throw new UnprocessableEntityException({ code: 42200, message: '该加购项已取消，无法收款' });
    }
    if (!ADDON_PAYABLE_STATUS.includes(String(addon.status))) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该加购项不在可收款状态',
      });
    }
    const due = Number(addon.amount) - Number(addon.paidAmount);
    if (!Number.isInteger(dto.amount) || dto.amount <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '收款金额需大于 0' });
    }
    if (dto.amount > due) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '收款金额超过该加购项应收，请核对后再提交',
      });
    }

    const now = nowLocal();
    const provider = providerOf(dto.payMethod);
    const outTradeNo = `ADN${Date.now()}${order.orderId}${Math.floor(Math.random() * 100)}`.slice(0, 32);

    const result = await this.db.transaction(async (runner) => {
      const locked = (await runner.query(
        `SELECT paid_amount AS paidAmount, total_amount AS totalAmount, addon_amount AS addonAmount,
                status
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [order.orderId],
      )) as Array<{
        paidAmount: number;
        totalAmount: number;
        addonAmount: number;
        status: string;
      }>;
      const head = locked[0];
      if (!head) {
        throw new UnprocessableEntityException({ code: 42200, message: '订单不存在' });
      }
      if (ADDON_LOCKED_ORDER_STATUS.includes(String(head.status))) {
        throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
      }

      const payment = (await runner.query(
        `INSERT INTO payment_record
           (order_id, out_trade_no, pay_type, provider, amount, status, paid_at,
            provider_txn_id, collected_by, collected_note, raw_callback)
         VALUES (?, ?, 'EXTRA', ?, ?, 'SUCCESS', ?, ?, ?, ?, ?)`,
        [
          order.orderId,
          outTradeNo,
          provider,
          dto.amount,
          now,
          `ADN${Date.now()}`,
          Number(user.userId),
          dto.collectedNote ?? null,
          JSON.stringify({ offline: true, scene: 'ADDON', payMethod: dto.payMethod }),
        ],
      )) as { insertId?: number };
      const paymentId = Number(payment.insertId ?? 0);

      await runner.query(
        `INSERT INTO addon_payment (shop_id, order_id, payment_id, order_addon_id, amount, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [order.shopId, order.orderId, paymentId, Number(addonId), dto.amount, Number(user.userId)],
      );

      const updatedAddon = (await runner.query(
        `UPDATE order_addon
            SET paid_amount = paid_amount + ?,
                status = CASE WHEN paid_amount + ? >= amount THEN 'PAID' ELSE status END
          WHERE id = ? AND active_flag = 1 AND paid_amount + ? <= amount`,
        [dto.amount, dto.amount, Number(addonId), dto.amount],
      )) as { affectedRows?: number };
      if (Number(updatedAddon.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '该加购项金额已变化，本次收款未入账' });
      }

      // 订单实收同步增加；应收 = 票款 + 加购应收，条件更新防止并发超收
      const updatedOrder = (await runner.query(
        `UPDATE booking_order
            SET paid_amount = paid_amount + ?, paid_at = COALESCE(paid_at, ?)
          WHERE id = ? AND paid_amount + ? <= total_amount + addon_amount`,
        [dto.amount, now, order.orderId, dto.amount],
      )) as { affectedRows?: number };
      if (Number(updatedOrder.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '订单金额已变化，本次收款未入账' });
      }

      const finalRow = (await runner.query(
        'SELECT paid_amount AS paidAmount FROM booking_order WHERE id = ?',
        [order.orderId],
      )) as Array<{ paidAmount: number }>;

      return {
        paymentId,
        addonPaidAmount: Number(addon.paidAmount) + dto.amount,
        orderPaidAmount: Number(finalRow[0]?.paidAmount ?? 0),
      };
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ADDON_PAYMENT',
      objectType: 'order_addon',
      objectId: Number(addonId),
      reason: dto.collectedNote ?? null,
      before: { paidAmount: Number(addon.paidAmount), status: addon.status },
      after: {
        paymentId: String(result.paymentId),
        amount: dto.amount,
        payMethod: dto.payMethod,
        provider,
        addonPaidAmount: result.addonPaidAmount,
        orderPaidAmount: result.orderPaidAmount,
      },
    });

    return this.getCashierOrderAddons(user, String(order.orderId));
  }

  /** 履约状态流转：PENDING/PAID → IN_SERVICE → DONE；取消释放容量（不可跳步） */
  async updateAddonStatus(user: AuthUser, orderId: string, addonId: string, dto: AddonStatusDto) {
    const order = await this.orders.loadOrder(Number(orderId), user);
    assertShopAccess(user, order.shopId);
    const addon = await this.db.queryOne<{
      id: number;
      qty: number;
      amount: number;
      paidAmount: number;
      status: string;
      activeFlag: number | null;
      skuId: number;
      slotId: number;
      skuName: string;
    }>(
      `SELECT id, qty, amount, paid_amount AS paidAmount, status, active_flag AS activeFlag,
              sku_id AS skuId, slot_id AS slotId, sku_name AS skuName
         FROM order_addon WHERE id = ? AND order_id = ?`,
      [Number(addonId), order.orderId],
    );
    if (!addon) {
      throw new NotFoundException({ code: 40400, message: '加购项不存在' });
    }
    if (addon.activeFlag !== 1) {
      throw new UnprocessableEntityException({ code: 42200, message: '该加购项已取消' });
    }

    const from = String(addon.status);
    const now = nowLocal();
    if (dto.status === 'IN_SERVICE') {
      if (from !== 'PAID') {
        throw new UnprocessableEntityException({
          code: 42200,
          message: from === 'PENDING' ? '请先登记收款，再开始服务' : '该加购项已开始或已完成',
        });
      }
      await this.db.execute(
        `UPDATE order_addon SET status = 'IN_SERVICE' WHERE id = ? AND status = 'PAID'`,
        [Number(addonId)],
      );
    } else if (dto.status === 'DONE') {
      if (from !== 'IN_SERVICE') {
        throw new UnprocessableEntityException({
          code: 42200,
          message: from === 'DONE' ? '该加购项已完成' : '请先将加购项标记为服务中，再标记完成',
        });
      }
      await this.db.execute(
        `UPDATE order_addon
            SET status = 'DONE', fulfilled_by = ?, fulfilled_at = ?
          WHERE id = ? AND status = 'IN_SERVICE'`,
        [Number(user.userId), now, Number(addonId)],
      );
    } else {
      if (from === 'DONE') {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '已完成的加购项不可取消，如需处理请走退款',
        });
      }
      const reason = (dto.reason ?? '').trim() || '门店取消加购项';
      await this.db.transaction(async (runner) => {
        const updated = (await runner.query(
          `UPDATE order_addon
              SET status = 'CANCELLED', active_flag = NULL, cancel_reason = ?
            WHERE id = ? AND active_flag = 1`,
          [reason, Number(addonId)],
        )) as { affectedRows?: number };
        if (Number(updated.affectedRows ?? 0) !== 1) {
          throw new ConflictException({ code: 40900, message: '加购项状态已变化，请刷新后重试' });
        }
        await this.releaseCapacity(runner, order.shopId, Number(addon.slotId), Number(addon.skuId), Number(addon.qty));
        // 未收款的取消才冲减应收；已收款的等 B2.7-2 分项退款冲减
        if (Number(addon.paidAmount) === 0) {
          await runner.query(
            'UPDATE booking_order SET addon_amount = GREATEST(addon_amount - ?, 0) WHERE id = ?',
            [Number(addon.amount), order.orderId],
          );
        }
      });
    }

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ADDON_STATUS_CHANGE',
      objectType: 'order_addon',
      objectId: Number(addonId),
      reason: dto.reason ?? null,
      before: { status: from, paidAmount: Number(addon.paidAmount) },
      after: {
        status: dto.status,
        skuName: addon.skuName,
        cancelled: dto.status === 'CANCELLED',
      },
    });

    return this.getCashierOrderAddons(user, String(order.orderId));
  }

  // ---------------------------------------------------------------- 玩家端

  /** 订单加购项（玩家只读，含退款规则说明与建议到场时间） */
  async getPlayerOrderAddons(user: AuthUser, orderId: string) {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new ForbiddenException({ code: 40300, message: '仅小程序玩家可查看加购项' });
    }
    const order = await this.orders.loadOrder(Number(orderId), user);
    if (!order.userId || String(order.userId) !== user.userId) {
      throw new ForbiddenException({ code: 40300, message: '只能查看自己订单的加购项' });
    }
    await this.releaseInvalidOrderAddons(order.orderId);
    const addonRows = await this.loadOrderAddonRows(order.orderId);
    const addons = addonRows.map((row) => {
      const mapped = this.mapOrderAddon(row);
      return {
        ...mapped,
        refundRuleText: REFUND_RULE_LABELS[mapped.refundRuleCode] ?? '',
        suggestArriveAt:
          isBeforeShowType(mapped.skuType) && mapped.serviceStartAt
            ? toIso(addMinutes(String(mapped.serviceStartAt).slice(0, 19), -SUGGEST_BUFFER_MINUTES))
            : null,
      };
    });
    return {
      orderId: String(order.orderId),
      orderNo: order.orderNo,
      slotStartAt: toIso(order.slotStartAt),
      addons,
      summary: {
        addonAmount: addons.filter((item) => item.active).reduce((sum, item) => sum + item.amount, 0),
        addonPaid: addons.filter((item) => item.active).reduce((sum, item) => sum + item.paidAmount, 0),
      },
      /** 到店加购口径：本期不提供线上购买入口 */
      onlinePurchasable: false,
      notice: '加购服务到店前台办理，本页仅展示可加购项与已购内容',
    };
  }

  /** 主题详情：可加购 SKU（只读，玩家端不承诺线上购买） */
  async listPublicThemeAddons(themeId: number, shopId: number) {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT ${SKU_COLUMNS} FROM addon_sku s
        WHERE s.shop_id = ? AND s.status = 'ONLINE' AND s.capacity_per_slot > 0
          AND (s.theme_id IS NULL OR s.theme_id = ?)
        ORDER BY s.sort_no, s.id`,
      [shopId, themeId],
    );
    return rows.map((row) => {
      const sku = this.mapStoreSku(row);
      return {
        id: sku.id,
        name: sku.name,
        skuType: sku.skuType,
        skuTypeLabel: SKU_TYPE_LABELS[sku.skuType],
        subtitle: sku.subtitle,
        price: sku.price,
        depositAmount: sku.depositAmount,
        durationMin: sku.durationMin,
        leadMinutes: sku.leadMinutes,
        sizes: sku.sizes,
        photosIncluded: sku.photosIncluded,
        refundRuleCode: sku.refundRuleCode,
        refundRuleText: REFUND_RULE_LABELS[sku.refundRuleCode] ?? '',
        buyMode: 'ONSITE' as const,
        buyModeText: '到店加购',
      };
    });
  }

  /**
   * 下单页：某场次的可加购项（只读）。
   * 显示本场余量、建议到场时间与售罄说明，玩家端不出现任何可点购买入口。
   */
  async listPublicSlotAddons(themeId: number, shopId: number, slotIdRaw: string) {
    const slotId = Number(slotIdRaw);
    if (!Number.isInteger(slotId) || slotId <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '场次参数不合法' });
    }
    const slot = await this.loadSlotWindow(slotId);
    const skus = await this.loadSellableSkus(shopId, themeId, slotId);
    return {
      slotId: String(slotId),
      slotStartAt: toIso(slot.startAt),
      slotEndAt: toIso(slot.endAt),
      addons: skus.map((sku) => {
        const plan = planServiceWindow({
          skuType: sku.skuType,
          durationMin: sku.durationMin,
          slotStartAt: slot.startAt,
          slotEndAt: slot.endAt,
        });
        const remaining = Math.max(0, sku.capacityPerSlot - sku.sold);
        return {
          id: sku.id,
          name: sku.name,
          skuType: sku.skuType,
          skuTypeLabel: SKU_TYPE_LABELS[sku.skuType] ?? sku.skuType,
          subtitle: sku.subtitle,
          price: sku.price,
          depositAmount: sku.depositAmount,
          durationMin: sku.durationMin,
          capacityPerSlot: sku.capacityPerSlot,
          remaining,
          soldOut: remaining <= 0,
          /** 售罄不隐藏：保留说明文案灰显（AC-CP-17） */
          soldOutText: remaining <= 0 ? '本场已约满，可到店咨询' : '',
          suggestArriveAt: plan.ok ? toIso(plan.suggestArriveAt) : null,
          serviceStartAt: plan.ok ? toIso(plan.serviceStartAt) : null,
          serviceEndAt: plan.ok ? toIso(plan.serviceEndAt) : null,
          blockedReason: plan.ok ? null : plan.message,
          refundRuleCode: sku.refundRuleCode,
          refundRuleText: REFUND_RULE_LABELS[sku.refundRuleCode] ?? '',
          buyMode: 'ONSITE' as const,
          buyModeText: '到店加购',
        };
      }),
      onlinePurchaseEnabled: await this.getOnlineAddonEnabled(shopId),
      notice: '加购服务到店在前台办理，本页只做展示，不线上收款',
    };
  }

  /** 线上加购开关：B2.7-1 固定 0（字段先落库，B2.7-3 接支付后再放开） */
  async getOnlineAddonEnabled(shopId: number): Promise<boolean> {
    const row = await this.db.queryOne<{ enabled: number }>(
      'SELECT addon_online_enabled AS enabled FROM shop_rule_config WHERE shop_id = ?',
      [shopId],
    );
    return Number(row?.enabled ?? 0) === 1;
  }

  // ---------------------------------------------------------------- 内部：查询与映射

  private mapStoreSku(row: Record<string, unknown>) {
    const skuType = String(row.skuType) as AddonSkuType;
    const refundRuleCode = String(row.refundRuleCode ?? defaultRefundRule(skuType)) as RefundRuleCode;
    return {
      id: String(row.id),
      themeId: row.themeId === null || row.themeId === undefined ? null : String(row.themeId),
      skuType,
      skuTypeLabel: SKU_TYPE_LABELS[skuType] ?? skuType,
      name: String(row.name ?? ''),
      subtitle: String(row.subtitle ?? ''),
      price: Number(row.price ?? 0),
      depositAmount: Number(row.depositAmount ?? 0),
      durationMin: Number(row.durationMin ?? 0),
      bufferMin: Number(row.bufferMin ?? 0),
      capacityPerSlot: Number(row.capacityPerSlot ?? 0),
      resourceType: (row.resourceType as AddonResourceType | null) ?? null,
      resourceTypeLabel: row.resourceType
        ? RESOURCE_TYPE_LABELS[String(row.resourceType) as AddonResourceType]
        : null,
      refundRuleCode,
      refundRuleText: REFUND_RULE_LABELS[refundRuleCode] ?? '',
      leadMinutes: Number(row.leadMinutes ?? 0),
      sizes: this.parseSizes(row.sizes),
      photosIncluded: Number(row.photosIncluded ?? 0),
      status: String(row.status ?? 'ONLINE'),
      sortNo: Number(row.sortNo ?? 0),
    };
  }

  private parseSizes(value: unknown): string[] {
    if (!value) return [];
    if (Array.isArray(value)) return value.map((item) => String(item));
    try {
      const parsed = JSON.parse(String(value)) as unknown;
      return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
    } catch {
      return [];
    }
  }

  /** 资源上限视图：同资源类型 ONLINE SKU 每场容量之和不得超资源上限 */
  private buildLimitView(
    resources: Array<{ resourceType: string; capacity: number; status?: string }>,
    skus: Array<{
      skuType: string;
      resourceType: string | null;
      capacityPerSlot: number;
      status: string;
    }>,
  ) {
    return ADDON_RESOURCE_TYPES.map((type) => {
      const totalCapacity = resources
        .filter((item) => item.resourceType === type && item.status !== 'INACTIVE')
        .reduce((sum, item) => sum + Number(item.capacity ?? 0), 0);
      const limit = referenceResourceCapacity(type, totalCapacity);
      const used = skus
        .filter((item) => item.status !== 'OFFLINE' && item.resourceType === type)
        .reduce((sum, item) => sum + Number(item.capacityPerSlot ?? 0), 0);
      return {
        resourceType: type,
        label: RESOURCE_TYPE_LABELS[type],
        resourceCapacity: totalCapacity,
        limit,
        used,
        overflow: used > limit,
      };
    });
  }

  private async loadSku(shopId: number, skuIdRaw: string): Promise<ShopSkuRow | null> {
    const skuId = Number(skuIdRaw);
    if (!Number.isInteger(skuId) || skuId <= 0) {
      return null;
    }
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT ${SKU_COLUMNS} FROM addon_sku s WHERE s.id = ? AND s.shop_id = ? AND s.status = 'ONLINE'`,
      [skuId, shopId],
    );
    if (!row) {
      return null;
    }
    const mapped = this.mapStoreSku(row);
    return {
      id: Number(mapped.id),
      shopId,
      themeId: mapped.themeId ? Number(mapped.themeId) : null,
      skuType: mapped.skuType,
      name: mapped.name,
      subtitle: mapped.subtitle,
      price: mapped.price,
      depositAmount: mapped.depositAmount,
      durationMin: mapped.durationMin,
      bufferMin: mapped.bufferMin,
      capacityPerSlot: mapped.capacityPerSlot,
      resourceType: mapped.resourceType,
      refundRuleCode: mapped.refundRuleCode,
      leadMinutes: mapped.leadMinutes,
      sizes: mapped.sizes,
      photosIncluded: mapped.photosIncluded,
      status: mapped.status,
      sortNo: mapped.sortNo,
    };
  }

  private async loadSellableSkus(shopId: number, themeId: number, slotId: number) {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT ${SKU_COLUMNS},
              COALESCE(c.sold, 0) AS sold
         FROM addon_sku s
         LEFT JOIN addon_slot_capacity c ON c.sku_id = s.id AND c.slot_id = ?
        WHERE s.shop_id = ? AND s.status = 'ONLINE' AND s.capacity_per_slot > 0
          AND (s.theme_id IS NULL OR s.theme_id = ?)
        ORDER BY s.sort_no, s.id`,
      [slotId, shopId, themeId],
    );
    return rows.map((row) => {
      const sku = this.mapStoreSku(row);
      return { ...sku, sold: Number(row.sold ?? 0) };
    });
  }

  private mapSkuOption(
    sku: ReturnType<AddonsService['mapStoreSku']> & { sold: number },
    order: Awaited<ReturnType<OrdersService['loadOrder']>>,
    slot: { startAt: string; endAt: string },
  ) {
    const plan = planServiceWindow({
      skuType: sku.skuType,
      durationMin: sku.durationMin,
      slotStartAt: slot.startAt,
      slotEndAt: slot.endAt,
    });
    const remaining = Math.max(0, sku.capacityPerSlot - sku.sold);
    return {
      ...sku,
      sold: sku.sold,
      remaining,
      soldOut: remaining <= 0,
      selectable: plan.ok && remaining > 0 && !ADDON_LOCKED_ORDER_STATUS.includes(order.status),
      blockedReason: plan.ok
        ? remaining <= 0
          ? '本场已约满，可到店咨询'
          : null
        : plan.message,
      serviceStartAt: toIso(plan.serviceStartAt),
      serviceEndAt: toIso(plan.serviceEndAt),
      suggestArriveAt: toIso(plan.suggestArriveAt),
    };
  }

  private async loadSlotWindow(slotId: number) {
    const row = await this.db.queryOne<{ id: number; startAt: string; endAt: string; status: string }>(
      `SELECT id, start_at AS startAt, end_at AS endAt, status FROM slot WHERE id = ?`,
      [slotId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '场次不存在' });
    }
    return {
      id: String(row.id),
      startAt: String(row.startAt).slice(0, 19),
      endAt: String(row.endAt).slice(0, 19),
      status: String(row.status),
    };
  }

  private async loadOrderAddonRows(orderId: number) {
    return this.db.query<Record<string, unknown>>(
      `SELECT a.id, a.sku_id AS skuId, a.sku_type AS skuType, a.sku_name AS skuName, a.qty,
              a.unit_price AS unitPrice, a.amount, a.deposit_amount AS depositAmount,
              a.paid_amount AS paidAmount, a.refunded_amount AS refundedAmount,
              a.refund_rule_code AS refundRuleCode, a.status, a.active_flag AS activeFlag,
              a.service_start_at AS serviceStartAt, a.service_end_at AS serviceEndAt,
              a.resource_id AS resourceId, a.cancel_reason AS cancelReason,
              a.fulfilled_at AS fulfilledAt, a.created_at AS createdAt,
              r.name AS resourceName,
              s.status AS skuStatus, s.name AS skuCurrentName
         FROM order_addon a
         LEFT JOIN addon_resource r ON r.id = a.resource_id
         LEFT JOIN addon_sku s ON s.id = a.sku_id
        WHERE a.order_id = ?
        ORDER BY a.id`,
      [orderId],
    );
  }

  private mapOrderAddon(row: Record<string, unknown>) {
    const skuStatus = String(row.skuStatus ?? 'OFFLINE');
    return {
      id: String(row.id),
      skuId: String(row.skuId),
      skuType: String(row.skuType) as AddonSkuType,
      skuTypeLabel: SKU_TYPE_LABELS[String(row.skuType) as AddonSkuType] ?? '',
      skuName: String(row.skuName ?? ''),
      qty: Number(row.qty ?? 0),
      unitPrice: Number(row.unitPrice ?? 0),
      amount: Number(row.amount ?? 0),
      depositAmount: Number(row.depositAmount ?? 0),
      paidAmount: Number(row.paidAmount ?? 0),
      refundedAmount: Number(row.refundedAmount ?? 0),
      refundRuleCode: String(row.refundRuleCode ?? 'R_TICKET') as RefundRuleCode,
      refundRuleText:
        REFUND_RULE_LABELS[String(row.refundRuleCode ?? 'R_TICKET') as RefundRuleCode] ?? '',
      status: String(row.status ?? 'PENDING'),
      statusText: ADDON_STATUS_LABELS[String(row.status)] ?? String(row.status),
      active: row.activeFlag === 1,
      serviceStartAt: toIso(row.serviceStartAt as string | null),
      serviceEndAt: toIso(row.serviceEndAt as string | null),
      resourceId: row.resourceId === null || row.resourceId === undefined ? null : String(row.resourceId),
      resourceName: String(row.resourceName ?? ''),
      cancelReason: String(row.cancelReason ?? ''),
      fulfilledAt: toIso(row.fulfilledAt as string | null),
      createdAt: toIso(row.createdAt as string | null),
      /** SKU 已下架但订单已购：显示原名 + 提示，不显示购买入口（AC-CP-18） */
      skuOffline: skuStatus !== 'ONLINE',
    };
  }

  private async loadAddonPayments(orderId: number) {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT ap.id, ap.order_addon_id AS orderAddonId, ap.amount,
              p.id AS paymentId, p.out_trade_no AS outTradeNo, p.provider, p.paid_at AS paidAt,
              p.collected_note AS collectedNote, u.nickname AS collectedByName
         FROM addon_payment ap
         JOIN payment_record p ON p.id = ap.payment_id
         LEFT JOIN user_account u ON u.id = p.collected_by
        WHERE ap.order_id = ?
        ORDER BY ap.id DESC`,
      [orderId],
    );
    return rows.map((row) => ({
      id: String(row.id),
      orderAddonId: String(row.orderAddonId),
      paymentId: String(row.paymentId),
      outTradeNo: String(row.outTradeNo ?? ''),
      provider: String(row.provider ?? ''),
      amount: Number(row.amount ?? 0),
      paidAt: toIso(row.paidAt as string | null),
      collectedNote: (row.collectedNote as string | null) ?? null,
      collectedByName: (row.collectedByName as string | null) ?? null,
    }));
  }

  // ---------------------------------------------------------------- 内部：容量

  /** 主闸门：每场每 SKU 条件更新，影响 0 行即超卖 */
  private async consumeSkuCapacity(
    runner: QueryRunner,
    shopId: number,
    slotId: number,
    sku: ShopSkuRow,
    qty: number,
  ): Promise<void> {
    await runner.query(
      `INSERT IGNORE INTO addon_slot_capacity (shop_id, slot_id, sku_id, capacity, sold)
       VALUES (?, ?, ?, ?, 0)`,
      [shopId, slotId, sku.id, sku.capacityPerSlot],
    );
    await runner.query('UPDATE addon_slot_capacity SET capacity = ? WHERE slot_id = ? AND sku_id = ?', [
      sku.capacityPerSlot,
      slotId,
      sku.id,
    ]);
    const reserved = (await runner.query(
      `UPDATE addon_slot_capacity
          SET sold = sold + ?
        WHERE slot_id = ? AND sku_id = ? AND sold + ? <= capacity`,
      [qty, slotId, sku.id, qty],
    )) as { affectedRows?: number };
    if (Number(reserved.affectedRows ?? 0) !== 1) {
      const rest = await runner.query(
        'SELECT capacity, sold FROM addon_slot_capacity WHERE slot_id = ? AND sku_id = ?',
        [slotId, sku.id],
      ) as Array<{ capacity: number; sold: number }>;
      const remaining = Math.max(0, Number(rest[0]?.capacity ?? 0) - Number(rest[0]?.sold ?? 0));
      throw new ConflictException({
        code: 40900,
        message: `「${sku.name}」本场刚被订走，剩 ${remaining} 位`,
      });
    }
  }

  /** 兜底闸门：每场每资源类型占用不超过资源位上限 */
  private async consumeResourceCapacity(
    runner: QueryRunner,
    shopId: number,
    slotId: number,
    sku: ShopSkuRow,
    qty: number,
    slot: { startAt: string; endAt: string },
  ): Promise<void> {
    const resourceType = sku.resourceType;
    if (!resourceType) {
      return;
    }
    const resource = await runner.query(
      `SELECT COALESCE(SUM(capacity), 0) AS total FROM addon_resource
        WHERE shop_id = ? AND resource_type = ? AND status = 'ACTIVE'`,
      [shopId, resourceType],
    ) as Array<{ total: number }>;
    const totalCapacity = Number(resource[0]?.total ?? 0);
    const slotDurationMin = Math.max(
      0,
      Math.round(
        (new Date(`${slot.endAt.replace(' ', 'T')}+08:00`).getTime() -
          new Date(`${slot.startAt.replace(' ', 'T')}+08:00`).getTime()) /
          60000,
      ),
    );
    const capacity = resourceCapacityFor({
      resourceType,
      totalCapacity,
      slotDurationMin,
    });
    if (capacity <= 0) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `门店尚未配置${RESOURCE_TYPE_LABELS[resourceType]}，暂不可加购`,
      });
    }
    await runner.query(
      `INSERT IGNORE INTO addon_resource_capacity
         (shop_id, slot_id, resource_type, capacity, sold)
       VALUES (?, ?, ?, ?, 0)`,
      [shopId, slotId, resourceType, capacity],
    );
    const reserved = (await runner.query(
      `UPDATE addon_resource_capacity
          SET sold = sold + ?
        WHERE slot_id = ? AND resource_type = ? AND sold + ? <= capacity`,
      [qty, slotId, resourceType, qty],
    )) as { affectedRows?: number };
    if (Number(reserved.affectedRows ?? 0) !== 1) {
      throw new ConflictException({
        code: 40900,
        message: `本场${RESOURCE_TYPE_LABELS[resourceType]}已约满，请选择其他场次或到店咨询`,
      });
    }
  }

  /** 释放容量（取消/退款）：两个闸门一起回退，且不低于 0 */
  private async releaseCapacity(
    runner: QueryRunner,
    shopId: number,
    slotId: number,
    skuId: number,
    qty: number,
  ): Promise<void> {
    await runner.query(
      `UPDATE addon_slot_capacity SET sold = GREATEST(sold - ?, 0)
        WHERE slot_id = ? AND sku_id = ?`,
      [qty, slotId, skuId],
    );
    const rows = await runner.query(
      'SELECT resource_type AS resourceType FROM addon_sku WHERE id = ? AND shop_id = ?',
      [skuId, shopId],
    ) as Array<{ resourceType: string | null }>;
    const resourceType = rows[0]?.resourceType;
    if (resourceType) {
      await runner.query(
        `UPDATE addon_resource_capacity SET sold = GREATEST(sold - ?, 0)
          WHERE slot_id = ? AND resource_type = ?`,
        [qty, slotId, resourceType],
      );
    }
  }

  private async pickResource(
    runner: QueryRunner,
    shopId: number,
    resourceType: AddonResourceType,
  ): Promise<number | null> {
    const rows = await runner.query(
      `SELECT id FROM addon_resource
        WHERE shop_id = ? AND resource_type = ? AND status = 'ACTIVE'
        ORDER BY sort_no, id LIMIT 1`,
      [shopId, resourceType],
    ) as Array<{ id: number }>;
    return rows[0] ? Number(rows[0].id) : null;
  }

  /** 面板/看板打开时的兜底释放：订单事务已释放的不会重复扣减（active_flag 条件更新保证） */
  private async releaseInvalidOrderAddons(orderId: number): Promise<void> {
    await this.addonRelease.releaseLazily(orderId);
  }

  private assertConfigRoles(user: AuthUser): void {
    if (!user.roles.includes(Role.SHOP_MANAGER)) {
      throw new ForbiddenException({
        code: 40300,
        message: '仅店长可维护加购服务与资源配置',
      });
    }
  }

  private isDuplicateKey(error: unknown): boolean {
    const errno = Number(
      (error as { errno?: number; driverError?: { errno?: number } })?.errno ??
        (error as { driverError?: { errno?: number } })?.driverError?.errno ??
        0,
    );
    const code = String(
      (error as { code?: string })?.code ??
        (error as { driverError?: { code?: string } })?.driverError?.code ??
        '',
    );
    return errno === 1062 || code === 'ER_DUP_ENTRY';
  }
}

const SKU_COLUMNS = `s.id, s.shop_id AS shopId, s.theme_id AS themeId, s.sku_type AS skuType,
    s.name, s.subtitle, s.price, s.deposit_amount AS depositAmount,
    s.duration_min AS durationMin, s.buffer_min AS bufferMin,
    s.capacity_per_slot AS capacityPerSlot, s.resource_type AS resourceType,
    s.refund_rule_code AS refundRuleCode, s.lead_minutes AS leadMinutes, s.sizes,
    s.photos_included AS photosIncluded, s.status, s.sort_no AS sortNo`;

export const ADDON_STATUS_LABELS: Record<string, string> = {
  PENDING: '待收款',
  PAID: '已收款',
  IN_SERVICE: '服务中',
  DONE: '已完成',
  CANCELLED: '已取消',
  REFUNDED: '已退款',
};
