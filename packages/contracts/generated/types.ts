/**
 * 由 packages/contracts 的 zod 登记生成，请勿手改。
 * 重新生成：npm run generate -w @storyhouse/contracts
 */

// ---------------------------------------------------------------- 请求体
export interface AcceptTaskDto {
  confirmConflict?: boolean;
}

export interface AccountCloseBody {
  confirmText: string;
}

export interface AddAddonDto {
  skuId: string;
  qty: number;
  collectMode?: "IMMEDIATE" | "LATER";
  payMethod?: string;
  note?: string;
}

export interface AddonPaymentDto {
  amount: number;
  payMethod: string;
  collectedNote?: string;
}

export interface AddonResourceConfigDto {
  id?: string;
  resourceType: string;
  name: string;
  capacity: number;
  status?: "ACTIVE" | "INACTIVE";
  sortNo?: number;
}

export interface AddonSkuConfigDto {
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
  status?: "ONLINE" | "OFFLINE";
  sortNo?: number;
}

export interface AddonStatusDto {
  status: "IN_SERVICE" | "DONE" | "CANCELLED";
  reason?: string;
}

export interface AiController {

}

export interface AiThemeSettingDto {
  themeId: string;
  enabled: boolean;
}

export interface ApproveRefundDto {
  note?: string;
}

export interface AssignCastDto {
  characterId: string;
  orderId: string;
}

export interface AssignTaskDto {
  roleType: "DM" | "NPC" | "CONTROL" | "MAKEUP";
  staffId: string;
  characterName?: string;
  difficulty?: "A" | "B" | "C";
  feeType?: "PER_SHOW" | "HOURLY";
  feeAmount?: number;
  note?: string;
}

export interface AssignTicketDto {
  assigneeOpsUserId: string;
  note?: string;
}

export interface AttendanceDto {
  attendanceStatus: unknown;
  reason?: string;
}

export interface AutoAssignDto {
  overrideReject?: boolean;
}

export interface CancelLeaveDto {
  reason?: string;
}

export interface CancelOrderDto {
  reason?: string;
}

export interface CancelSlotDto {
  reason?: string;
}

export interface CashierCreateOrderDto {
  slotId: string;
  mode: "PACKAGE" | "GROUP";
  seats: number;
  contactName: string;
  contactPhone: string;
  collectMode: "IMMEDIATE" | "LATER";
  payMethod?: string;
  paidAmount?: number;
  note?: string;
  overrideAmount?: number;
  overrideReason?: string;
  remark?: string;
}

export interface ChangeCastRequestDto {
  reason?: string;
}

export interface CharacterIntentBody {
  characterIds: string[];
}

export interface CharacterItemDto {
  id?: string;
  name: string;
  genderHint?: "MALE" | "FEMALE" | "ANY";
  archetype?: string;
  summary?: string;
  bio?: string;
  difficulty?: number;
  fitTags?: string[];
  isCrossGender?: boolean;
  emotionalLine?: "NONE" | "LIGHT" | "HEAVY";
  intimacyLevel?: number;
  portraitUrl?: string | null;
  status?: "ONLINE" | "OFFLINE";
  costumes?: CostumeItemDto[];
}

export interface CharactersMiniController {

}

export interface CheckinOrderDto {
  qrToken?: string;
  force?: boolean;
}

export interface CheckinRevertDto {
  reason: string;
}

export interface ChecklistItemDto {
  itemKey: string;
  checked: boolean;
  note?: string;
  photoUrl?: string;
}

export interface CloseTicketDto {
  closeNote: string;
}

export interface CompleteChecklistDto {
  type: "OPEN" | "RESET" | "SAFETY";
}

export interface ComplianceDto {
  themeId: string;
  text?: string;
}

export interface ConsentDto {
  consentType: "PRIVACY" | "PHONE" | "LOCATION" | "AI_FACE" | "MINOR" | "MARKETING" | "TERMS";
  version: string;
  granted: boolean;
  scene?: string;
  orderId?: string;
}

export interface CostumeItemDto {
  id?: string;
  name: string;
  imageUrl?: string | null;
  rentable?: boolean;
  sizes?: string;
  priceDelta?: number;
  sortNo?: number;
  status?: "ONLINE" | "OFFLINE";
}

export interface CreateAccountDto {
  name: string;
  phone: string;
  roleCode: "PLATFORM_ADMIN" | "PLATFORM_OPS" | "CONTENT_REVIEWER" | "PLATFORM_CS" | "PLATFORM_FINANCE";
}

export interface CreateBannerDto {
  scopeType: "PLATFORM" | "TENANT" | "SHOP";
  tenantId?: string;
  shopId?: string;
  position: "MINI_HOME" | "MINI_SHOP" | "MINI_ACTIVITY";
  title: string;
  imageUrl: string;
  linkType: "NONE" | "THEME" | "SLOT" | "ACTIVITY" | "PAGE";
  linkValue?: string;
  startAt: string;
  endAt: string;
  sortNo?: number;
}

export interface CreateExportDto {
  exportType: unknown;
  shopId?: string;
  from?: string;
  to?: string;
  status?: string;
  keyword?: string;
  plain?: boolean;
  confirmPlain?: boolean;
  idempotencyKey?: string;
}

export interface CreateInspectionDto {
  shopId: string;
  items: InspectionItemDto[];
  note?: string;
  readyMarked?: boolean;
}

export interface CreateItemizedRefundDto {
  orderId: string;
  scope: "FULL" | "ADDON";
  addonIds?: string[];
  reason?: string;
}

export interface CreateLeaveDto {
  type: unknown;
  startAt: string;
  endAt: string;
  reason: string;
  photo?: string;
  conflictAck?: boolean;
}

export interface CreateOrderDto {
  slotId: string;
  mode: "PACKAGE" | "GROUP";
  seats: number;
  contactName: string;
  contactPhone: string;
  channel?: "SELF" | "MEITUAN" | "DOUYIN" | "OFFLINE" | "MINI";
  shareNo?: string;
  qrCodeId?: string;
  participants?: OrderParticipantDto[];
  rulesAccepted?: boolean;
  idempotencyKey?: string;
  remark?: string;
}

export interface CreateReconcileRunDto {
  shopId?: string;
  shopIds?: string[];
  date?: string;
}

export interface CreateShiftRequestDto {
  reason: unknown;
  note?: string;
  toStaffId?: number;
}

export interface CreateShopDto {
  tenantId?: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  businessOpenTime?: string;
  businessCloseTime?: string;
  managerPhone: string;
  managerName: string;
}

export interface CreateSlotDto {
  shopId: string;
  themeId: string;
  roomId: string;
  startAt: string;
  saleMode?: "PACKAGE" | "GROUP" | "MIXED";
  packagePrice?: number;
  seatPrice?: number;
  depositType?: "RATE" | "FIXED";
  depositValue?: number;
  bufferMin?: number;
  groupDeadline?: string;
  minPlayers?: number;
  maxPlayers?: number;
  requiredRoles?: RequiredRoleDto[];
  source?: "SELF" | "MEITUAN" | "DOUYIN" | "OFFLINE";
  note?: string;
}

export interface CreateTicketDto {
  type: unknown;
  shopId?: string;
  orderId?: string;
  refundId?: string;
  themeId?: string;
  subject: string;
  description?: string;
  priority?: "P0" | "P1" | "P2";
}

export interface CreateTimeLogDto {
  event: unknown;
  note?: string;
}

export interface DecideShiftDto {
  note?: string;
  toStaffId?: number;
}

export interface DeclineTaskDto {
  reason?: string;
}

export interface DisableAccountDto {
  reason: string;
}

export interface DissolveGroupDto {
  reason?: string;
}

export interface FavoriteToggleBody {
  targetType: "SHOP" | "THEME";
  targetId: string;
}

export interface ForceConfirmDto {
  reason?: string;
}

export interface GapInviteDto {
  roleType: unknown;
  staffIds: number[];
}

export interface GapRespondDto {
  action: "ACCEPT" | "DECLINE";
  declineReason?: string;
}

