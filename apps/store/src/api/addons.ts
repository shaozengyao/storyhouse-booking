import { http } from './http';
import type { OrderAddonItem } from '@storyhouse/types';

export interface AddonSkuConfig {
  id: string;
  themeId: string | null;
  skuType: string;
  skuTypeLabel: string;
  name: string;
  subtitle: string;
  price: number;
  depositAmount: number;
  durationMin: number;
  bufferMin: number;
  capacityPerSlot: number;
  resourceType: string | null;
  resourceTypeLabel: string | null;
  refundRuleCode: string;
  refundRuleText: string;
  leadMinutes: number;
  sizes: string[];
  photosIncluded: number;
  status: 'ONLINE' | 'OFFLINE' | string;
  sortNo: number;
}

export interface AddonResourceConfig {
  id: string;
  resourceType: string;
  resourceTypeLabel: string;
  name: string;
  capacity: number;
  status: 'ACTIVE' | 'INACTIVE' | string;
  sortNo: number;
}

export interface AddonLimit {
  resourceType: string;
  label: string;
  resourceCapacity: number;
  limit: number;
  used: number;
  overflow: boolean;
}

export interface AddonConfigResult {
  shopId: string;
  /** B2.7-3 线上预订开关（只做预订、到店付款，不接线上预付） */
  onlinePurchaseEnabled: boolean;
  onlineSwitchLocked: boolean;
  onlineSwitchText?: string;
  resources: AddonResourceConfig[];
  skus: AddonSkuConfig[];
  limits: AddonLimit[];
  themes: Array<{ id: string; name: string }>;
  meta: {
    skuTypes: Array<{ value: string; label: string }>;
    resourceTypes: Array<{ value: string; label: string }>;
    refundRules: Array<{ value: string; label: string }>;
  };
}

export interface SaveAddonConfigPayload {
  shopId?: string;
  skus: Array<{
    id?: string;
    name: string;
    skuType: string;
    themeId?: string | null;
    subtitle?: string;
    price: number;
    depositAmount?: number;
    durationMin?: number;
    bufferMin?: number;
    capacityPerSlot?: number;
    resourceType?: string | null;
    refundRuleCode?: string;
    leadMinutes?: number;
    sizes?: string[];
    photosIncluded?: number;
    status?: 'ONLINE' | 'OFFLINE';
    sortNo?: number;
  }>;
  resources?: Array<{
    id?: string;
    resourceType: string;
    name: string;
    capacity: number;
    status?: 'ACTIVE' | 'INACTIVE';
    sortNo?: number;
  }>;
  /** B2.7-3 线上预订开关：默认关，仅店长可改 */
  addonOnlineEnabled?: boolean;
}

export interface CashierAddonOption extends AddonSkuConfig {
  sold: number;
  remaining: number;
  soldOut: boolean;
  selectable: boolean;
  blockedReason: string | null;
  serviceStartAt: string | null;
  serviceEndAt: string | null;
  suggestArriveAt: string | null;
}

export interface CashierAddonResult {
  order: {
    orderId: string;
    orderNo: string;
    status: string;
    themeId: string;
    themeName: string;
    roomName: string;
    slotId: string;
    slotStartAt: string;
    slotEndAt: string;
    contactName: string;
    seats: number;
  };
  slot: { id: string; startAt: string; endAt: string; status: string };
  addons: OrderAddonItem[];
  payments: Array<{
    id: string;
    orderAddonId: string;
    paymentId: string;
    outTradeNo: string;
    provider: string;
    amount: number;
    paidAt: string | null;
    collectedNote: string | null;
    collectedByName: string | null;
  }>;
  summary: {
    addonAmount: number;
    addonPaid: number;
    addonDue: number;
    depositAmount: number;
    orderTotalAmount: number;
    orderPaidAmount: number;
    payable: boolean;
  };
  skuOptions: CashierAddonOption[];
}

export const addonsApi = {
  config: (shopId: string): Promise<AddonConfigResult> =>
    http.get<AddonConfigResult>('/store/addons', { shopId }),

  save: (payload: SaveAddonConfigPayload): Promise<AddonConfigResult> =>
    http.post<AddonConfigResult>('/store/addons', payload),

  orderAddons: (orderId: string): Promise<CashierAddonResult> =>
    http.get<CashierAddonResult>(`/store/cashier/orders/${orderId}/addons`),

  add: (
    orderId: string,
    payload: {
      skuId: string;
      qty: number;
      collectMode?: 'IMMEDIATE' | 'LATER';
      payMethod?: string;
      note?: string;
    },
    idempotencyKey: string,
  ): Promise<CashierAddonResult> =>
    http.post<CashierAddonResult>(`/store/cashier/orders/${orderId}/addons`, payload, {
      'Idempotency-Key': idempotencyKey,
    }),

  collect: (
    orderId: string,
    addonId: string,
    payload: { amount: number; payMethod: string; collectedNote?: string },
    idempotencyKey: string,
  ): Promise<CashierAddonResult> =>
    http.post<CashierAddonResult>(
      `/store/cashier/orders/${orderId}/addons/${addonId}/payments`,
      payload,
      { 'Idempotency-Key': idempotencyKey },
    ),

  setStatus: (
    orderId: string,
    addonId: string,
    payload: { status: 'IN_SERVICE' | 'DONE' | 'CANCELLED'; reason?: string },
  ): Promise<CashierAddonResult> =>
    http.post<CashierAddonResult>(
      `/store/cashier/orders/${orderId}/addons/${addonId}/status`,
      payload,
    ),

  /** B2.7-3 确认线上预订：RESERVED → PENDING（待收款），重复确认幂等 */
  confirm: (orderId: string, addonId: string): Promise<CashierAddonResult> =>
    http.post<CashierAddonResult>(`/store/cashier/orders/${orderId}/addons/${addonId}/confirm`, {}),

  /** B2.7-3 门店改价：50%–120% + 原因 ≥5 字 + 仅店长 */
  reprice: (
    orderId: string,
    addonId: string,
    payload: { unitPrice: number; reason: string },
  ): Promise<CashierAddonResult> =>
    http.post<CashierAddonResult>(
      `/store/cashier/orders/${orderId}/addons/${addonId}/reprice`,
      payload,
    ),
};
