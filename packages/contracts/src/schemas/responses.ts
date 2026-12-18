/**
 * 响应实体 schema（现网主要领域对象）。
 *
 * 字段与 packages/types 的既有类型对齐，金额单位：分；时间统一 ISO 字符串。
 * 采用 looseObject：现网在各端会按角色裁剪/追加字段，契约不收紧额外字段，避免把现状登记错。
 */
import { z } from 'zod';

const fen = () => z.number();
const time = () => z.string();

export const ShopSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  city: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  businessOpenTime: z.string().optional(),
  businessCloseTime: z.string().optional(),
  themeCount: z.number().optional(),
});

export const ThemeSchema = z.looseObject({
  id: z.string(),
  shopId: z.string(),
  shopName: z.string().optional(),
  name: z.string(),
  type: z.string().optional(),
  durationMin: z.number(),
  minPlayers: z.number(),
  maxPlayers: z.number(),
  ageMin: z.number().optional(),
  priceSeat: fen(),
  pricePackage: fen(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  coverUrl: z.string().optional(),
  nextSlotAt: z.string().nullable().optional(),
  aiEnabled: z.boolean().optional(),
});

export const ThemeAssetPackItemSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  fileName: z.string(),
  url: z.string(),
});

export const ThemeAssetPackCategorySchema = z.looseObject({
  key: z.enum(['COVER', 'GALLERY', 'PORTRAIT', 'COSTUME']),
  label: z.string(),
  items: z.array(ThemeAssetPackItemSchema),
});

/** 商家素材包：四类恒定返回，空类用空数组表达 */
export const ThemeAssetPackSchema = z.looseObject({
  themeId: z.string(),
  themeName: z.string(),
  shopId: z.string(),
  totalCount: z.number(),
  categories: z.array(ThemeAssetPackCategorySchema),
});

export const PublicSlotSchema = z.looseObject({
  id: z.string(),
  themeId: z.string(),
  themeName: z.string().optional(),
  roomId: z.string().optional(),
  roomName: z.string().optional(),
  startAt: time(),
  endAt: time(),
  saleMode: z.enum(['GROUP', 'PACKAGE', 'MIXED']),
  status: z.string(),
  seatPrice: fen(),
  packagePrice: fen(),
  minPlayers: z.number(),
  maxPlayers: z.number(),
  soldSeats: z.number(),
  remainingSeats: z.number(),
  groupDeadline: time().optional(),
  groupState: z.enum(['EMPTY', 'WAITING', 'READY']).optional(),
  orderable: z.boolean().optional(),
  orderBlockedReason: z.string().nullable().optional(),
  stateText: z.string().optional(),
  needPlayers: z.number().optional(),
});

export const OrderSchema = z.looseObject({
  id: z.string(),
  orderNo: z.string(),
  shopId: z.string(),
  slotId: z.string(),
  mode: z.enum(['GROUP', 'PACKAGE']),
  seats: z.number(),
  contactName: z.string(),
  contactPhone: z.string(),
  contactPhoneMasked: z.string().optional(),
  phoneVisible: z.boolean().optional(),
  canRevealPhone: z.boolean().optional(),
  totalAmount: fen().nullable(),
  depositAmount: fen().nullable().optional(),
  paidAmount: fen().nullable().optional(),
  refundedAmount: fen().nullable().optional(),
  amountVisible: z.boolean().optional(),
  status: z.string(),
  statusText: z.string().nullable().optional(),
  refundSubStatus: z.string().nullable().optional(),
  canRequestRefund: z.boolean().optional(),
  createdAt: time(),
  slotStartAt: z.string().nullable().optional(),
  checkinCode: z.string().nullable().optional(),
  checkedInAt: z.string().nullable().optional(),
  cancelReason: z.string().nullable().optional(),
  themeName: z.string().nullable().optional(),
  roomName: z.string().nullable().optional(),
  shopName: z.string().nullable().optional(),
});