export interface GrantSubscriptionDto {
  templateCode: string;
  action: "ACCEPT" | "REJECT";
  sceneCode?: string;
  sourcePage?: string;
}

export interface HandleChangeRequestDto {
  orderId: string;
  reason?: string;
}

export interface InspectionItemDto {
  itemCode: string;
  passed: boolean;
  note?: string;
}

export interface LoginDto {
  phone: string;
  code: string;
  accountType?: "STAFF" | "PLAYER";
}

export interface MakeupAppealDto {
  date: string;
  type: "IN" | "OUT";
  actualTime: string;
  reason: string;
  photo?: string;
  idempotencyKey?: string;
}

export interface ManualRefundDto {
  amount: number;
  payMethod?: "CASH" | "TRANSFER" | "OFFLINE_TRANSFER" | "OTHER";
  note?: string;
  collectedNote?: string;
  voucherNo?: string;
}

export interface MaterialReviewDto {
  action: "ADOPT" | "DISCARD";
  itemIds?: number[];
  revised?: unknown;
  note?: string;
}

export interface MaterialsDto {
  themeId: string;
  players: number;
  durationMin: number;
}

export interface MiniController {

}

export interface MockSettleDto {
  orderId: string;
}

export interface OnboardDecisionDto {
  decision: "APPROVE" | "REJECT";
  reason?: string;
}

export interface OrderParticipantDto {
  name: string;
  phone?: string;
}

export interface PaymentCallbackDto {
  outTradeNo: string;
  amount: number;
  providerTxnId?: string;
  success?: boolean;
}

export interface PlatformLoginDto {
  phone: string;
  password: string;
}

export interface PrepayDto {
  orderId: string;
}

export interface PromoBannerQuery {
  shopId: string;
  position?: string;
  limit?: string;
}

export interface PublicController {

}

export interface PublicService {

}

export interface PublishOfferDto {
  slotId: string;
  offerDate?: string;
  promoPriceFen?: number;
  note?: string;
}

export interface PublishTemplateDto {
  version: number;
}

export interface PunchDto {
  source: "QR" | "GPS";
  scene?: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  deviceId?: string;
  idempotencyKey?: string;
}

export interface QrResolveBody {
  scene: string;
}

export interface QrResolveDto {
  scene: string;
}

export interface RefundOrderDto {
  amount?: number;
  reason?: string;
}

export interface RefundRequestDto {
  reasonCode: "NO_TIME" | "CHANGE_PLAN" | "OTHER";
  reason?: string;
}

export interface RegisterPaymentDto {
  payType: "DEPOSIT" | "FULL" | "EXTRA";
  payMethod: string;
  amount: number;
  collectedNote?: string;
}

export interface RejectCastDto {
  orderId: string;
  reason?: string;
}

export interface RejectRefundDto {
  reason: string;
}

export interface RejectTaskDto {
  reason: unknown;
  remark?: string;
}

export interface ReleaseCastDto {
  orderId: string;
  reason?: string;
}

export interface RepriceAddonDto {
  unitPrice: number;
  reason: string;
}

export interface RequiredRoleDto {
  roleType: "DM" | "NPC" | "CONTROL" | "MAKEUP";
  count: number;
  difficulty?: "A" | "B" | "C";
}

export interface RescheduleOrderDto {
  targetSlotId: string;
  reason?: string;
}

export interface ReserveAddonItemDto {
  skuId: string;
  qty: number;
  size?: string;
  note?: string;
}

export interface ReserveAddonsDto {
  items: ReserveAddonItemDto[];
}

export interface ResolveReconcileDiffDto {
  resolution: unknown;
  reason: string;
}

export interface RespondShiftDto {
  action: "ACCEPT" | "DECLINE";
}

export interface RetryRefundDto {
  confirm?: boolean;
}

export interface RevealPhoneDto {
  reason: string;
}

export interface ReviewDecisionDto {
  decision: "APPROVE" | "REJECT";
  note?: string;
  rejectReason?: string;
}

export interface ReviewNoteDto {
  note?: string;
}

export interface ReviewReasonDto {
  reason: string;
}

export interface RoomFormDto {
  name: string;
  capacity: number;
  bufferMin?: number;
  themeIds: string[];
  status?: "IDLE" | "MAINTENANCE";
  checklistTemplateId?: string | null;
  note?: string | null;
}

export interface SaveAddonConfigDto {
  shopId?: string;
  skus: AddonSkuConfigDto[];
  resources?: AddonResourceConfigDto[];
  addonOnlineEnabled?: boolean;
}

export interface SaveCharactersDto {
  characters: CharacterItemDto[];
}

export interface SaveChecklistDto {
  type: "OPEN" | "RESET" | "SAFETY";
  items: ChecklistItemDto[];
}

export interface ShareCardDto {
  slotId: string;
  seatsNeeded?: number;
  nickname?: string;
}

export interface ShareCopyBody {
  copy: string;
}

export interface ShareVisitBody {
  shareNo: string;
  entryScene?: string;
  visitorKey?: string;
}

export interface ShareVisitDto {
  shareNo: string;
  entryScene?: string;
  visitorKey?: string;
}

export interface SlotReasonDto {
  reason?: string;
}

export interface StaffBindDto {
  scene?: string;
  code?: string;
  phone: string;
  smsCode: string;
}

export interface StaffLeaveController {

}

export interface StartSlotDto {
  reason?: string;
  force?: boolean;
}

export interface SubscribeGrantDto {
  templateCode: string;
  sceneCode?: string;
  scope: "ONCE" | "LONG";
  sourcePage?: string;
}

export interface TakeDownDto {
  reason: string;
}

export interface TemplateVersionDto {
  title: string;
  content: string;
  smsContent?: string;
  variables?: string[];
}

export interface TestSubscriptionDto {
  templateCode: string;
  receiverId?: number;
}

export interface ThemeFormDto {
  name: string;
  type: "SCRIPT" | "ESCAPE" | "NPC_HALL";
  durationMin: number;
  bufferMin?: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin?: number;
  pricePackage: number;
  priceSeat: number;
  depositType?: "RATE" | "FIXED";
  depositValue?: number;
  description: string;
  sellingPoints?: string[];
  ageNotice?: string | null;
  horrorLevel?: number;
  difficultyLevel?: number;
  filingStatus?: "NOT_FILED" | "FILED" | "PENDING";
  filingNo?: string | null;
  coverUrl?: string | null;
  galleryUrls?: string[];
  aiDeclaration: boolean;
}

export interface TrackEventDto {
  event: string;
  shopId?: string;
  themeId?: string;
  slotId?: string;
  orderId?: string;
  source?: string;
  props?: { [key: string]: unknown; };
}

export interface TryonDto {
  themeId: string;
  role?: string;
  style?: string;
}

export interface UndoAutoAssignDto {
  autoBatchId?: string;
}

export interface UpdateAiSettingsDto {
  shopId: string;
  shopEnabled?: boolean;
  themes?: AiThemeSettingDto[];
}

export interface UpdateShopConfigDto {
  depositRateBp?: number;
  minDepositPerPerson?: number;
  groupDeadlineMinutes?: number;
  payTimeoutMinutes?: number;
  rescheduleLimitMinutes?: number;
  checkinEarlyMinutes?: number;
  checkinLateMinutes?: number;
  overtimeUnitPrice?: number;
  defaultBufferMin?: number;
  dailyOfferEnabled?: boolean;
  promoMinPriceRatioBp?: number;
  notifyMarketingDailyLimit?: number;
  weeklyReportEnabled?: boolean;
  costumeIncluded?: boolean;
}

export interface ValidateImportDto {
  shopId: string;
  importType: unknown;
  fileName: string;
  content: string;
}

export interface WechatLoginDto {
  code?: string;
}

export interface WeeklyPushBody {
  shopId?: string;
  weekStart?: string;
}

