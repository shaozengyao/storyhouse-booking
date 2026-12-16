/** 跨端共享领域类型（字段与 DBA schema 对齐，金额单位：分） */

export interface ApiEnvelope<T> {
  code: number;
  message: string;
  data: T;
  traceId: string;
}

export interface Paged<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Shop {
  id: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  businessOpenTime: string;
  businessCloseTime: string;
  /** 可售主题数（B2.5 门店页） */
  themeCount?: number;
}

/** 员工排班口径：仅门店端使用，不得下发玩家端（玩家角色模型属 B2.6） */
export interface ThemeRole {
  roleType: 'DM' | 'NPC' | 'HOST';
  count: number;
  difficulty?: string;
}

/** 主题素材：COVER 封面 / GALLERY 剧照 */
export interface ThemeAsset {
  assetType: 'COVER' | 'GALLERY' | 'COSTUME' | 'OTHER' | string;
  url: string;
}

/** 本场演职人员数量：只给数量，不暴露 DM/NPC/HOST 与难度 A/B/C */
export interface ThemeCastSummary {
  count: number;
}

export interface Theme {
  id: string;
  shopId: string;
  shopName?: string;
  name: string;
  type: string;
  durationMin: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin: number;
  priceSeat: number;
  pricePackage: number;
  description: string;
  ageNotice?: string;
  /** 恐怖度 / 难度 0–5（PL-03） */
  horrorLevel?: number;
  difficultyLevel?: number;
  /** 卖点最多 3 条，后端按 `|` 拆分后下发 */
  sellingPoints?: string[];
  /** 备案编号：仅 filingStatus=FILED 时下发 */
  filingNo?: string | null;
  filingStatus?: string;
  /** 主题级 AI 开关：关闭后小程序不展示 AI 入口（D-25） */
  aiEnabled?: boolean;
  tags: string[];
  castSummary?: ThemeCastSummary;
  assets?: ThemeAsset[];
  coverUrl?: string;
  nextSlotAt?: string | null;
  slots?: PublicSlot[];
}

export type SlotStatus =
  | 'DRAFT'
  | 'PUBLISHED'
  | 'LOCKED'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'RESETTING'
  | 'DONE'
  | 'CANCELLED';

export type GroupState = 'EMPTY' | 'WAITING' | 'READY';

export interface PublicSlot {
  id: string;
  themeId: string;
  themeName?: string;
  roomId: string;
  roomName: string;
  startAt: string;
  endAt: string;
  saleMode: 'GROUP' | 'PACKAGE' | 'MIXED';
  status: SlotStatus;
  seatPrice: number;
  packagePrice: number;
  /** 定金类型：RATE=按比例，FIXED=固定金额（分）；玩家端定金预览用 */
  depositType?: 'RATE' | 'FIXED';
  depositValue?: number;
  minPlayers: number;
  maxPlayers: number;
  soldSeats: number;
  remainingSeats: number;
  groupDeadline: string;
  groupState: GroupState;
}

export type OrderMode = 'GROUP' | 'PACKAGE';
export type OrderStatus =
  | 'PENDING_PAY'
  | 'PENDING_GROUP'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REFUNDING'
  | 'REFUNDED'
  | 'NO_SHOW';

/** 玩家端对外 7 态（内部 10 态不外泄，PRD v2 §7.2） */
export type PlayerOrderStatus =
  | 'TO_PAY'
  | 'GROUPING'
  | 'UPCOMING'
  | 'ONGOING'
  | 'FINISHED'
  | 'MISSED'
  | 'CLOSED';

export type PlayerRefundSubStatus = 'NONE' | 'REQUESTED' | 'PENDING' | 'DONE' | 'FAILED' | 'REJECTED';

export interface Order {
  id: string;
  orderNo: string;
  shopId: string;
  slotId: string;
  mode: OrderMode;
  seats: number;
  contactName: string;
  contactPhone: string;
  contactPhoneMasked?: string;
  phoneVisible?: boolean;
  canRevealPhone?: boolean;
  totalAmount: number | null;
  depositAmount: number | null;
  paidAmount: number | null;
  refundedAmount: number | null;
  amountVisible?: boolean;
  /** 门店端为内部状态，玩家端为对外 7 态 */
  status: OrderStatus | PlayerOrderStatus;
  statusText?: string | null;
  refundSubStatus?: PlayerRefundSubStatus | null;
  refundSubStatusText?: string | null;
  /** C-04：撤回后不可再次申请（规格风险项），false 时客户端隐藏「申请取消」 */
  canRequestRefund?: boolean;
  payExpireAt?: string | null;
  groupDeadline?: string | null;
  createdAt: string;
  slotStartAt?: string | null;
  checkinCode?: string | null;
  checkinExpireAt?: string | null;
  checkedInAt?: string | null;
  /** 取消原因（玩家端取消/流局说明） */
  cancelReason?: string | null;
  themeName?: string | null;
  roomName?: string | null;
  /** 门店名（B2.5 C-08：订单卡与详情展示、跨店分组） */
  shopName?: string | null;
}

export interface OrderDetail {
  order: Order;
  participants: Array<{
    id: number;
    name: string;
    phoneMasked?: string | null;
    isLead: boolean | number;
    checkedInAt?: string | null;
  }>;
  payments: Array<{
    id: number;
    outTradeNo: string;
    payType: string;
    amount: number | null;
    status: string;
    paidAt?: string | null;
    providerTxnId?: string | null;
  }>;
  refunds: Array<{
    id: number;
    refundNo: string;
    amount: number | null;
    reason: string;
    /** 玩家侧为 REQUESTED/PENDING/DONE/FAILED/REJECTED */
    status: string;
    statusText?: string | null;
    rejectReason?: string | null;
    requestedAt?: string | null;
    approvedAt?: string | null;
    retryCount?: number;
    finishedAt?: string | null;
  }>;
  slot: {
    id: string;
    themeName: string;
    roomName: string;
    startAt: string;
    endAt: string;
    groupDeadline?: string | null;
    minPlayers: number;
    maxPlayers: number;
    soldSeats: number;
    status: string;
  } | null;
}

