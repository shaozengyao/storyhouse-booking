export interface Shop {
  id: string;
  name: string;
  city: string;
  address: string;
  phone?: string;
  businessOpenTime?: string;
  businessCloseTime?: string;
  status?: string;
}

export interface ThemeRole {
  roleType: string;
  count: number;
  difficulty: string;
}

export interface Theme {
  id: string;
  shopId: string;
  name: string;
  type: 'SCRIPT' | 'ESCAPE' | 'NPC_HALL' | string;
  durationMin: number;
  bufferMin: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin: number;
  pricePackage: number;
  priceSeat: number;
  depositType?: string;
  depositValue?: number;
  minDepositPerPerson?: number;
  description?: string;
  ageNotice?: string | null;
  filingStatus?: string;
  filingNo?: string | null;
  contentReviewStatus?: string;
  reviewStatus?: string;
  horrorLevel?: number;
  difficultyLevel?: number;
  sellingPoints?: string[] | string | null;
  aiEnabled?: number;
  publishedAt?: string | null;
  status?: string;
  tags?: string[];
  roles?: ThemeRole[];
  roomIds?: string[];
  coverUrl?: string | null;
  shopName?: string;
  assets?: Array<{ assetType: string; url: string }>;
  nextSlotAt?: string | null;
}

export interface Room {
  id: string;
  shopId: string;
  name: string;
  capacity: number;
  bufferMin: number;
  status: string;
  checklistTemplateId?: string | null;
  themeIds: string[];
  note?: string | null;
}

export interface Staff {
  id: string;
  name: string;
  phone?: string | null;
  employmentType: 'FULL' | 'PART' | string;
  perShowFee?: number | null;
  status: string;
  roleTypes: string[];
  skills: Array<{ themeId: string | null; roleType: string; difficulty: string }>;
  note?: string | null;
}

export interface Slot {
  id: string;
  slotId?: string;
  shopId: string;
  themeId: string;
  roomId: string;
  themeName: string;
  themeType: string;
  roomName: string;
  startAt: string;
  endAt: string;
  bufferEndAt: string;
  durationMin: number;
  bufferMin: number;
  saleMode: 'PACKAGE' | 'GROUP' | 'MIXED' | string;
  minPlayers: number;
  maxPlayers: number;
  packagePrice: number;
  seatPrice: number;
  depositType: string;
  depositValue: number;
  groupDeadline: string | null;
  soldSeats: number;
  remainingSeats: number;
  status: string;
  orderCount: number;
  pendingTaskCount: number;
  confirmedTaskCount: number;
  staffNames?: string | null;
  conflictReason?: string | null;
  note?: string | null;
  source?: string;
}

export interface SlotRole {
  roleType: string;
  count: number;
  difficulty: string;
}

export interface SlotDetail {
  slot: Slot;
  roles: SlotRole[];
  tasks: TaskItem[];
  orders: Array<Record<string, unknown>>;
  checklists: Array<{ type: string; status: string; completedAt: string | null }>;
  logs: Array<{ action: string; reason: string | null; actorRole: string | null; createdAt: string }>;
}

export interface Order {
  id: string;
  orderNo: string;
  shopId: string;
  slotId: string;
  mode: 'PACKAGE' | 'GROUP' | string;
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
  status: string;
  refundStatus: string;
  channel: string;
  groupDeadline: string | null;
  payExpireAt: string | null;
  paidAt: string | null;
  checkedInAt: string | null;
  cancelReason: string | null;
  rescheduleCount: number;
  createdAt: string;
  slotStartAt: string;
  slotEndAt: string;
  slotStatus: string;
  themeId: string;
  themeName: string;
  roomName: string;
  minPlayers: number;
  maxPlayers: number;
  soldSeats: number;
  canCheckin?: boolean;
}

export interface TaskItem {
  id: string;
  shopId: string;
  slotId: string;
  staffId: string;
  staffName: string;
  employmentType?: string;
  roleType: string;
  characterName?: string | null;
  difficulty: string;
  feeType: string;
  feeAmount: number;
  status: string;
  /** 冲突挂起子态（OPEN 上）：NONE/PENDING/RELEASED */
  conflictHold?: 'NONE' | 'PENDING' | 'RELEASED';
  holdByStaffId?: string | null;
  holdByStaffName?: string | null;
  holdExpiresAt?: string | null;
  confirmAt?: string | null;
  checkinAt?: string | null;
  declineReason?: string | null;
  slotStartAt: string;
  slotEndAt: string;
  slotStatus: string;
  themeName: string;
  themeType?: string;
  roomName: string;
}

export interface ChecklistItem {
  itemKey: string;
  label: string;
  groupName: string;
  required: boolean;
  checked: boolean;
  checkedAt?: string | null;
  note?: string | null;
  photoUrl?: string | null;
}

export interface ChecklistDetail {
  recordId: string;
  slotId: string;
  type: string;
  status: string;
  completedAt: string | null;
  themeName: string;
  roomName: string;
  slotStartAt: string;
  slotStatus: string;
  progress: { total: number; checked: number; required: number; requiredChecked: number };
  groups: Array<{ name: string; items: ChecklistItem[] }>;
  items: ChecklistItem[];
}