// ---------------------------------------------------------------- 响应实体
export interface CastingBoard {
  slot: unknown;
  window: { operable: boolean; blockedReason: string | null; changeDeadline: string | null; [key: string]: unknown; };
  autoBatchId: string | null;
  stats: { characterCount: number; assignedCount: number; orderCount: number; pendingOrderCount: number; unmatchedOrderCount: number; [key: string]: unknown; };
  characters: unknown[];
  orders: unknown[];
  [key: string]: unknown;
}

export interface DailyOffer {
  offerId: string | null;
  slotId: string;
  themeId: string;
  themeName: string;
  themeType?: string;
  roomName?: string;
  startAt: string;
  endAt: string;
  saleMode: string;
  minPlayers: number;
  maxPlayers: number;
  soldSeats: number;
  remainingSeats: number;
  groupDeadline?: string;
  originalPriceFen: number;
  promoPriceFen: number;
  offerStatus: string | null;
  slotStatus: string;
  displayStatus: string;
  exposureCount?: number;
  clickCount?: number;
  orderCount?: number;
  [key: string]: unknown;
}

export interface HealthStatus {
  status: string;
  uptime?: number;
  timestamp?: string;
  checks?: { [key: string]: unknown; };
  [key: string]: unknown;
}

export interface LoginResult {
  token: string;
  user: { id: string | number; nickname?: string; role?: string; roles?: string[]; shopIds?: Array<string | number>; [key: string]: unknown; };
  [key: string]: unknown;
}

export interface MiniMessageList {
  list: MiniMessage[];
  nextCursor: number | null;
  [key: string]: unknown;
}

export interface MiniMessage {
  id: string;
  group: "GROUP" | "ORDER" | "REFUND" | "CAST" | "SYSTEM";
  sceneCode: string;
  title: string;
  body: string;
  actionLabel: string;
  actionType: "SLOT" | "ORDER" | "NONE";
  orderId: string | null;
  slotId: string | null;
  read: boolean;
  createdAt: string;
  [key: string]: unknown;
}

export interface OrderDetail {
  order: Order;
  participants: Array<{ id: number; name: string; phoneMasked?: string | null; isLead: boolean | number; checkedInAt?: string | null; [key: string]: unknown; }>;
  payments: unknown[];
  refunds: unknown[];
  slot: unknown;
  [key: string]: unknown;
}

export interface OrderRefundItem {
  id?: string;
  itemName: string;
  itemTypeLabel: string;
  ruleText: string;
  amount: number;
  statusText: string;
  rejectReason?: string | null;
  [key: string]: unknown;
}

export interface Order {
  id: string;
  orderNo: string;
  shopId: string;
  slotId: string;
  mode: "GROUP" | "PACKAGE";
  seats: number;
  contactName: string;
  contactPhone: string;
  contactPhoneMasked?: string;
  phoneVisible?: boolean;
  canRevealPhone?: boolean;
  totalAmount: number | null;
  depositAmount?: number | null;
  paidAmount?: number | null;
  refundedAmount?: number | null;
  amountVisible?: boolean;
  status: string;
  statusText?: string | null;
  refundSubStatus?: string | null;
  canRequestRefund?: boolean;
  createdAt: string;
  slotStartAt?: string | null;
  checkinCode?: string | null;
  checkedInAt?: string | null;
  cancelReason?: string | null;
  themeName?: string | null;
  roomName?: string | null;
  shopName?: string | null;
  [key: string]: unknown;
}

export interface PublicSlot {
  id: string;
  themeId: string;
  themeName?: string;
  roomId?: string;
  roomName?: string;
  startAt: string;
  endAt: string;
  saleMode: "GROUP" | "PACKAGE" | "MIXED";
  status: string;
  seatPrice: number;
  packagePrice: number;
  minPlayers: number;
  maxPlayers: number;
  soldSeats: number;
  remainingSeats: number;
  groupDeadline?: string;
  groupState?: "EMPTY" | "WAITING" | "READY";
  orderable?: boolean;
  orderBlockedReason?: string | null;
  stateText?: string;
  needPlayers?: number;
  [key: string]: unknown;
}

export interface Shop {
  id: string;
  name: string;
  city?: string;
  address?: string;
  phone?: string;
  businessOpenTime?: string;
  businessCloseTime?: string;
  themeCount?: number;
  [key: string]: unknown;
}

export interface ThemeAssetPackCategory {
  key: "COVER" | "GALLERY" | "PORTRAIT" | "COSTUME";
  label: string;
  items: ThemeAssetPackItem[];
  [key: string]: unknown;
}

export interface ThemeAssetPackItem {
  id: string;
  name: string;
  fileName: string;
  url: string;
  [key: string]: unknown;
}

export interface ThemeAssetPack {
  themeId: string;
  themeName: string;
  shopId: string;
  totalCount: number;
  categories: ThemeAssetPackCategory[];
  [key: string]: unknown;
}

export interface Theme {
  id: string;
  shopId: string;
  shopName?: string;
  name: string;
  type?: string;
  durationMin: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin?: number;
  priceSeat: number;
  pricePackage: number;
  description?: string;
  tags?: string[];
  coverUrl?: string;
  nextSlotAt?: string | null;
  aiEnabled?: boolean;
  [key: string]: unknown;
}

// ---------------------------------------------------------------- 端点
export type AiComplianceCheckCompliancePostBody = ComplianceDto;

export type AiComplianceCheckCompliancePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface AiComplianceRecordsComplianceRecordsQuery {
  limit?: string;
  shopId?: string;
  themeId?: string;
}

export type AiComplianceRecordsComplianceRecordsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface AiFeatureFlagsFlagsQuery {
  shopId?: string;
  themeId?: string;
}

export type AiFeatureFlagsFlagsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type AiMaterialsMaterialsPostBody = MaterialsDto;

export type AiMaterialsMaterialsPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type AiMaterialsByAssetNoReviewReviewMaterialsPostBody = MaterialReviewDto;

export type AiMaterialsByAssetNoReviewReviewMaterialsPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface AiMaterialsLatestLatestMaterialsQuery {
  themeId?: string;
}

export type AiMaterialsLatestLatestMaterialsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface AiSettingsSettingsQuery {
  shopId?: string;
}

export type AiSettingsSettingsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type AiSettingsUpdateSettingsPostBody = UpdateAiSettingsDto;

export type AiSettingsUpdateSettingsPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type AiShareCardsShareCardPostBody = ShareCardDto;

export type AiShareCardsShareCardPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type AiTryonTasksTryonPostBody = TryonDto;

export type AiTryonTasksTryonPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type AuthLoginLoginPostBody = LoginDto;

export type AuthLoginLoginPostResponse = { code: 0; message: "ok"; data: LoginResult; traceId?: string; [key: string]: unknown; };

export type AuthMeMeResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ChecklistsBySlotIdGetQuery {
  type?: string;
}

export type ChecklistsBySlotIdGetResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ChecklistsBySlotIdCompleteCompletePostBody = CompleteChecklistDto;

export type ChecklistsBySlotIdCompleteCompletePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ChecklistsBySlotIdSaveSavePostBody = SaveChecklistDto;

export type ChecklistsBySlotIdSaveSavePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface FinanceReconcileRunsListReconcileRunsQuery {
  date?: string;
  from?: string;
  page?: string;
  pageSize?: string;
  shopId?: string;
  status?: string;
  to?: string;
}

export type FinanceReconcileRunsListReconcileRunsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type FinanceReconcileRunsCreateReconcileRunPostBody = CreateReconcileRunDto;

export type FinanceReconcileRunsCreateReconcileRunPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface FinanceReconcileRunsDiffsListReconcileDiffsQuery {
  bizType?: string;
  date?: string;
  page?: string;
  pageSize?: string;
  reconcileId?: string;
  shopId?: string;
  status?: string;
}

export type FinanceReconcileRunsDiffsListReconcileDiffsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type FinanceReconcileRunsDiffsByIdResolveResolveReconcileDiffPostBody = ResolveReconcileDiffDto;