export type AiCapability = 'AI-01' | 'AI-03' | 'AI-07' | 'AI-08';

export type AiTaskStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'REJECTED';

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  images: number;
  latencyMs: number;
}

export interface AiModeration {
  passed: boolean;
  hits: string[];
}

export interface AiResult<T = unknown> {
  requestId: string;
  capability: AiCapability;
  status: AiTaskStatus;
  result: T;
  moderation: AiModeration;
  usage: AiUsage;
  cost: number;
  provider: string;
  model: string;
  promptVersion: string;
}

export interface TryonResult {
  images: Array<{ url: string; width: number; height: number; watermark: string }>;
  roleName: string;
  style: string;
}

export interface ShareCardResult {
  title: string;
  copy: string;
  imageUrl: string;
  width: number;
  height: number;
  slotId: string;
  shareId: string;
  shareNo?: string;
  shareUrl?: string;
  qrScene?: string;
  qrCodeId?: string | null;
}

export type MaterialItemType = 'ROLE_CARD' | 'CLUE_CARD' | 'DM_MANUAL' | 'RISK_NOTE';
export type MaterialItemStatus = 'DRAFT' | 'ADOPTED' | 'DISCARDED';

export interface MaterialItem {
  id: number;
  assetId: number;
  itemType: MaterialItemType;
  actNo: number | null;
  seqNo: number;
  title: string | null;
  content: string;
  contentRevised: string | null;
  status: MaterialItemStatus;
  printReady: number;
}

export interface MaterialDraft {
  roleCards: Array<{ role: string; background: string; goal: string; secret: string }>;
  clueCards: Array<{ act: string; clue: string; timing: string }>;
  dmManual: { opening: string; flow: string[]; control: string[]; qa: string[]; closing: string };
  riskNotes: string[];
}

export interface MaterialDraftResult extends MaterialDraft {
  assetNo: string;
  versionNo: number;
  requestId: string;
  themeId: string;
  themeName: string;
  model: string;
  promptVersion: string;
  status: 'DRAFT' | 'ADOPTED' | 'DISCARDED';
  createdAt?: string;
  items: MaterialItem[];
}

export interface MaterialReviewResult {
  assetNo: string;
  status: 'ADOPTED' | 'DISCARDED';
  items: MaterialItem[];
  adoptedAt: string | null;
}

export interface ComplianceRisk {
  type: string;
  level: 'LOW' | 'MEDIUM' | 'HIGH';
  snippet: string;
  suggestion: string;
}

export interface ComplianceCheck {
  key: 'SENSITIVE' | 'AGE' | 'COPYRIGHT';
  label: string;
  status: 'PASS' | 'WARN' | 'REJECT';
  detail: string;
}

export interface ComplianceResult {
  overall: 'PASS' | 'REVIEW' | 'REJECT';
  risks: ComplianceRisk[];
  needsHumanReview: boolean;
  checks: ComplianceCheck[];
  assetNo?: string;
  requestId?: string;
  checkedAt?: string;
  themeName?: string;
}

export interface ComplianceRecord {
  assetNo: string;
  requestId: string | null;
  themeId: string | null;
  themeName: string | null;
  overall: 'PASS' | 'REVIEW' | 'REJECT';
  riskCount: number;
  riskTypes: string[];
  checkedAt: string;
  operator: string | null;
}

export interface ShareVisitResult {
  shareNo: string;
  shareLinkId: number;
  slotId: string;
  themeId: string;
  shopId: string;
  openCount: number;
  visitorCount: number;
  orderCount: number;
}

export interface QrResolveResult {
  qrCodeId: string;
  scene: string;
  shopId: string;
  themeId: string | null;
  material: string;
  channel: string;
  campaignCode: string | null;
}

export interface DailyOffer {
  offerId: string | null;
  slotId: string;
  themeId: string;
  themeName: string;
  themeType: string;
  roomName: string;
  startAt: string;
  endAt: string;
  saleMode: string;
  minPlayers: number;
  maxPlayers: number;
  soldSeats: number;
  remainingSeats: number;
  groupDeadline: string;
  originalPriceFen: number;
  promoPriceFen: number;
  offerStatus: 'DRAFT' | 'PUBLISHED' | 'OFFLINE' | 'EXPIRED' | null;
  slotStatus: SlotStatus;
  displayStatus: 'GROUPABLE' | 'PACKAGE' | 'FULL' | 'CLOSED' | 'GROUPED';
  exposureCount: number;
  clickCount: number;
  orderCount: number;
  slot?: PublicSlot;
}

// ---------------------------------------------------------------- B1-2 消息中心（PL-17）

export type MiniMessageGroup = 'GROUP' | 'ORDER' | 'REFUND' | 'SYSTEM';

export interface MiniMessage {
  id: string;
  group: MiniMessageGroup;
  sceneCode: string;
  title: string;
  body: string;
  actionLabel: string;
  actionType: 'SLOT' | 'ORDER' | 'NONE';
  orderId: string | null;
  slotId: string | null;
  read: boolean;
  createdAt: string;
}

export interface MiniMessageList {
  list: MiniMessage[];
  nextCursor: number | null;
}

export interface UnreadCount {
  count: number;
  groups: Record<string, number>;
}
