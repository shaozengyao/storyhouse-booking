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
}

export interface ThemeRole {
  roleType: 'DM' | 'NPC' | 'HOST';
  count: number;
  difficulty?: string;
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
  filingStatus?: string;
  tags: string[];
  roles: ThemeRole[];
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

export interface Order {
  id: string;
  orderNo: string;
  shopId: string;
  slotId: string;
  mode: OrderMode;
  seats: number;
  contactName: string;
  contactPhone: string;
  totalAmount: number | null;
  depositAmount: number | null;
  paidAmount: number | null;
  refundedAmount: number | null;
  amountVisible?: boolean;
  status: OrderStatus;
  payExpireAt?: string | null;
  groupDeadline?: string | null;
  createdAt: string;
  slotStartAt?: string | null;
  checkinCode?: string | null;
  themeName?: string | null;
  roomName?: string | null;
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
    status: string;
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
}

export interface MaterialDraft {
  roleCards: Array<{ role: string; background: string; goal: string; secret: string }>;
  clueCards: Array<{ act: string; clue: string; timing: string }>;
  dmManual: { opening: string; flow: string[]; control: string[] };
}

export interface ComplianceRisk {
  type: string;
  level: 'LOW' | 'MEDIUM' | 'HIGH';
  snippet: string;
  suggestion: string;
}

export interface ComplianceResult {
  overall: 'PASS' | 'REVIEW' | 'REJECT';
  risks: ComplianceRisk[];
  needsHumanReview: boolean;
}