export interface ReportOverview {
  date: string;
  kpis: {
    todaySlots: number;
    publishedSlots: number;
    todayOrders: number;
    occupancyRate: number;
    groupSuccessRate: number;
    revenue: number;
    avgTicket: number;
  };
  pending: Record<string, number>;
  timeline: Array<{
    id: string;
    themeName: string;
    roomName: string;
    startAt: string;
    endAt: string;
    status: string;
    soldSeats: number;
    maxPlayers: number;
    saleMode: string;
    orderCount: number;
    pendingTasks: number;
  }>;
}

export interface OccupancyRow {
  date: string;
  slots: number;
  openedSlots: number;
  cancelledSlots: number;
  capacity: number;
  soldSeats: number;
  attendance: number;
  occupancyRate: number;
  emptyRate: number;
}

export interface ThemeReportRow {
  themeId: string;
  themeName: string;
  type: string;
  slots: number;
  soldSeats: number;
  capacity: number;
  revenue: number;
  occupancyRate: number;
}

export interface PublicSlot {
  id: string;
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
  packagePrice: number;
  seatPrice: number;
  depositType: string;
  depositValue: number;
  groupDeadline: string | null;
  status: string;
  groupState: 'READY' | 'EMPTY' | 'WAITING';
}

/** PS-37 五个待办 chip（§7.0.1 R6：保持 5 个，无 pendingReset） */
export interface MultiShopPending {
  grouping: number;
  diff1: number;
  missingDm: number;
  pendingStart: number;
  refundPending: number;
}

export interface MultiShopRow {
  shopId: string;
  shopName: string;
  city: string;
  state: 'OK' | 'EMPTY';
  todaySlots: number;
  occupancyRate: number;
  emptySlots: number;
  todayOrders: number;
  grossRevenue: number;
  refundAmount: number;
  netRevenue: number;
  pending: MultiShopPending;
  pendingTotal: number;
  anomalyFlags: string[];
}

export interface MultiShopOverview {
  date: string;
  shopCount: number;
  summary: {
    shopCount: number;
    todaySlots: number;
    avgOccupancy: number;
    pendingTotal: number;
    anomalyShops: number;
    updatedAt: string;
  };
  shops: MultiShopRow[];
}

export interface AttributionRow {
  key: string;
  label: string;
  orders: number;
  paidOrders: number;
  confirmedOrders: number;
  paidRate: number;
  confirmRate: number;
  insufficientSample: boolean;
  amount?: number;
  netAmount?: number;
}

export interface AttributionResult {
  from: string;
  to: string;
  groupBy: 'material' | 'channel' | 'card';
  amountVisible: boolean;
  sampleSize: number;
  insufficientSample: boolean;
  updatedAt: string;
  rows: AttributionRow[];
}

/** B2.5 C-10 分享漏斗（看板「来源归因」第二个子视图） */
export interface ShareFunnelRow {
  key: string;
  themeName?: string;
  shares: number;
  opens: number;
  visitors: number;
  orders: number;
  paidOrders: number;
  conversionRate: number;
}

export interface ShareFunnelResult {
  from: string;
  to: string;
  amountVisible: boolean;
  updatedAt: string;
  summary: {
    shares: number;
    opens: number;
    visits: number;
    visitors: number;
    uniqueVisitors: number;
    orders: number;
    paidOrders: number;
    conversionRate: number;
    insufficientSample: boolean;
  };
  byCard: ShareFunnelRow[];
  byTheme: ShareFunnelRow[];
  byDay: Array<{
    day: string;
    shares: number;
    opens: number;
    orders: number;
    paidOrders: number;
  }>;
}

export interface AttributionCell {
  key: string;
  label: string;
  orders: number;
  paidOrders: number;
  confirmedOrders: number;
  confirmRate: number | null;
  insufficientSample: boolean;
  amount?: number;
  netAmount?: number;
}

export interface AttributionMatrixRow {
  key: string;
  label: string;
  orders: number;
  paidOrders: number;
  confirmedOrders: number;
  cells: AttributionCell[];
  amount?: number;
  netAmount?: number;
}

export interface AttributionMatrix {
  from: string;
  to: string;
  groupBy: 'material' | 'channel' | 'card';
  amountVisible: boolean;
  updatedAt: string;
  sampleThreshold: number;
  columns: Array<{ key: string; label: string }>;
  rows: AttributionMatrixRow[];
  totals: {
    orders: number;
    paidOrders: number;
    confirmedOrders: number;
    confirmRate: number | null;
    insufficientSample: boolean;
    netAmount?: number;
  };
  boardRevenue?: number;
  revenueDiff?: number;
  consistent: boolean;
}

export interface AttributionOrderRow {
  orderNo: string;
  createdAt: string;
  themeName: string;
  seats: number;
  netAmount: number;
  status: string;
  channelLabel: string;
  groupLabel: string;
  phoneMasked: string;
}

export interface AttributionOrdersResult {
  page: number;
  pageSize: number;
  total: number;
  rows: AttributionOrderRow[];
}

export interface SlotReminderState {
  state: 'UNREMINDED' | 'REMINDED' | 'READ';
  lastAt: string | null;
  source: 'AUTO' | 'MANUAL' | null;
  sceneCode: string | null;
  remindAgainAt: string | null;
}

export interface SlotReminderLog {
  id: string;
  sceneCode: string;
  source: 'AUTO' | 'MANUAL';
  sentAt: string | null;
  readAt: string | null;
  createdAt: string | null;
}