export const OrderRefundItemSchema = z.looseObject({
  id: z.string().optional(),
  itemName: z.string(),
  itemTypeLabel: z.string(),
  ruleText: z.string(),
  amount: fen(),
  statusText: z.string(),
  rejectReason: z.string().nullable().optional(),
});

export const OrderDetailSchema = z.looseObject({
  order: OrderSchema,
  participants: z.array(
    z.looseObject({
      id: z.number(),
      name: z.string(),
      phoneMasked: z.string().nullable().optional(),
      isLead: z.union([z.boolean(), z.number()]),
      checkedInAt: z.string().nullable().optional(),
    }),
  ),
  payments: z.array(z.unknown()),
  refunds: z.array(z.unknown()),
  slot: z.unknown().nullable(),
});

export const CastingBoardSchema = z.looseObject({
  slot: z.unknown(),
  window: z.looseObject({
    operable: z.boolean(),
    blockedReason: z.string().nullable(),
    changeDeadline: z.string().nullable(),
  }),
  autoBatchId: z.string().nullable(),
  stats: z.looseObject({
    characterCount: z.number(),
    assignedCount: z.number(),
    orderCount: z.number(),
    pendingOrderCount: z.number(),
    unmatchedOrderCount: z.number(),
  }),
  characters: z.array(z.unknown()),
  orders: z.array(z.unknown()),
});

export const MiniMessageSchema = z.looseObject({
  id: z.string(),
  group: z.enum(['GROUP', 'ORDER', 'REFUND', 'CAST', 'SYSTEM']),
  sceneCode: z.string(),
  title: z.string(),
  body: z.string(),
  actionLabel: z.string(),
  actionType: z.enum(['SLOT', 'ORDER', 'NONE']),
  orderId: z.string().nullable(),
  slotId: z.string().nullable(),
  read: z.boolean(),
  createdAt: time(),
});

export const MiniMessageListSchema = z.looseObject({
  list: z.array(MiniMessageSchema),
  nextCursor: z.number().nullable(),
});

export const DailyOfferSchema = z.looseObject({
  offerId: z.string().nullable(),
  slotId: z.string(),
  themeId: z.string(),
  themeName: z.string(),
  themeType: z.string().optional(),
  roomName: z.string().optional(),
  startAt: time(),
  endAt: time(),
  saleMode: z.string(),
  minPlayers: z.number(),
  maxPlayers: z.number(),
  soldSeats: z.number(),
  remainingSeats: z.number(),
  groupDeadline: time().optional(),
  originalPriceFen: fen(),
  promoPriceFen: fen(),
  offerStatus: z.string().nullable(),
  slotStatus: z.string(),
  displayStatus: z.string(),
  exposureCount: z.number().optional(),
  clickCount: z.number().optional(),
  orderCount: z.number().optional(),
});

export const LoginResultSchema = z.looseObject({
  token: z.string(),
  user: z.looseObject({
    id: z.union([z.string(), z.number()]),
    nickname: z.string().optional(),
    role: z.string().optional(),
    roles: z.array(z.string()).optional(),
    shopIds: z.array(z.union([z.string(), z.number()])).optional(),
  }),
});

export const HealthStatusSchema = z.looseObject({
  status: z.string(),
  uptime: z.number().optional(),
  timestamp: z.string().optional(),
  checks: z.record(z.string(), z.unknown()).optional(),
});

export type Shop = z.infer<typeof ShopSchema>;
export type Theme = z.infer<typeof ThemeSchema>;
export type PublicSlot = z.infer<typeof PublicSlotSchema>;
export type Order = z.infer<typeof OrderSchema>;
export type OrderDetail = z.infer<typeof OrderDetailSchema>;
export type CastingBoard = z.infer<typeof CastingBoardSchema>;
export type MiniMessage = z.infer<typeof MiniMessageSchema>;
export type DailyOffer = z.infer<typeof DailyOfferSchema>;
export type LoginResult = z.infer<typeof LoginResultSchema>;