export type FinanceReconcileRunsDiffsByIdResolveResolveReconcileDiffPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface FinanceReconciliationReconciliationQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type FinanceReconciliationReconciliationResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface FinanceReconciliationOrdersReconciliationOrdersQuery {
  date?: string;
  page?: string;
  pageSize?: string;
  shopId?: string;
}

export type FinanceReconciliationOrdersReconciliationOrdersResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type FinanceReconciliationOrdersByOrderIdRepairRepairPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface FinanceTransactionsTransactionsQuery {
  from?: string;
  page?: string;
  pageSize?: string;
  payMethod?: string;
  shopId?: string;
  to?: string;
  type?: string;
}

export type FinanceTransactionsTransactionsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type HealthCheckResponse = { code: 0; message: "ok"; data: HealthStatus; traceId?: string; [key: string]: unknown; };

export type HealthReadyAsyncResponse = { code: 0; message: "ok"; data: HealthStatus; traceId?: string; [key: string]: unknown; };

export type ImportsByBatchNoDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ImportsByBatchNoConfirmConfirmPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ImportsByBatchNoErrorsCsvAsyncResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ImportsTemplatesTemplateQuery {
  type?: string;
}

export type ImportsTemplatesTemplateResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ImportsValidateValidatePostBody = ValidateImportDto;

export type ImportsValidateValidatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MediaPathServeResponse = unknown;

export type MiniAccountCloseCloseAccountPostBody = AccountCloseBody;

export type MiniAccountCloseCloseAccountPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniAccountClosePreviewClosePreviewResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniAuthLoginLoginPostBody = WechatLoginDto;

export type MiniAuthLoginLoginPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniClientConfigClientConfigResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniConsentsConsentPostBody = ConsentDto;

export type MiniConsentsConsentPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface MiniFavoritesFavoritesQuery {
  type?: string;
}

export type MiniFavoritesFavoritesResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniFavoritesToggleToggleFavoritePostBody = FavoriteToggleBody;

export type MiniFavoritesToggleToggleFavoritePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniMeCharacterIntentsMyIntentsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface MiniMessagesListQuery {
  cursor?: string;
  group?: string;
  limit?: string;
}

export type MiniMessagesListResponse = { code: 0; message: "ok"; data: MiniMessageList; traceId?: string; [key: string]: unknown; };

export type MiniMessagesByMessageIdReadReadPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniMessagesReadAllReadAllPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniMessagesUnreadCountUnreadCountResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface MiniOrdersListQuery {
  channel?: string;
  date?: string;
  page?: string;
  pageSize?: string;
  refund?: string;
  shopId?: string;
  status?: string;
  themeId?: string;
}

