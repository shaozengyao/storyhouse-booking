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

/** 玩家端运营位（AC-B31-10）：只下发生效期内且已发布的内容 */
export interface PromoBannerItem {
  id: string;
  scopeType: 'PLATFORM' | 'TENANT' | 'SHOP' | string;
  position: string;
  title: string;
  imageUrl: string;
  linkType: 'NONE' | 'THEME' | 'SLOT' | 'ACTIVITY' | 'PAGE' | string;
  linkValue: string | null;
  /** SLOT 跳转补全：仅当场次属于当前门店时下发所属主题 */
  linkThemeId: string | null;
  sortNo: number;
  startAt: string;
  endAt: string;
}

export interface PromoBannerList {
  list: PromoBannerItem[];
  total: number;
  position: string;
  limit: number;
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

/** 角色服装：门店实拍为准；价格仅到店口径，不做线上加购（Q-10） */
export interface ThemeCostume {
  id: string;
  name: string;
  imageUrl?: string | null;
  rentable: boolean;
  sizes?: string;
  /** 门店加价（分），0 表示不加价 */
  priceDelta: number;
  sortNo?: number;
  status?: 'ONLINE' | 'OFFLINE';
}

/** 玩家角色卡：不含剧透；与员工排班口径分开口径（B2.6） */
export interface ThemeCharacter {
  id: string;
  name: string;
  genderHint: 'MALE' | 'FEMALE' | 'ANY' | string;
  archetype: string;
  summary: string;
  bio: string;
  /** 扮演难度 1-5 */
  difficulty: number;
  fitTags: string[];
  isCrossGender: boolean;
  emotionalLine: 'NONE' | 'LIGHT' | 'HEAVY' | string;
  /** 互动/接触强度 0-3 */
  intimacyLevel: number;
  portraitUrl?: string | null;
  costumeCount: number;
  /** 有上架服装才允许模板试装 */
  tryonable: boolean;
  costumes: ThemeCostume[];
}

/** B2.7-1 主题可加购项（玩家端只读）：到店加购，不承诺线上购买 */
export interface ThemeAddonSku {
  id: string;
  name: string;
  skuType: string;
  skuTypeLabel: string;
  subtitle: string;
  price: number;
  depositAmount: number;
  durationMin: number;
  leadMinutes: number;
  sizes: string[];
  photosIncluded: number;
  refundRuleCode: string;
  refundRuleText: string;
  /** B2.7-3：门店开启线上预订后为 ONLINE（在线预订 · 到店付款），否则到店加购 */
  onlineReservable?: boolean;
  buyMode: 'ONSITE' | 'ONLINE';
  buyModeText: string;
}

/** B2.7-1 下单页可加购项（带本场余量与建议到场时间） */
export interface ThemeSlotAddon extends ThemeAddonSku {
  capacityPerSlot: number;
  remaining: number;
  soldOut: boolean;
  soldOutText: string;
  suggestArriveAt: string | null;
  serviceStartAt: string | null;
  serviceEndAt: string | null;
  blockedReason: string | null;
}

/** B2.7-1 订单加购项（玩家端/门店端共用视图） */
export interface OrderAddonItem {
  id: string;
  skuId: string;
  skuType: string;
  skuTypeLabel: string;
  skuName: string;
  qty: number;
  /** B2.7-3：玩家选择的尺码（无尺码服务为空串） */
  size?: string;
  /** B2.7-3：玩家备注（门店可见） */
  note?: string;
  unitPrice: number;
  /** B2.7-3 改价基准原单价（分）：门店连续改价均按该值校验 50%–120% */
  originalUnitPrice?: number;
  amount: number;
  depositAmount: number;
  paidAmount: number;
  refundedAmount?: number;
  refundRuleCode: string;
  status: string;
  statusText: string;
  /** B2.7-3：ONSITE 到店加购 / ONLINE 玩家线上预订 */
  source?: string;
  onlineReserved?: boolean;
  /** 门店面板：RESERVED 需要先确认再收款 */
  needsConfirm?: boolean;
  /** 玩家端：未确认的预订可自行取消 */
  canCancel?: boolean;
  cancelHint?: string;
  /** 预订保留截止（默认开场时间） */
  reserveExpireAt?: string | null;
  confirmedAt?: string | null;
  active: boolean;
  serviceStartAt: string | null;
  serviceEndAt: string | null;
  resourceId: string | null;
  resourceName: string;
  cancelReason: string;
  fulfilledAt: string | null;
  createdAt: string | null;
  /** SKU 已下架：历史订单仍显示原名与金额（AC-CP-18） */
  skuOffline: boolean;
  refundRuleText?: string;
  suggestArriveAt?: string | null;
}

/** 选角意愿（只登记，不锁座；门店未确认时只显示「已登记」） */ export interface CharacterIntentItem {
  characterId: string;
  name: string;
  archetype: string;
  rank: number;
  status: string;
  statusText: string;
}

export interface CharacterIntentOrder {
  orderId: string;
  orderNo: string;
  themeId: string;
  themeName: string;
  shopName?: string;
  slotId: string;
  slotStartAt: string | null;
  orderStatus: string;
  characters: Array<{
    id: string;
    name: string;
    archetype: string;
    difficulty: number;
    portraitUrl?: string | null;
    costumeCount: number;
    tryonable: boolean;
  }>;
  intents: CharacterIntentItem[];
  editNo: number;
  editable: boolean;
  editDeadline: string | null;
  blockedReason: string | null;
  /** B2.6 二期：订单维度角色 5 态 */
  castState?: PlayerCastState;
  castStateText?: string;
  castHint?: string;
  /** 门店拒绝后的结果标签（不新增状态，仍属 5 态） */
  unmatched?: boolean;
  unmatchedReason?: string;
  /** 已分配的角色卡（未分配时为 null） */
  cast?: OrderCastCharacter | null;
  changeUsed?: boolean;
  changeEditable?: boolean;
  changeBlockedReason?: string | null;
  changeDeadline?: string | null;
}

/** 玩家端角色 5 态：未登记 / 已登记 / 已分配 / 已更换 / 已释放 */
export type PlayerCastState = 'NOT_REGISTERED' | 'REGISTERED' | 'ASSIGNED' | 'CHANGED' | 'RELEASED';

/** 订单已分配的角色卡 + 更换申请状态 */
export interface OrderCastCharacter {
  id: string;
  name: string;
  archetype: string;
  portraitUrl?: string | null;
  costumeCount: number;
  changeRequested: boolean;
  changeUsed: boolean;
  changeEditable: boolean;
  changeBlockedReason: string | null;
  changeDeadline: string | null;
}

/** 订单维度角色状态（GET /mini/orders/:orderId/character） */
export interface OrderCharacterState {
  orderId: string;
  orderNo: string;
  orderStatus: string;
  themeId: string;
  themeName: string;
  shopName?: string;
  slotId: string;
  slotStartAt: string | null;
  state: PlayerCastState;
  stateText: string;
  stateHint: string;
  /** 门店拒绝且未分配：结果标签「未匹配」 */
  unmatched: boolean;
  unmatchedReason: string;
  character: OrderCastCharacter | null;
  change: {
    used: boolean;
    requested: boolean;
    reason: string;
    editable: boolean;
    blockedReason: string | null;
    deadline: string | null;
  };
  intents: Array<{ characterId: string; name: string; archetype: string; rank: number }>;
  edit: {
    editNo: number;
    editable: boolean;
    blockedReason: string | null;
    deadline: string | null;
  };
}

/** 道具箱状态：未核销 / 已核销待发卡 / 已发卡 / 已散场 / 未到场 / 已取消 */
export type PlayerBoxState =
  | 'LOCKED'
  | 'PENDING_CARD'
  | 'READY'
  | 'FINISHED'
  | 'MISSED'
  | 'CLOSED';

/** 本场角色卡（GET /mini/orders/:orderId/box）：台词/任务无内容模型，不下发 */
export interface MiniBoxRoleCard {
  characterId: string;
  name: string;
  archetype: string;
  summary: string;
  portraitUrl: string | null;
  /** 无立绘时前端走文字卡兜底 */
  assetMissing: boolean;
  tags: string[];
  cardNo: string;
  costumes: Array<{
    name: string;
    imageUrl: string | null;
    sizes: string;
    rentable: boolean;
  }>;
  issuedAt: string | null;
}

export interface MiniOrderBox {
  orderId: string;
  orderNo: string;
  shopName: string;
  themeId: string;
  themeName: string;
  slotId: string;
  slotStartAt: string | null;
  roomName: string;
  seats: number;
  playerStatus: PlayerOrderStatus;
  playerStatusText: string;
  checkedInAt: string | null;
  checkinCode: string | null;
  box: {
    state: PlayerBoxState;
    stateText: string;
    hint: string;
    opened: boolean;
    openedAt: string | null;
    lockedReason: string;
  };
  card: MiniBoxRoleCard | null;
}

/** 门店选角工作台：本场分配 + 意愿清单 */
export interface CastingBoardCast {
  castId: string;
  orderId: string;
  orderNo: string;
  playerName: string;
  characterId: string;
  characterName: string;
  changeRequested: boolean;
  changeRejected?: boolean;
  changeReason: string;
  /** 门店拒绝更换申请的原因（保留角色，玩家可见） */
  changeRejectReason?: string;
  /** INTENT / MANUAL / ONSITE / AUTO（AUTO 可整批撤销） */
  source: string;
  autoBatch: string | null;
  assignedAt: string | null;
}

export interface CastingBoardCharacter {
  id: string;
  name: string;
  archetype: string;
  difficulty: number;
  portraitUrl?: string | null;
  cast: CastingBoardCast | null;
}

export interface CastingBoardOrder {
  orderId: string;
  orderNo: string;
  playerName: string;
  orderStatus: string;
  seats: number;
  intents: Array<{ characterId: string; name: string; archetype: string; rank: number }>;
  cast: CastingBoardCast | null;
  stateText: string;
  /** 付款状态：UNPAID / PARTIAL / PAID */
  payStatus: 'UNPAID' | 'PARTIAL' | 'PAID';
  /** 金额仅对可见金额的角色下发（DM 为 null） */
  paidAmount: number | null;
  totalAmount: number | null;
  /** 门店已拒绝（未分配） */
  rejected: boolean;
  rejectReason: string;
}

/** 一键按第一意愿分配的结果：成功项 + 冲突项 + 被拒绝跳过项（需二次确认覆盖） */
export interface CastingAutoAssignResult {
  autoBatchId: string | null;
  overrideReject: boolean;
  assigned: Array<{
    orderId: string;
    orderNo: string;
    playerName: string;
    characterId: string;
    characterName: string;
    rank: number;
  }>;
  conflicts: Array<{
    orderId: string;
    orderNo: string;
    playerName: string;
    characterId: string;
    characterName: string;
    rank: number;
    reason: string;
  }>;
  skippedRejected: Array<{
    orderId: string;
    orderNo: string;
    playerName: string;
    characterId: string;
    characterName: string;
    rank: number;
    reason: string;
  }>;
  stats: { assignedCount: number; conflictCount: number; skippedRejectedCount: number };
}

/** 撤销一键分配的结果 */
export interface CastingUndoResult {
  autoBatchId: string;
  undone: Array<{ orderId: string; characterId: string; characterName: string }>;
  stats: { undoneCount: number };
}

export interface CastingBoard {
  slot: {
    id: string;
    shopId: string;
    themeId: string;
    themeName: string;
    roomName: string;
    startAt: string | null;
    status: string;
    soldSeats: number;
    maxPlayers: number;
  };
  window: { operable: boolean; blockedReason: string | null; changeDeadline: string | null };
  /** 本场仍生效的一键分配批次；为 null 时前端不显示「撤销本次自动分配」 */
  autoBatchId: string | null;
  stats: {
    characterCount: number;
    assignedCount: number;
    orderCount: number;
    pendingOrderCount: number;
    unmatchedOrderCount: number;
  };
  characters: CastingBoardCharacter[];
  orders: CastingBoardOrder[];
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
  /** B2.6：上架角色与服装（缺省表示该主题未配置） */
  characters?: ThemeCharacter[];
  /** 基础换装是否含票价：门店配置，默认 false，不对外承诺 */
  costumeIncluded?: boolean;
  /** B2.7-1：可加购项（妆造/摄影/服装租赁），门店未配置时为空 */
  addons?: ThemeAddonSku[];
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
  /** 服务端可订口径：拼场首单锁场（LOCKED）在截止前、有余位时仍可加入；包场被订走则不可加入 */
  orderable?: boolean;
  /** 不可订时的玩家可读原因；可订时为 null */
  orderBlockedReason?: string | null;
  /** 场次状态文案（服务端下发，避免各页口径不一） */
  stateText?: string;
  /** 拼场还差人数（已达最小人数或包场为 0） */
  needPlayers?: number;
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
  'TO_PAY' | 'GROUPING' | 'UPCOMING' | 'ONGOING' | 'FINISHED' | 'MISSED' | 'CLOSED';

export type PlayerRefundSubStatus =
  'NONE' | 'REQUESTED' | 'PENDING' | 'DONE' | 'FAILED' | 'REJECTED';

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

/** B2.7-2 退款分项（玩家侧只给中文，门店侧另有内部枚举） */
export interface OrderRefundItem {
  id?: string;
  itemName: string;
  itemTypeLabel: string;
  ruleText: string;
  amount: number;
  statusText: string;
  rejectReason?: string | null;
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
    /** B2.7-2 分项退款：玩家侧已是中文文案，不含内部枚举 */
    items?: OrderRefundItem[];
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

export type MiniMessageGroup = 'GROUP' | 'ORDER' | 'REFUND' | 'CAST' | 'SYSTEM';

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