export type MiniOrdersListResponse = { code: 0; message: "ok"; data: { list: Order[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersCreatePostBody = CreateOrderDto;

export type MiniOrdersCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdDetailResponse = { code: 0; message: "ok"; data: OrderDetail; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdAddonsListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdAddonsReservePostBody = ReserveAddonsDto;

export type MiniOrdersByOrderIdAddonsReservePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdAddonsByAddonIdCancelCancelPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdBoxBoxResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdCancelCancelPostBody = CancelOrderDto;

export type MiniOrdersByOrderIdCancelCancelPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdCharacterStateResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdCharacterIntentsOrderIntentsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdCharacterIntentsSaveIntentsPostBody = CharacterIntentBody;

export type MiniOrdersByOrderIdCharacterIntentsSaveIntentsPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdCharacterChangeRequestRequestChangePostBody = ChangeCastRequestDto;

export type MiniOrdersByOrderIdCharacterChangeRequestRequestChangePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdCheckinCheckinPostBody = CheckinOrderDto;

export type MiniOrdersByOrderIdCheckinCheckinPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdCheckinRevertRevertCheckinPostBody = CheckinRevertDto;

export type MiniOrdersByOrderIdCheckinRevertRevertCheckinPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdRefundRefundProgressResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdRefundRefundPostBody = RefundOrderDto;

export type MiniOrdersByOrderIdRefundRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdRefundRequestRequestRefundPostBody = RefundRequestDto;

export type MiniOrdersByOrderIdRefundRequestRequestRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdRefundRequestCancelWithdrawRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdRescheduleReschedulePostBody = RescheduleOrderDto;

export type MiniOrdersByOrderIdRescheduleReschedulePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface MiniOrdersByOrderIdRescheduleCandidatesRescheduleCandidatesQuery {
  from?: string;
  to?: string;
}

export type MiniOrdersByOrderIdRescheduleCandidatesRescheduleCandidatesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface MiniOrdersByOrderIdRescheduleQuoteRescheduleQuoteQuery {
  targetSlotId?: string;
}

export type MiniOrdersByOrderIdRescheduleQuoteRescheduleQuoteResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniOrdersByOrderIdRevealPhoneRevealPhonePostBody = RevealPhoneDto;

export type MiniOrdersByOrderIdRevealPhoneRevealPhonePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface MiniOrdersCheckinLookupLookupCheckinQuery {
  code?: string;
  shopId?: string;
}

export type MiniOrdersCheckinLookupLookupCheckinResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPromoBannersPromoBannersResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPublicEventsTrackPostBody = TrackEventDto;

export type MiniPublicEventsTrackPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPublicOrdersByOrderIdOrderResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPublicQrCodesResolveQrResolvePostBody = QrResolveBody;

export type MiniPublicQrCodesResolveQrResolvePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPublicShareVisitsShareVisitPostBody = ShareVisitBody;

export type MiniPublicShareVisitsShareVisitPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPublicSharesByShareNoShareLandingResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPublicSharesByShareNoCopyUpdateShareCopyPostBody = ShareCopyBody;

export type MiniPublicSharesByShareNoCopyUpdateShareCopyPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPublicShopsByShopIdShopResponse = { code: 0; message: "ok"; data: Shop; traceId?: string; [key: string]: unknown; };

export type MiniPublicShopsByShopIdThemesThemesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface MiniPublicSlotsSlotsQuery {
  date?: string;
  shopId?: string;
  themeId?: string;
}

export type MiniPublicSlotsSlotsResponse = { code: 0; message: "ok"; data: { list: PublicSlot[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniPublicSlotsBySlotIdSlotResponse = { code: 0; message: "ok"; data: PublicSlot; traceId?: string; [key: string]: unknown; };

export type MiniPublicThemesByThemeIdThemeResponse = { code: 0; message: "ok"; data: Theme; traceId?: string; [key: string]: unknown; };

export interface MiniPublicThemesByThemeIdAddonsThemeAddonsQuery {
  slotId?: string;
}

export type MiniPublicThemesByThemeIdAddonsThemeAddonsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniStaffEntryAsyncResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniSubscribeGrantsSubscribeGrantPostBody = SubscribeGrantDto;

export type MiniSubscribeGrantsSubscribeGrantPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniSubscriptionsListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type MiniSubscriptionsGrantPostBody = GrantSubscriptionDto;

export type MiniSubscriptionsGrantPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsAccountsListAccountsQuery {
  page?: string;
  pageSize?: string;
  role?: string;
  status?: string;
}

export type OpsAccountsListAccountsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsAccountsCreateAccountPostBody = CreateAccountDto;

export type OpsAccountsCreateAccountPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsAccountsByIdDisableDisableAccountPostBody = DisableAccountDto;

export type OpsAccountsByIdDisableDisableAccountPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsAuditLogsListAuditLogsQuery {
  action?: string;
  actorId?: string;
  from?: string;
  objectId?: string;
  objectType?: string;
  page?: string;
  pageSize?: string;
  to?: string;
}

export type OpsAuditLogsListAuditLogsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsAuthLoginLoginPostBody = PlatformLoginDto;

export type OpsAuthLoginLoginPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsAuthLogoutLogoutPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsAuthMeMeResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsBannersListBannersQuery {
  page?: string;
  pageSize?: string;
  position?: string;
  scopeType?: string;
  status?: string;
}

export type OpsBannersListBannersResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsBannersCreateBannerPostBody = CreateBannerDto;

export type OpsBannersCreateBannerPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsBannersByIdPublishPublishBannerPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsInspectionsListQuery {
  from?: string;
  page?: string;
  pageSize?: string;
  result?: string;
  shopId?: string;
  to?: string;
}

export type OpsInspectionsListResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsInspectionsCreatePostBody = CreateInspectionDto;

export type OpsInspectionsCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsInspectionsByInspectionIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsInspectionsTemplateTemplateResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsMeMeResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsReportsSummarySummaryQuery {
  date?: string;
}

export type OpsReportsSummarySummaryResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsShopsListShopsQuery {
  keyword?: string;
  opsStatus?: string;
  page?: string;
  pageSize?: string;
  status?: string;
  tenantId?: string;
}

export type OpsShopsListShopsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsShopsCreatePostBody = CreateShopDto;

export type OpsShopsCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsShopsByShopIdGetShopResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsShopsByShopIdApproveApprovePostBody = OnboardDecisionDto;

export type OpsShopsByShopIdApproveApprovePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsShopsByShopIdSubmitSubmitPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsTemplatesListTemplatesQuery {
  audience?: string;
  channel?: string;
  page?: string;
  pageSize?: string;
  sceneCode?: string;
  status?: string;
}

export type OpsTemplatesListTemplatesResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsTemplatesByCodePublishPublishTemplatePostBody = PublishTemplateDto;

export type OpsTemplatesByCodePublishPublishTemplatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsTemplatesByCodeVersionsCreateVersionPostBody = TemplateVersionDto;

export type OpsTemplatesByCodeVersionsCreateVersionPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsTenantsAsyncQuery {
  keyword?: string;
  page?: string;
  pageSize?: string;
  status?: string;
}

export type OpsTenantsAsyncResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsThemesByThemeIdTakeDownTakeDownPostBody = TakeDownDto;

export type OpsThemesByThemeIdTakeDownTakeDownPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsThemesReviewsListQuery {
  from?: string;
  keyword?: string;
  page?: string;
  pageSize?: string;
  riskLevel?: string;
  shopId?: string;
  status?: string;
  to?: string;
}

export type OpsThemesReviewsListResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsThemesReviewsByReviewIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsThemesReviewsByReviewIdDecideDecidePostBody = ReviewDecisionDto;

export type OpsThemesReviewsByReviewIdDecideDecidePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OpsTicketsListQuery {
  page?: string;
  pageSize?: string;
  shopId?: string;
  slaBreached?: string;
  status?: string;
  type?: string;
}

export type OpsTicketsListResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsTicketsCreatePostBody = CreateTicketDto;

export type OpsTicketsCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsTicketsByTicketIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsTicketsByTicketIdAssignAssignPostBody = AssignTicketDto;

export type OpsTicketsByTicketIdAssignAssignPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OpsTicketsByTicketIdCloseClosePostBody = CloseTicketDto;

export type OpsTicketsByTicketIdCloseClosePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OrdersListQuery {
  channel?: string;
  date?: string;
  page?: string;
  pageSize?: string;
  refund?: string;
  shopId?: string;
  status?: string;
  themeId?: string;
}

export type OrdersListResponse = { code: 0; message: "ok"; data: { list: Order[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersCreatePostBody = CreateOrderDto;

export type OrdersCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdDetailResponse = { code: 0; message: "ok"; data: OrderDetail; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdCancelCancelPostBody = CancelOrderDto;

export type OrdersByOrderIdCancelCancelPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdCheckinCheckinPostBody = CheckinOrderDto;

export type OrdersByOrderIdCheckinCheckinPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdCheckinRevertRevertCheckinPostBody = CheckinRevertDto;

export type OrdersByOrderIdCheckinRevertRevertCheckinPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdRefundRefundProgressResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdRefundRefundPostBody = RefundOrderDto;

export type OrdersByOrderIdRefundRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdRefundRequestRequestRefundPostBody = RefundRequestDto;

export type OrdersByOrderIdRefundRequestRequestRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdRefundRequestCancelWithdrawRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdRescheduleReschedulePostBody = RescheduleOrderDto;

export type OrdersByOrderIdRescheduleReschedulePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OrdersByOrderIdRescheduleCandidatesRescheduleCandidatesQuery {
  from?: string;
  to?: string;
}

export type OrdersByOrderIdRescheduleCandidatesRescheduleCandidatesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OrdersByOrderIdRescheduleQuoteRescheduleQuoteQuery {
  targetSlotId?: string;
}

export type OrdersByOrderIdRescheduleQuoteRescheduleQuoteResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type OrdersByOrderIdRevealPhoneRevealPhonePostBody = RevealPhoneDto;

export type OrdersByOrderIdRevealPhoneRevealPhonePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OrdersCheckinLookupLookupCheckinQuery {
  code?: string;
  shopId?: string;
}

export type OrdersCheckinLookupLookupCheckinResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OverviewPendingCountsPendingCountsQuery {
  date?: string;
  shopId?: string;
}

export type OverviewPendingCountsPendingCountsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface OverviewShopsShopsQuery {
  date?: string;
}

export type OverviewShopsShopsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PaymentsCallbackCallbackPostBody = PaymentCallbackDto;

export type PaymentsCallbackCallbackPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PaymentsMockSettleMockSettlePostBody = MockSettleDto;

export type PaymentsMockSettleMockSettlePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PaymentsPrepayPrepayPostBody = PrepayDto;

export type PaymentsPrepayPrepayPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicCharactersByCharacterIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface PublicDailyOffersPublicListQuery {
  date?: string;
  shopId?: string;
}

export type PublicDailyOffersPublicListResponse = { code: 0; message: "ok"; data: DailyOffer[]; traceId?: string; [key: string]: unknown; };

export type PublicDailyOffersByOfferIdClickClickPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface PublicDailyOffersFeatureFeatureQuery {
  shopId?: string;
}

export type PublicDailyOffersFeatureFeatureResponse = { code: 0; message: "ok"; data: DailyOffer[]; traceId?: string; [key: string]: unknown; };

export type PublicEventsTrackPostBody = TrackEventDto;

export type PublicEventsTrackPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicOrdersByOrderIdOrderResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicQrCodesResolveQrResolvePostBody = QrResolveBody;

export type PublicQrCodesResolveQrResolvePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicShareVisitsShareVisitPostBody = ShareVisitBody;

export type PublicShareVisitsShareVisitPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicSharesByShareNoShareLandingResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicSharesByShareNoCopyUpdateShareCopyPostBody = ShareCopyBody;

export type PublicSharesByShareNoCopyUpdateShareCopyPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicShopsByShopIdShopResponse = { code: 0; message: "ok"; data: Shop; traceId?: string; [key: string]: unknown; };

export type PublicShopsByShopIdThemesThemesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface PublicSlotsSlotsQuery {
  date?: string;
  shopId?: string;
  themeId?: string;
}

export type PublicSlotsSlotsResponse = { code: 0; message: "ok"; data: { list: PublicSlot[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicSlotsBySlotIdSlotResponse = { code: 0; message: "ok"; data: PublicSlot; traceId?: string; [key: string]: unknown; };

export type PublicSubscriptionTemplatesTemplatesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicThemesByThemeIdThemeResponse = { code: 0; message: "ok"; data: Theme; traceId?: string; [key: string]: unknown; };

export interface PublicThemesByThemeIdAddonsThemeAddonsQuery {
  slotId?: string;
}

export type PublicThemesByThemeIdAddonsThemeAddonsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type PublicThemesByThemeIdCharactersListByThemeResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface RefundsListQuery {
  from?: string;
  page?: string;
  pageSize?: string;
  queue?: string;
  shopId?: string;
  status?: string;
  to?: string;
}

export type RefundsListResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsCreatePostBody = CreateItemizedRefundDto;

export type RefundsCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsByRefundIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsByRefundIdApproveApprovePostBody = ApproveRefundDto;

export type RefundsByRefundIdApproveApprovePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsByRefundIdItemsByItemIdApproveApproveItemPostBody = ApproveRefundDto;

export type RefundsByRefundIdItemsByItemIdApproveApproveItemPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsByRefundIdItemsByItemIdRejectRejectItemPostBody = RejectRefundDto;

export type RefundsByRefundIdItemsByItemIdRejectRejectItemPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsByRefundIdOfflineSettleOfflineSettlePostBody = ManualRefundDto;

export type RefundsByRefundIdOfflineSettleOfflineSettlePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsByRefundIdRejectRejectPostBody = RejectRefundDto;

export type RefundsByRefundIdRejectRejectPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsByRefundIdRetryRetryPostBody = RetryRefundDto;

export type RefundsByRefundIdRetryRetryPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type RefundsByRefundIdTicketTicketPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsAttributionAttributionQuery {
  from?: string;
  groupBy?: string;
  shopId?: string;
  to?: string;
}

export type ReportsAttributionAttributionResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsAttributionCsvAsyncQuery {
  channel?: string;
  from?: string;
  groupBy?: string;
  material?: string;
  shopId?: string;
  to?: string;
}

export type ReportsAttributionCsvAsyncResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsAttributionMatrixAttributionMatrixQuery {
  channel?: string;
  from?: string;
  groupBy?: string;
  material?: string;
  shopId?: string;
  to?: string;
}

export type ReportsAttributionMatrixAttributionMatrixResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsAttributionOrdersAttributionOrdersQuery {
  colKey?: string;
  from?: string;
  groupBy?: string;
  page?: string;
  pageSize?: string;
  rowKey?: string;
  shopId?: string;
  to?: string;
}

export type ReportsAttributionOrdersAttributionOrdersResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsChannelsChannelsQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type ReportsChannelsChannelsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsGroupsGroupsQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type ReportsGroupsGroupsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsOccupancyOccupancyQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type ReportsOccupancyOccupancyResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsOverviewOverviewQuery {
  date?: string;
  shopId?: string;
}

export type ReportsOverviewOverviewResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsShareFunnelShareFunnelQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type ReportsShareFunnelShareFunnelResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsThemesThemesQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type ReportsThemesThemesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsWeeklyGetQuery {
  shopId?: string;
  weekStart?: string;
}

export type ReportsWeeklyGetResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ReportsWeeklyPushPushPostQuery {
  shopId?: string;
}

export type ReportsWeeklyPushPushPostBody = WeeklyPushBody;

export type ReportsWeeklyPushPushPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ShopsListResponse = { code: 0; message: "ok"; data: Shop; traceId?: string; [key: string]: unknown; };

export type ShopsByShopIdDetailResponse = { code: 0; message: "ok"; data: Shop; traceId?: string; [key: string]: unknown; };

export type ShopsByShopIdConfigConfigResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ShopsByShopIdConfigUpdateConfigPostBody = UpdateShopConfigDto;

export type ShopsByShopIdConfigUpdateConfigPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ShopsByShopIdDailyOffersPublishPostBody = PublishOfferDto;

export type ShopsByShopIdDailyOffersPublishPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ShopsByShopIdDailyOffersByOfferIdNotifyNotifyPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ShopsByShopIdDailyOffersByOfferIdOfflineOfflinePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ShopsByShopIdDailyOffersCandidatesCandidatesQuery {
  date?: string;
}

export type ShopsByShopIdDailyOffersCandidatesCandidatesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ShopsByShopIdDailyOffersSettingsSettingsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type ShopsByShopIdRoomsRoomsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ShopsByShopIdSlotsListQuery {
  from?: string;
  roomId?: string;
  status?: string;
  themeId?: string;
  to?: string;
}

export type ShopsByShopIdSlotsListResponse = { code: 0; message: "ok"; data: { list: PublicSlot[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ShopsByShopIdStaffStaffQuery {
  roleType?: string;
}

export type ShopsByShopIdStaffStaffResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface ShopsByShopIdThemesThemesQuery {
  status?: string;
}

export type ShopsByShopIdThemesThemesResponse = { code: 0; message: "ok"; data: { list: Theme[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type SlotsCreatePostBody = CreateSlotDto;

export type SlotsCreatePostResponse = { code: 0; message: "ok"; data: PublicSlot; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdDetailResponse = { code: 0; message: "ok"; data: PublicSlot; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdAssignAssignPostBody = AssignTaskDto;

export type SlotsBySlotIdAssignAssignPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdCancelCancelPostBody = CancelSlotDto;

export type SlotsBySlotIdCancelCancelPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdCompleteCompletePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdConflictsConflictsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdDissolveDissolvePostBody = DissolveGroupDto;

export type SlotsBySlotIdDissolveDissolvePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdForceConfirmForceConfirmPostBody = ForceConfirmDto;

export type SlotsBySlotIdForceConfirmForceConfirmPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdPublishPublishPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type SlotsBySlotIdStartStartPostBody = StartSlotDto;

export type SlotsBySlotIdStartStartPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StaffAttendanceMonthQuery {
  month?: string;
}

export type StaffAttendanceMonthResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffAttendanceAppealsAppealPostBody = MakeupAppealDto;

export type StaffAttendanceAppealsAppealPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffAttendanceAppealsByIdApproveApprovePostBody = ReviewNoteDto;

export type StaffAttendanceAppealsByIdApproveApprovePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffAttendanceAppealsByIdRejectRejectPostBody = ReviewReasonDto;

export type StaffAttendanceAppealsByIdRejectRejectPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffAttendanceCheckInCheckInPostBody = PunchDto;

export type StaffAttendanceCheckInCheckInPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffAttendanceCheckOutCheckOutPostBody = PunchDto;

export type StaffAttendanceCheckOutCheckOutPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffAuthBindBindPostBody = StaffBindDto;

export type StaffAuthBindBindPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffAuthSessionSessionPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffGapInvitesListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffGapInvitesByIdRespondRespondPostBody = GapRespondDto;

export type StaffGapInvitesByIdRespondRespondPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StaffIncomeMonthQuery {
  month?: string;
}

export type StaffIncomeMonthResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StaffLeavesListQuery {
  month?: string;
}

export type StaffLeavesListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffLeavesCreatePostBody = CreateLeaveDto;

export type StaffLeavesCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffLeavesByIdApproveApprovePostBody = ReviewNoteDto;

export type StaffLeavesByIdApproveApprovePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffLeavesByIdCancelCancelPostBody = CancelLeaveDto;

export type StaffLeavesByIdCancelCancelPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffLeavesByIdRejectRejectPostBody = ReviewReasonDto;

export type StaffLeavesByIdRejectRejectPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StaffLeavesPendingPendingQuery {
  type?: string;
}

export type StaffLeavesPendingPendingResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffMeMeResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StaffScheduleListQuery {
  from?: string;
  to?: string;
}

export type StaffScheduleListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StaffSettlementStatementQuery {
  month?: string;
}

export type StaffSettlementStatementResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffSettlementByTaskIdStatementDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffShiftsListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffShiftsByIdApproveApprovePostBody = DecideShiftDto;

export type StaffShiftsByIdApproveApprovePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffShiftsByIdCancelCancelPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffShiftsByIdRejectRejectPostBody = DecideShiftDto;

export type StaffShiftsByIdRejectRejectPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffShiftsByIdRespondRespondPostBody = RespondShiftDto;

export type StaffShiftsByIdRespondRespondPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StaffShiftsCandidatesCandidatesQuery {
  taskId?: string;
}

export type StaffShiftsCandidatesCandidatesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffShiftsInboxInboxResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffShiftsTasksByIdCreatePostBody = CreateShiftRequestDto;

export type StaffShiftsTasksByIdCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StaffTasksListQuery {
  date?: string;
  scope?: string;
}

export type StaffTasksListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffTasksByIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffTasksByIdAcceptAcceptPostBody = AcceptTaskDto;

export type StaffTasksByIdAcceptAcceptPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffTasksByIdCompleteCompletePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffTasksByIdHoldCancelCancelHoldPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffTasksByIdRejectRejectPostBody = RejectTaskDto;

export type StaffTasksByIdRejectRejectPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffTasksByIdTimeLogsAppendPostBody = CreateTimeLogDto;

export type StaffTasksByIdTimeLogsAppendPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StaffTasksByIdTimelineTimelineResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreAddonsConfigQuery {
  shopId?: string;
}

export type StoreAddonsConfigResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreAddonsSavePostBody = SaveAddonConfigDto;

export type StoreAddonsSavePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreAuditLogsListQuery {
  action?: string;
  actor?: string;
  from?: string;
  objectId?: string;
  objectType?: string;
  page?: string;
  pageSize?: string;
  result?: string;
  shopId?: string;
  to?: string;
}

export type StoreAuditLogsListResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreAuditLogsByIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreAuditLogsExportAsyncQuery {
  action?: string;
  actor?: string;
  from?: string;
  objectId?: string;
  objectType?: string;
  result?: string;
  shopId?: string;
  to?: string;
}

export type StoreAuditLogsExportAsyncResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreCashierOrdersCreateOrderPostBody = CashierCreateOrderDto;

export type StoreCashierOrdersCreateOrderPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreCashierOrdersByOrderIdAddonsDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreCashierOrdersByOrderIdAddonsCreatePostBody = AddAddonDto;

export type StoreCashierOrdersByOrderIdAddonsCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreCashierOrdersByOrderIdAddonsByAddonIdConfirmConfirmPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreCashierOrdersByOrderIdAddonsByAddonIdPaymentsCollectPostBody = AddonPaymentDto;

export type StoreCashierOrdersByOrderIdAddonsByAddonIdPaymentsCollectPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreCashierOrdersByOrderIdAddonsByAddonIdRepriceRepricePostBody = RepriceAddonDto;

export type StoreCashierOrdersByOrderIdAddonsByAddonIdRepriceRepricePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreCashierOrdersByOrderIdAddonsByAddonIdStatusStatusPostBody = AddonStatusDto;

export type StoreCashierOrdersByOrderIdAddonsByAddonIdStatusStatusPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreCashierSlotsSlotsQuery {
  from?: string;
  includeFull?: string;
  keyword?: string;
  shopId?: string;
  to?: string;
}

export type StoreCashierSlotsSlotsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreExportsListQuery {
  exportType?: string;
  from?: string;
  page?: string;
  pageSize?: string;
  shopId?: string;
  status?: string;
  to?: string;
}

export type StoreExportsListResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreExportsCreatePostBody = CreateExportDto;

export type StoreExportsCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreExportsByIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreExportsByIdDownloadAsyncResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreExportsByIdRetryRetryPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreFinanceReconcileRunsListReconcileRunsQuery {
  date?: string;
  from?: string;
  page?: string;
  pageSize?: string;
  shopId?: string;
  status?: string;
  to?: string;
}

export type StoreFinanceReconcileRunsListReconcileRunsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreFinanceReconcileRunsCreateReconcileRunPostBody = CreateReconcileRunDto;

export type StoreFinanceReconcileRunsCreateReconcileRunPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreFinanceReconcileRunsDiffsListReconcileDiffsQuery {
  bizType?: string;
  date?: string;
  page?: string;
  pageSize?: string;
  reconcileId?: string;
  shopId?: string;
  status?: string;
}

export type StoreFinanceReconcileRunsDiffsListReconcileDiffsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreFinanceReconcileRunsDiffsByIdResolveResolveReconcileDiffPostBody = ResolveReconcileDiffDto;

export type StoreFinanceReconcileRunsDiffsByIdResolveResolveReconcileDiffPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreFinanceReconciliationReconciliationQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type StoreFinanceReconciliationReconciliationResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreFinanceReconciliationOrdersReconciliationOrdersQuery {
  date?: string;
  page?: string;
  pageSize?: string;
  shopId?: string;
}

export type StoreFinanceReconciliationOrdersReconciliationOrdersResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreFinanceReconciliationOrdersByOrderIdRepairRepairPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreFinanceTransactionsTransactionsQuery {
  from?: string;
  page?: string;
  pageSize?: string;
  payMethod?: string;
  shopId?: string;
  to?: string;
  type?: string;
}

export type StoreFinanceTransactionsTransactionsResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreImportsByBatchNoDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreImportsByBatchNoConfirmConfirmPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreImportsByBatchNoErrorsCsvAsyncResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreImportsTemplatesTemplateQuery {
  type?: string;
}

export type StoreImportsTemplatesTemplateResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreImportsValidateValidatePostBody = ValidateImportDto;

export type StoreImportsValidateValidatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreNotificationsSlotsSlotReminderStatesQuery {
  shopId?: string;
  slotIds?: string;
}

export type StoreNotificationsSlotsSlotReminderStatesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreNotificationsSubscriptionsSummaryResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreNotificationsSubscriptionsTestTestPostBody = TestSubscriptionDto;

export type StoreNotificationsSubscriptionsTestTestPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreNotificationsTemplatesTemplatesResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreOrdersListQuery {
  channel?: string;
  date?: string;
  page?: string;
  pageSize?: string;
  refund?: string;
  shopId?: string;
  status?: string;
  themeId?: string;
}

export type StoreOrdersListResponse = { code: 0; message: "ok"; data: { list: Order[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersCreatePostBody = CreateOrderDto;

export type StoreOrdersCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdDetailResponse = { code: 0; message: "ok"; data: OrderDetail; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdCancelCancelPostBody = CancelOrderDto;

export type StoreOrdersByOrderIdCancelCancelPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdCheckinCheckinPostBody = CheckinOrderDto;

export type StoreOrdersByOrderIdCheckinCheckinPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdCheckinRevertRevertCheckinPostBody = CheckinRevertDto;

export type StoreOrdersByOrderIdCheckinRevertRevertCheckinPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdPaymentsListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdPaymentsRegisterPostBody = RegisterPaymentDto;

export type StoreOrdersByOrderIdPaymentsRegisterPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdRefundRefundProgressResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdRefundRefundPostBody = RefundOrderDto;

export type StoreOrdersByOrderIdRefundRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdRefundRequestRequestRefundPostBody = RefundRequestDto;

export type StoreOrdersByOrderIdRefundRequestRequestRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdRefundRequestCancelWithdrawRefundPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdRescheduleReschedulePostBody = RescheduleOrderDto;

export type StoreOrdersByOrderIdRescheduleReschedulePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreOrdersByOrderIdRescheduleCandidatesRescheduleCandidatesQuery {
  from?: string;
  to?: string;
}

export type StoreOrdersByOrderIdRescheduleCandidatesRescheduleCandidatesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreOrdersByOrderIdRescheduleQuoteRescheduleQuoteQuery {
  targetSlotId?: string;
}

export type StoreOrdersByOrderIdRescheduleQuoteRescheduleQuoteResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreOrdersByOrderIdRevealPhoneRevealPhonePostBody = RevealPhoneDto;

export type StoreOrdersByOrderIdRevealPhoneRevealPhonePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreOrdersCheckinLookupLookupCheckinQuery {
  code?: string;
  shopId?: string;
}

export type StoreOrdersCheckinLookupLookupCheckinResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreOverviewPendingCountsPendingCountsQuery {
  date?: string;
  shopId?: string;
}

export type StoreOverviewPendingCountsPendingCountsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreOverviewShopsShopsQuery {
  date?: string;
}

export type StoreOverviewShopsShopsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreRefundsListQuery {
  from?: string;
  page?: string;
  pageSize?: string;
  queue?: string;
  shopId?: string;
  status?: string;
  to?: string;
}

export type StoreRefundsListResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsCreatePostBody = CreateItemizedRefundDto;

export type StoreRefundsCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsByRefundIdDetailResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsByRefundIdApproveApprovePostBody = ApproveRefundDto;

export type StoreRefundsByRefundIdApproveApprovePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsByRefundIdItemsByItemIdApproveApproveItemPostBody = ApproveRefundDto;

export type StoreRefundsByRefundIdItemsByItemIdApproveApproveItemPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsByRefundIdItemsByItemIdRejectRejectItemPostBody = RejectRefundDto;

export type StoreRefundsByRefundIdItemsByItemIdRejectRejectItemPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsByRefundIdOfflineSettleOfflineSettlePostBody = ManualRefundDto;

export type StoreRefundsByRefundIdOfflineSettleOfflineSettlePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsByRefundIdRejectRejectPostBody = RejectRefundDto;

export type StoreRefundsByRefundIdRejectRejectPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsByRefundIdRetryRetryPostBody = RetryRefundDto;

export type StoreRefundsByRefundIdRetryRetryPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRefundsByRefundIdTicketTicketPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsAttributionAttributionQuery {
  from?: string;
  groupBy?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsAttributionAttributionResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsAttributionCsvAsyncQuery {
  channel?: string;
  from?: string;
  groupBy?: string;
  material?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsAttributionCsvAsyncResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsAttributionMatrixAttributionMatrixQuery {
  channel?: string;
  from?: string;
  groupBy?: string;
  material?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsAttributionMatrixAttributionMatrixResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsAttributionOrdersAttributionOrdersQuery {
  colKey?: string;
  from?: string;
  groupBy?: string;
  page?: string;
  pageSize?: string;
  rowKey?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsAttributionOrdersAttributionOrdersResponse = { code: 0; message: "ok"; data: { list: { [key: string]: unknown; }[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsChannelsChannelsQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsChannelsChannelsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsGroupsGroupsQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsGroupsGroupsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsOccupancyOccupancyQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsOccupancyOccupancyResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsOverviewOverviewQuery {
  date?: string;
  shopId?: string;
}

export type StoreReportsOverviewOverviewResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsShareFunnelShareFunnelQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsShareFunnelShareFunnelResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsThemesThemesQuery {
  from?: string;
  shopId?: string;
  to?: string;
}

export type StoreReportsThemesThemesResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsWeeklyGetQuery {
  shopId?: string;
  weekStart?: string;
}

export type StoreReportsWeeklyGetResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreReportsWeeklyPushPushPostQuery {
  shopId?: string;
}

export type StoreReportsWeeklyPushPushPostBody = WeeklyPushBody;

export type StoreReportsWeeklyPushPushPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreRoomsCreatePostQuery {
  shopId?: string;
}

export type StoreRoomsCreatePostBody = RoomFormDto;

export type StoreRoomsCreatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreRoomsByRoomIdUpdateUpdatePostBody = RoomFormDto;

export type StoreRoomsByRoomIdUpdateUpdatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreRoomsMetaMetaQuery {
  shopId?: string;
}

export type StoreRoomsMetaMetaResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreShopsByShopIdSlotsListQuery {
  from?: string;
  roomId?: string;
  status?: string;
  themeId?: string;
  to?: string;
}

export type StoreShopsByShopIdSlotsListResponse = { code: 0; message: "ok"; data: { list: PublicSlot[]; total: number; page: number; pageSize: number; [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsCreatePostBody = CreateSlotDto;

export type StoreSlotsCreatePostResponse = { code: 0; message: "ok"; data: PublicSlot; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdDetailResponse = { code: 0; message: "ok"; data: PublicSlot; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdAssignAssignPostBody = AssignTaskDto;

export type StoreSlotsBySlotIdAssignAssignPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCancelCancelPostBody = CancelSlotDto;

export type StoreSlotsBySlotIdCancelCancelPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingBoardResponse = { code: 0; message: "ok"; data: CastingBoard; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingAssignAssignPostBody = AssignCastDto;

export type StoreSlotsBySlotIdCastingAssignAssignPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingAutoAssignAutoAssignPostBody = AutoAssignDto;

export type StoreSlotsBySlotIdCastingAutoAssignAutoAssignPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingAutoAssignUndoUndoAutoAssignPostBody = UndoAutoAssignDto;

export type StoreSlotsBySlotIdCastingAutoAssignUndoUndoAutoAssignPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingChangeRequestApproveApproveChangePostBody = HandleChangeRequestDto;

export type StoreSlotsBySlotIdCastingChangeRequestApproveApproveChangePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingChangeRequestRejectRejectChangePostBody = HandleChangeRequestDto;

export type StoreSlotsBySlotIdCastingChangeRequestRejectRejectChangePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingNotifyNotifyCharactersPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingRejectRejectPostBody = RejectCastDto;

export type StoreSlotsBySlotIdCastingRejectRejectPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCastingReleaseReleasePostBody = ReleaseCastDto;

export type StoreSlotsBySlotIdCastingReleaseReleasePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdCompleteCompletePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdConflictsConflictsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdDissolveDissolvePostBody = DissolveGroupDto;

export type StoreSlotsBySlotIdDissolveDissolvePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdForceConfirmForceConfirmPostBody = ForceConfirmDto;

export type StoreSlotsBySlotIdForceConfirmForceConfirmPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdPublishPublishPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdRemindRemindPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdRemindersLogsResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdStaffGapBoardResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdStaffGapInviteInvitePostBody = GapInviteDto;

export type StoreSlotsBySlotIdStaffGapInviteInvitePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreSlotsBySlotIdStartStartPostBody = StartSlotDto;

export type StoreSlotsBySlotIdStartStartPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreStaffAttendanceCodeAttendanceCodeQuery {
  shopId?: string;
}

export type StoreStaffAttendanceCodeAttendanceCodeResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreTasksListQuery {
  date?: string;
  role?: string;
  shopId?: string;
  staffId?: string;
  status?: string;
}

export type StoreTasksListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreTasksByTaskIdAcceptAcceptPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreTasksByTaskIdAttendanceRecordPostBody = AttendanceDto;

export type StoreTasksByTaskIdAttendanceRecordPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreTasksByTaskIdCheckinCheckinPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreTasksByTaskIdDeclineDeclinePostBody = DeclineTaskDto;

export type StoreTasksByTaskIdDeclineDeclinePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreTasksByTaskIdHoldConfirmConfirmHoldPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreTasksByTaskIdHoldReassignReassignHoldPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreThemesCreatePostQuery {
  shopId?: string;
}

export type StoreThemesCreatePostBody = ThemeFormDto;

export type StoreThemesCreatePostResponse = { code: 0; message: "ok"; data: Theme; traceId?: string; [key: string]: unknown; };

export type StoreThemesByThemeIdAssetPackAssetPackResponse = { code: 0; message: "ok"; data: ThemeAssetPack; traceId?: string; [key: string]: unknown; };

export type StoreThemesByThemeIdCharactersListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreThemesByThemeIdCharactersSavePostBody = SaveCharactersDto;

export type StoreThemesByThemeIdCharactersSavePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreThemesByThemeIdEditEditResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface StoreThemesByThemeIdPrecheckPrecheckPostQuery {
  force?: string;
}

export type StoreThemesByThemeIdPrecheckPrecheckPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreThemesByThemeIdSubmitReviewSubmitReviewPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type StoreThemesByThemeIdUpdateUpdatePostBody = ThemeFormDto;

export type StoreThemesByThemeIdUpdateUpdatePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export interface TasksListQuery {
  date?: string;
  role?: string;
  shopId?: string;
  staffId?: string;
  status?: string;
}

export type TasksListResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type TasksByTaskIdAcceptAcceptPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type TasksByTaskIdCheckinCheckinPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type TasksByTaskIdDeclineDeclinePostBody = DeclineTaskDto;

export type TasksByTaskIdDeclineDeclinePostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type TasksByTaskIdHoldConfirmConfirmHoldPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };

export type TasksByTaskIdHoldReassignReassignHoldPostResponse = { code: 0; message: "ok"; data: { [key: string]: unknown; }; traceId?: string; [key: string]: unknown; };
