/**
 * 请求体 schema（zod 唯一来源）。
 *
 * 由 apps/api 的 class-validator DTO 在基线 1652969 上一次性转写而来；此后本文件是唯一来源，
 * 端点登记（src/endpoints/*.ts）只引用这里的 schema，不再引用 DTO 类。
 * 生成物（generated/openapi.json、generated/types.ts）由 npm run generate 产出。
 */
import { z } from 'zod';


export const AcceptTaskDtoSchema = z.object({
  confirmConflict: z.boolean().optional(),
});
export type AcceptTaskDto = z.infer<typeof AcceptTaskDtoSchema>;

export const AccountCloseBodySchema = z.object({
  confirmText: z.string().max(20),
});
export type AccountCloseBody = z.infer<typeof AccountCloseBodySchema>;

export const AddAddonDtoSchema = z.object({
  /** 请选择加购项 */
  skuId: z.string().regex(/^\d+$/),
  qty: z.int().min(1).max(20),
  collectMode: z.enum(['IMMEDIATE', 'LATER']).optional(),
  payMethod: z.string().max(20).optional(),
  note: z.string().max(100).optional(),
});
export type AddAddonDto = z.infer<typeof AddAddonDtoSchema>;

export const AddonPaymentDtoSchema = z.object({
  amount: z.int().min(1),
  payMethod: z.string().max(20),
  collectedNote: z.string().max(100).optional(),
});
export type AddonPaymentDto = z.infer<typeof AddonPaymentDtoSchema>;

export const AddonResourceConfigDtoSchema = z.object({
  id: z.string().max(20).optional(),
  resourceType: z.string(),
  /** 资源名称不能为空 */
  name: z.string().max(30).min(1),
  capacity: z.int().min(1).max(20),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  sortNo: z.int().optional(),
});
export type AddonResourceConfigDto = z.infer<typeof AddonResourceConfigDtoSchema>;

export const AddonSkuConfigDtoSchema = z.object({
  id: z.string().max(20).optional(),
  /** 名称不能为空 */
  name: z.string().max(30).min(1),
  skuType: z.string(),
  themeId: z.string().regex(/^\d+$/).nullable().optional(),
  subtitle: z.string().max(40).optional(),
  price: z.int().min(0).max(1000000),
  depositAmount: z.int().min(0).max(1000000).optional(),
  durationMin: z.int().min(0).max(600).optional(),
  bufferMin: z.int().min(0).max(180).optional(),
  capacityPerSlot: z.int().min(0).max(99).optional(),
  resourceType: z.string().nullable().optional(),
  refundRuleCode: z.string().optional(),
  leadMinutes: z.int().min(0).max(240).optional(),
  sizes: z.array(z.string()).max(8).optional(),
  photosIncluded: z.int().min(0).max(99).optional(),
  status: z.enum(['ONLINE', 'OFFLINE']).optional(),
  sortNo: z.int().optional(),
});
export type AddonSkuConfigDto = z.infer<typeof AddonSkuConfigDtoSchema>;

export const AddonStatusDtoSchema = z.object({
  status: z.enum(['IN_SERVICE', 'DONE', 'CANCELLED']),
  reason: z.string().max(200).optional(),
});
export type AddonStatusDto = z.infer<typeof AddonStatusDtoSchema>;

export const AiControllerSchema = z.object({
});
export type AiController = z.infer<typeof AiControllerSchema>;

export const AiThemeSettingDtoSchema = z.object({
  themeId: z.string().regex(/^\d+$/),
  enabled: z.boolean(),
});
export type AiThemeSettingDto = z.infer<typeof AiThemeSettingDtoSchema>;

export const ApproveRefundDtoSchema = z.object({
  note: z.string().max(200).optional(),
});
export type ApproveRefundDto = z.infer<typeof ApproveRefundDtoSchema>;

export const AssignCastDtoSchema = z.object({
  characterId: z.string().regex(/^\d+$/),
  orderId: z.string().regex(/^\d+$/),
});
export type AssignCastDto = z.infer<typeof AssignCastDtoSchema>;

export const AssignTaskDtoSchema = z.object({
  roleType: z.enum(['DM', 'NPC', 'CONTROL', 'MAKEUP']),
  /** 请选择人员 */
  staffId: z.string().regex(/^\d+$/),
  characterName: z.string().max(40).optional(),
  difficulty: z.enum(['A', 'B', 'C']).optional(),
  feeType: z.enum(['PER_SHOW', 'HOURLY']).optional(),
  feeAmount: z.int().min(0).optional(),
  note: z.string().max(200).optional(),
});
export type AssignTaskDto = z.infer<typeof AssignTaskDtoSchema>;

export const AssignTicketDtoSchema = z.object({
  assigneeOpsUserId: z.string().regex(/^\d+$/),
  note: z.string().max(500).optional(),
});
export type AssignTicketDto = z.infer<typeof AssignTicketDtoSchema>;

export const AttendanceDtoSchema = z.object({
  attendanceStatus: z.unknown(),
  reason: z.string().max(200).optional(),
});
export type AttendanceDto = z.infer<typeof AttendanceDtoSchema>;

export const AutoAssignDtoSchema = z.object({
  overrideReject: z.boolean().optional(),
});
export type AutoAssignDto = z.infer<typeof AutoAssignDtoSchema>;

export const CancelLeaveDtoSchema = z.object({
  reason: z.string().max(200).optional(),
});
export type CancelLeaveDto = z.infer<typeof CancelLeaveDtoSchema>;

export const CancelOrderDtoSchema = z.object({
  reason: z.string().max(200).optional(),
});
export type CancelOrderDto = z.infer<typeof CancelOrderDtoSchema>;

export const SlotReasonDtoSchema = z.object({
  reason: z.string().max(200).optional(),
});
export type SlotReasonDto = z.infer<typeof SlotReasonDtoSchema>;

export const CancelSlotDtoSchema = z.object({
  reason: z.string().max(200).optional(),
});
export type CancelSlotDto = z.infer<typeof CancelSlotDtoSchema>;

export const CashierCreateOrderDtoSchema = z.object({
  /** 场次不能为空 */
  slotId: z.string().regex(/^\d+$/),
  mode: z.enum(['PACKAGE', 'GROUP']),
  seats: z.int().min(1).max(30),
  /** 联系人姓名不能为空 */
  contactName: z.string().max(20),
  /** 联系人手机号不能为空 */
  contactPhone: z.string().regex(/^1[3-9]\d{9}$/),
  collectMode: z.enum(['IMMEDIATE', 'LATER']),
  payMethod: z.string().optional(),
  paidAmount: z.int().min(0).optional(),
  note: z.string().max(100).optional(),
  overrideAmount: z.int().min(1).optional(),
  overrideReason: z.string().max(200).optional(),
  remark: z.string().max(200).optional(),
});
export type CashierCreateOrderDto = z.infer<typeof CashierCreateOrderDtoSchema>;

export const ChangeCastRequestDtoSchema = z.object({
  reason: z.string().optional(),
});
export type ChangeCastRequestDto = z.infer<typeof ChangeCastRequestDtoSchema>;

export const CharacterIntentBodySchema = z.object({
  characterIds: z.array(z.string().regex(/^\d+$/)).max(3).min(1),
});
export type CharacterIntentBody = z.infer<typeof CharacterIntentBodySchema>;

export const CostumeItemDtoSchema = z.object({
  id: z.string().max(20).optional(),
  name: z.string().max(30),
  imageUrl: z.string().max(500).nullable().optional(),
  rentable: z.boolean().optional(),
  sizes: z.string().max(30).optional(),
  priceDelta: z.int().min(0).optional(),
  sortNo: z.int().optional(),
  status: z.enum(['ONLINE', 'OFFLINE']).optional(),
});
export type CostumeItemDto = z.infer<typeof CostumeItemDtoSchema>;

export const CharacterItemDtoSchema = z.object({
  id: z.string().max(20).optional(),
  name: z.string().max(20),
  genderHint: z.enum(['MALE', 'FEMALE', 'ANY']).optional(),
  archetype: z.string().max(20).optional(),
  summary: z.string().max(40).optional(),
  bio: z.string().max(300).optional(),
  difficulty: z.int().min(1).optional(),
  fitTags: z.array(z.string()).max(5).optional(),
  isCrossGender: z.boolean().optional(),
  emotionalLine: z.enum(['NONE', 'LIGHT', 'HEAVY']).optional(),
  intimacyLevel: z.int().min(0).optional(),
  portraitUrl: z.string().max(500).nullable().optional(),
  status: z.enum(['ONLINE', 'OFFLINE']).optional(),
  costumes: z.array(CostumeItemDtoSchema).max(8).optional(),
});
export type CharacterItemDto = z.infer<typeof CharacterItemDtoSchema>;

export const CharactersMiniControllerSchema = z.object({
});
export type CharactersMiniController = z.infer<typeof CharactersMiniControllerSchema>;

export const CheckinOrderDtoSchema = z.object({
  qrToken: z.string().max(64).optional(),
  force: z.boolean().optional(),
});
export type CheckinOrderDto = z.infer<typeof CheckinOrderDtoSchema>;

export const CheckinRevertDtoSchema = z.object({
  /** 请填写撤销原因（2–200 字） */
  reason: z.string().max(200).min(2),
});
export type CheckinRevertDto = z.infer<typeof CheckinRevertDtoSchema>;

export const ChecklistItemDtoSchema = z.object({
  /** 检查项 key 不能为空 */
  itemKey: z.string().max(40),
  checked: z.boolean(),
  note: z.string().max(200).optional(),
  photoUrl: z.string().max(500).optional(),
});
export type ChecklistItemDto = z.infer<typeof ChecklistItemDtoSchema>;

export const CloseTicketDtoSchema = z.object({
  closeNote: z.string().max(300).min(5),
});
export type CloseTicketDto = z.infer<typeof CloseTicketDtoSchema>;

export const CompleteChecklistDtoSchema = z.object({
  type: z.enum(['OPEN', 'RESET', 'SAFETY']),
});
export type CompleteChecklistDto = z.infer<typeof CompleteChecklistDtoSchema>;

export const ComplianceDtoSchema = z.object({
  themeId: z.string().regex(/^\d+$/),
  text: z.string().optional(),
});
export type ComplianceDto = z.infer<typeof ComplianceDtoSchema>;

export const ConsentDtoSchema = z.object({
  consentType: z.enum(['PRIVACY', 'PHONE', 'LOCATION', 'AI_FACE', 'MINOR', 'MARKETING', 'TERMS']),
  version: z.string().max(20),
  granted: z.boolean(),
  scene: z.string().max(32).optional(),
  orderId: z.string().regex(/^\d+$/).optional(),
});
export type ConsentDto = z.infer<typeof ConsentDtoSchema>;

export const CreateAccountDtoSchema = z.object({
  name: z.string().max(40).min(2),
  phone: z.string().regex(/^1\d{10}$/),
  roleCode: z.enum(['PLATFORM_ADMIN', 'PLATFORM_OPS', 'CONTENT_REVIEWER', 'PLATFORM_CS', 'PLATFORM_FINANCE']),
});
export type CreateAccountDto = z.infer<typeof CreateAccountDtoSchema>;

export const CreateBannerDtoSchema = z.object({
  scopeType: z.enum(['PLATFORM', 'TENANT', 'SHOP']),
  tenantId: z.string().regex(/^\d+$/).optional(),
  shopId: z.string().regex(/^\d+$/).optional(),
  position: z.enum(['MINI_HOME', 'MINI_SHOP', 'MINI_ACTIVITY']),
  title: z.string().max(60).min(2),
  imageUrl: z.string().max(500).min(1),
  linkType: z.enum(['NONE', 'THEME', 'SLOT', 'ACTIVITY', 'PAGE']),
  linkValue: z.string().max(200).optional(),
  startAt: z.string(),
  endAt: z.string(),
  sortNo: z.int().min(0).optional(),
});
export type CreateBannerDto = z.infer<typeof CreateBannerDtoSchema>;

export const CreateExportDtoSchema = z.object({
  exportType: z.unknown(),
  shopId: z.string().regex(/^\d+$/).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  status: z.string().max(40).optional(),
  keyword: z.string().max(60).optional(),
  plain: z.boolean().optional(),
  confirmPlain: z.boolean().optional(),
  idempotencyKey: z.string().max(64).optional(),
});
export type CreateExportDto = z.infer<typeof CreateExportDtoSchema>;

export const InspectionItemDtoSchema = z.object({
  itemCode: z.string().max(32),
  passed: z.boolean(),
  note: z.string().max(200).optional(),
});
export type InspectionItemDto = z.infer<typeof InspectionItemDtoSchema>;

export const CreateInspectionDtoSchema = z.object({
  shopId: z.string().regex(/^\d+$/),
  items: z.array(InspectionItemDtoSchema).min(1),
  note: z.string().max(300).optional(),
  readyMarked: z.boolean().optional(),
});
export type CreateInspectionDto = z.infer<typeof CreateInspectionDtoSchema>;

export const CreateItemizedRefundDtoSchema = z.object({
  /** 请指定订单 */
  orderId: z.string(),
  scope: z.enum(['FULL', 'ADDON']),
  /** 加购项参数不合法 */
  addonIds: z.array(z.string()).optional(),
  reason: z.string().max(200).optional(),
});
export type CreateItemizedRefundDto = z.infer<typeof CreateItemizedRefundDtoSchema>;

export const CreateLeaveDtoSchema = z.object({
  type: z.unknown(),
  startAt: z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/),
  endAt: z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/),
  reason: z.string().max(200).min(5),
  photo: z.string().max(500).optional(),
  conflictAck: z.boolean().optional(),
});
export type CreateLeaveDto = z.infer<typeof CreateLeaveDtoSchema>;

export const OrderParticipantDtoSchema = z.object({
  /** 参与人昵称不能为空 */
  name: z.string().max(40),
  phone: z.string().regex(/^1[3-9]\d{9}$/).optional(),
});
export type OrderParticipantDto = z.infer<typeof OrderParticipantDtoSchema>;

export const CreateOrderDtoSchema = z.object({
  /** 场次不能为空 */
  slotId: z.string().regex(/^\d+$/),
  mode: z.enum(['PACKAGE', 'GROUP']),
  seats: z.int().min(1).max(30),
  /** 联系人姓名不能为空 */
  contactName: z.string().max(20),
  /** 联系人手机号不能为空 */
  contactPhone: z.string().regex(/^1[3-9]\d{9}$/),
  channel: z.enum(['SELF', 'MEITUAN', 'DOUYIN', 'OFFLINE', 'MINI']).optional(),
  shareNo: z.string().max(24).optional(),
  qrCodeId: z.string().regex(/^\d+$/).optional(),
  participants: z.array(OrderParticipantDtoSchema).optional(),
  rulesAccepted: z.boolean().optional(),
  idempotencyKey: z.string().max(64).optional(),
  remark: z.string().max(200).optional(),
});
export type CreateOrderDto = z.infer<typeof CreateOrderDtoSchema>;

export const CreateReconcileRunDtoSchema = z.object({
  shopId: z.string().regex(/^\d+$/).optional(),
  shopIds: z.array(z.string().regex(/^\d+$/)).max(50).optional(),
  date: z.string().optional(),
});
export type CreateReconcileRunDto = z.infer<typeof CreateReconcileRunDtoSchema>;

export const CreateShiftRequestDtoSchema = z.object({
  reason: z.unknown(),
  note: z.string().max(200).optional(),
  toStaffId: z.int().min(1).optional(),
});
export type CreateShiftRequestDto = z.infer<typeof CreateShiftRequestDtoSchema>;

export const CreateShopDtoSchema = z.object({
  tenantId: z.string().regex(/^\d+$/).optional(),
  name: z.string().max(40).min(2),
  city: z.string().max(32).min(2),
  address: z.string().max(200).min(5),
  phone: z.string().max(20),
  businessOpenTime: z.string().optional(),
  businessCloseTime: z.string().optional(),
  managerPhone: z.string(),
  managerName: z.string().max(40).min(2),
});
export type CreateShopDto = z.infer<typeof CreateShopDtoSchema>;

export const RequiredRoleDtoSchema = z.object({
  roleType: z.enum(['DM', 'NPC', 'CONTROL', 'MAKEUP']),
  count: z.int().min(1).max(10),
  difficulty: z.enum(['A', 'B', 'C']).optional(),
});
export type RequiredRoleDto = z.infer<typeof RequiredRoleDtoSchema>;

export const CreateSlotDtoSchema = z.object({
  /** 门店不能为空 */
  shopId: z.string().regex(/^\d+$/),
  /** 主题不能为空 */
  themeId: z.string().regex(/^\d+$/),
  /** 场地不能为空 */
  roomId: z.string().regex(/^\d+$/),
  /** 开场时间不能为空 */
  startAt: z.string(),
  saleMode: z.enum(['PACKAGE', 'GROUP', 'MIXED']).optional(),
  packagePrice: z.int().min(0).optional(),
  seatPrice: z.int().min(0).optional(),
  depositType: z.enum(['RATE', 'FIXED']).optional(),
  depositValue: z.number().min(0).optional(),
  bufferMin: z.int().min(0).max(120).optional(),
  groupDeadline: z.string().optional(),
  minPlayers: z.int().min(1).max(30).optional(),
  maxPlayers: z.int().min(1).max(30).optional(),
  requiredRoles: z.array(RequiredRoleDtoSchema).optional(),
  source: z.enum(['SELF', 'MEITUAN', 'DOUYIN', 'OFFLINE']).optional(),
  note: z.string().max(200).optional(),
});
export type CreateSlotDto = z.infer<typeof CreateSlotDtoSchema>;

export const CreateTicketDtoSchema = z.object({
  type: z.unknown(),
  shopId: z.string().regex(/^\d+$/).optional(),
  orderId: z.string().regex(/^\d+$/).optional(),
  refundId: z.string().regex(/^\d+$/).optional(),
  themeId: z.string().regex(/^\d+$/).optional(),
  subject: z.string().max(100).min(4),
  description: z.string().max(1000).optional(),
  priority: z.enum(['P0', 'P1', 'P2']).optional(),
});
export type CreateTicketDto = z.infer<typeof CreateTicketDtoSchema>;

export const CreateTimeLogDtoSchema = z.object({
  event: z.unknown(),
  note: z.string().max(200).optional(),
});
export type CreateTimeLogDto = z.infer<typeof CreateTimeLogDtoSchema>;

export const DecideShiftDtoSchema = z.object({
  note: z.string().max(200).optional(),
  toStaffId: z.int().min(1).optional(),
});
export type DecideShiftDto = z.infer<typeof DecideShiftDtoSchema>;

export const DeclineTaskDtoSchema = z.object({
  reason: z.string().max(200).optional(),
});
export type DeclineTaskDto = z.infer<typeof DeclineTaskDtoSchema>;

export const DisableAccountDtoSchema = z.object({
  reason: z.string().max(200).min(3),
});
export type DisableAccountDto = z.infer<typeof DisableAccountDtoSchema>;

export const DissolveGroupDtoSchema = z.object({
  reason: z.string().max(200).optional(),
});
export type DissolveGroupDto = z.infer<typeof DissolveGroupDtoSchema>;

export const FavoriteToggleBodySchema = z.object({
  targetType: z.enum(['SHOP', 'THEME']),
  targetId: z.string().regex(/^\d+$/),
});
export type FavoriteToggleBody = z.infer<typeof FavoriteToggleBodySchema>;

export const ForceConfirmDtoSchema = z.object({
  reason: z.string().max(200).optional(),
});
export type ForceConfirmDto = z.infer<typeof ForceConfirmDtoSchema>;

export const GapInviteDtoSchema = z.object({
  roleType: z.unknown(),
  staffIds: z.array(z.number()).min(1).max(3).min(1),
});
export type GapInviteDto = z.infer<typeof GapInviteDtoSchema>;

export const GapRespondDtoSchema = z.object({
  action: z.enum(['ACCEPT', 'DECLINE']),
  declineReason: z.string().max(200).optional(),
});
export type GapRespondDto = z.infer<typeof GapRespondDtoSchema>;

export const GrantSubscriptionDtoSchema = z.object({
  templateCode: z.string(),
  action: z.enum(['ACCEPT', 'REJECT']),
  sceneCode: z.string().regex(/^N-\d{2}$/).optional(),
  sourcePage: z.string().max(32).optional(),
});
export type GrantSubscriptionDto = z.infer<typeof GrantSubscriptionDtoSchema>;

export const HandleChangeRequestDtoSchema = z.object({
  orderId: z.string().regex(/^\d+$/),
  reason: z.string().optional(),
});
export type HandleChangeRequestDto = z.infer<typeof HandleChangeRequestDtoSchema>;

export const LoginDtoSchema = z.object({
  /** 手机号不能为空 */
  phone: z.string().regex(/^1[3-9]\d{9}$/),
  /** 验证码不能为空 */
  code: z.string().regex(/^\d+$/),
  accountType: z.enum(['STAFF', 'PLAYER']).optional(),
});
export type LoginDto = z.infer<typeof LoginDtoSchema>;

export const MakeupAppealDtoSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(['IN', 'OUT']),
  actualTime: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/),
  reason: z.string().max(200).min(5),
  photo: z.string().max(500).optional(),
  idempotencyKey: z.string().optional(),
});
export type MakeupAppealDto = z.infer<typeof MakeupAppealDtoSchema>;

export const ManualRefundDtoSchema = z.object({
  amount: z.int().min(1),
  payMethod: z.enum(['CASH', 'TRANSFER', 'OFFLINE_TRANSFER', 'OTHER']).optional(),
  note: z.string().max(100).optional(),
  collectedNote: z.string().max(100).optional(),
  voucherNo: z.string().max(64).optional(),
});
export type ManualRefundDto = z.infer<typeof ManualRefundDtoSchema>;

export const MaterialReviewDtoSchema = z.object({
  action: z.enum(['ADOPT', 'DISCARD']),
  itemIds: z.array(z.number()).optional(),
  revised: z.unknown().optional(),
  note: z.string().optional(),
});
export type MaterialReviewDto = z.infer<typeof MaterialReviewDtoSchema>;

export const MaterialsDtoSchema = z.object({
  themeId: z.string().regex(/^\d+$/),
  players: z.int().min(1).max(30),
  durationMin: z.int().min(30).max(300),
});
export type MaterialsDto = z.infer<typeof MaterialsDtoSchema>;

export const MiniControllerSchema = z.object({
});
export type MiniController = z.infer<typeof MiniControllerSchema>;

export const MockSettleDtoSchema = z.object({
  /** 订单不能为空 */
  orderId: z.string().regex(/^\d+$/),
});
export type MockSettleDto = z.infer<typeof MockSettleDtoSchema>;

export const OnboardDecisionDtoSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().max(200).optional(),
});
export type OnboardDecisionDto = z.infer<typeof OnboardDecisionDtoSchema>;

export const PaymentCallbackDtoSchema = z.object({
  /** 商户单号不能为空 */
  outTradeNo: z.string().max(32),
  amount: z.int().min(1),
  providerTxnId: z.string().max(64).optional(),
  success: z.boolean().optional(),
});
export type PaymentCallbackDto = z.infer<typeof PaymentCallbackDtoSchema>;

export const PlatformLoginDtoSchema = z.object({
  /** 手机号不能为空 */
  phone: z.string().regex(/^1[3-9]\d{9}$/),
  /** 密码不能为空 */
  password: z.string(),
});
export type PlatformLoginDto = z.infer<typeof PlatformLoginDtoSchema>;

export const PrepayDtoSchema = z.object({
  /** 订单不能为空 */
  orderId: z.string().regex(/^\d+$/),
});
export type PrepayDto = z.infer<typeof PrepayDtoSchema>;

export const PromoBannerQuerySchema = z.object({
  shopId: z.string().regex(/^\d+$/),
  position: z.string().optional(),
  limit: z.string().regex(/^\d+$/).optional(),
});
export type PromoBannerQuery = z.infer<typeof PromoBannerQuerySchema>;

export const PublicControllerSchema = z.object({
});
export type PublicController = z.infer<typeof PublicControllerSchema>;

export const PublicServiceSchema = z.object({
});
export type PublicService = z.infer<typeof PublicServiceSchema>;

export const PublishOfferDtoSchema = z.object({
  slotId: z.string().regex(/^\d+$/),
  offerDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  promoPriceFen: z.int().min(100).optional(),
  note: z.string().max(200).optional(),
});
export type PublishOfferDto = z.infer<typeof PublishOfferDtoSchema>;

export const PublishTemplateDtoSchema = z.object({
  version: z.int().min(1),
});
export type PublishTemplateDto = z.infer<typeof PublishTemplateDtoSchema>;

export const PunchDtoSchema = z.object({
  source: z.enum(['QR', 'GPS']),
  scene: z.string().max(64).optional(),
  lat: z.number().min(-90).optional(),
  lng: z.number().min(-180).optional(),
  accuracy: z.number().optional(),
  deviceId: z.string().max(64).optional(),
  idempotencyKey: z.string().max(64).optional(),
});
export type PunchDto = z.infer<typeof PunchDtoSchema>;

export const QrResolveBodySchema = z.object({
  scene: z.string(),
});
export type QrResolveBody = z.infer<typeof QrResolveBodySchema>;

export const QrResolveDtoSchema = z.object({
  scene: z.string(),
});
export type QrResolveDto = z.infer<typeof QrResolveDtoSchema>;

export const RefundOrderDtoSchema = z.object({
  amount: z.int().min(1).optional(),
  reason: z.string().max(200).optional(),
});
export type RefundOrderDto = z.infer<typeof RefundOrderDtoSchema>;

export const RefundRequestDtoSchema = z.object({
  reasonCode: z.enum(['NO_TIME', 'CHANGE_PLAN', 'OTHER']),
  reason: z.string().max(200).optional(),
});
export type RefundRequestDto = z.infer<typeof RefundRequestDtoSchema>;

export const RegisterPaymentDtoSchema = z.object({
  payType: z.enum(['DEPOSIT', 'FULL', 'EXTRA']),
  payMethod: z.string(),
  amount: z.int().min(1),
  collectedNote: z.string().max(100).optional(),
});
export type RegisterPaymentDto = z.infer<typeof RegisterPaymentDtoSchema>;

export const RejectCastDtoSchema = z.object({
  orderId: z.string().regex(/^\d+$/),
  reason: z.string().optional(),
});
export type RejectCastDto = z.infer<typeof RejectCastDtoSchema>;

export const RejectRefundDtoSchema = z.object({
  /** 请填写驳回原因，玩家会看到这段说明 */
  reason: z.string().max(200).min(5),
});
export type RejectRefundDto = z.infer<typeof RejectRefundDtoSchema>;

export const RejectTaskDtoSchema = z.object({
  reason: z.unknown(),
  remark: z.string().max(200).optional(),
});
export type RejectTaskDto = z.infer<typeof RejectTaskDtoSchema>;

export const ReleaseCastDtoSchema = z.object({
  orderId: z.string().regex(/^\d+$/),
  reason: z.string().optional(),
});
export type ReleaseCastDto = z.infer<typeof ReleaseCastDtoSchema>;

export const RepriceAddonDtoSchema = z.object({
  unitPrice: z.int().min(0).max(1000000),
  /** 请填写改价原因 */
  reason: z.string().max(200).min(5),
});
export type RepriceAddonDto = z.infer<typeof RepriceAddonDtoSchema>;

export const RescheduleOrderDtoSchema = z.object({
  /** 目标场次不能为空 */
  targetSlotId: z.string().regex(/^\d+$/),
  reason: z.string().max(200).optional(),
});
export type RescheduleOrderDto = z.infer<typeof RescheduleOrderDtoSchema>;

export const ReserveAddonItemDtoSchema = z.object({
  /** 请选择加购项 */
  skuId: z.string().regex(/^\d+$/),
  qty: z.int().min(1).max(20),
  size: z.string().max(20).optional(),
  note: z.string().max(100).optional(),
});
export type ReserveAddonItemDto = z.infer<typeof ReserveAddonItemDtoSchema>;

export const ReserveAddonsDtoSchema = z.object({
  items: z.array(ReserveAddonItemDtoSchema).max(10),
});
export type ReserveAddonsDto = z.infer<typeof ReserveAddonsDtoSchema>;

export const ResolveReconcileDiffDtoSchema = z.object({
  resolution: z.unknown(),
  reason: z.string().max(200).min(2),
});
export type ResolveReconcileDiffDto = z.infer<typeof ResolveReconcileDiffDtoSchema>;

export const RespondShiftDtoSchema = z.object({
  action: z.enum(['ACCEPT', 'DECLINE']),
});
export type RespondShiftDto = z.infer<typeof RespondShiftDtoSchema>;

export const RetryRefundDtoSchema = z.object({
  confirm: z.boolean().optional(),
});
export type RetryRefundDto = z.infer<typeof RetryRefundDtoSchema>;

export const RevealPhoneDtoSchema = z.object({
  /** 查看手机号需填写用途 */
  reason: z.string().max(200),
});
export type RevealPhoneDto = z.infer<typeof RevealPhoneDtoSchema>;

export const ReviewDecisionDtoSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().max(500).optional(),
  rejectReason: z.string().max(200).optional(),
});
export type ReviewDecisionDto = z.infer<typeof ReviewDecisionDtoSchema>;

export const ReviewNoteDtoSchema = z.object({
  note: z.string().max(200).optional(),
});
export type ReviewNoteDto = z.infer<typeof ReviewNoteDtoSchema>;

export const ReviewReasonDtoSchema = z.object({
  reason: z.string().max(200).min(5),
});
export type ReviewReasonDto = z.infer<typeof ReviewReasonDtoSchema>;

export const RoomFormDtoSchema = z.object({
  name: z.string().max(40).min(2),
  capacity: z.int().min(1).max(30),
  bufferMin: z.int().min(0).max(120).optional(),
  themeIds: z.array(z.string()).min(1),
  status: z.enum(['IDLE', 'MAINTENANCE']).optional(),
  checklistTemplateId: z.string().nullable().optional(),
  note: z.string().max(200).nullable().optional(),
});
export type RoomFormDto = z.infer<typeof RoomFormDtoSchema>;

export const SaveAddonConfigDtoSchema = z.object({
  shopId: z.string().regex(/^\d+$/).optional(),
  skus: z.array(AddonSkuConfigDtoSchema).max(40),
  resources: z.array(AddonResourceConfigDtoSchema).max(20).optional(),
  addonOnlineEnabled: z.boolean().optional(),
});
export type SaveAddonConfigDto = z.infer<typeof SaveAddonConfigDtoSchema>;

export const SaveCharactersDtoSchema = z.object({
  characters: z.array(CharacterItemDtoSchema).max(20),
});
export type SaveCharactersDto = z.infer<typeof SaveCharactersDtoSchema>;

export const SaveChecklistDtoSchema = z.object({
  type: z.enum(['OPEN', 'RESET', 'SAFETY']),
  items: z.array(ChecklistItemDtoSchema),
});
export type SaveChecklistDto = z.infer<typeof SaveChecklistDtoSchema>;

export const ShareCardDtoSchema = z.object({
  slotId: z.string().regex(/^\d+$/),
  seatsNeeded: z.int().min(0).max(50).optional(),
  nickname: z.string().optional(),
});
export type ShareCardDto = z.infer<typeof ShareCardDtoSchema>;

export const ShareCopyBodySchema = z.object({
  copy: z.string().max(40),
});
export type ShareCopyBody = z.infer<typeof ShareCopyBodySchema>;

export const ShareVisitBodySchema = z.object({
  shareNo: z.string().regex(/^[A-Za-z0-9_-]{4,24}$/),
  entryScene: z.string().optional(),
  visitorKey: z.string().optional(),
});
export type ShareVisitBody = z.infer<typeof ShareVisitBodySchema>;

export const ShareVisitDtoSchema = z.object({
  shareNo: z.string(),
  entryScene: z.string().optional(),
  visitorKey: z.string().optional(),
});
export type ShareVisitDto = z.infer<typeof ShareVisitDtoSchema>;

export const StaffBindDtoSchema = z.object({
  scene: z.string().max(64).optional(),
  code: z.string().regex(/^\d{6}$/).optional(),
  phone: z.string().regex(/^1[3-9]\d{9}$/),
  smsCode: z.string(),
});
export type StaffBindDto = z.infer<typeof StaffBindDtoSchema>;

export const StaffLeaveControllerSchema = z.object({
});
export type StaffLeaveController = z.infer<typeof StaffLeaveControllerSchema>;

export const StartSlotDtoSchema = z.object({
  reason: z.string().max(200).optional(),
  force: z.boolean().optional(),
});
export type StartSlotDto = z.infer<typeof StartSlotDtoSchema>;

export const SubscribeGrantDtoSchema = z.object({
  templateCode: z.string().max(48),
  sceneCode: z.string().max(16).optional(),
  scope: z.enum(['ONCE', 'LONG']),
  sourcePage: z.string().max(32).optional(),
});
export type SubscribeGrantDto = z.infer<typeof SubscribeGrantDtoSchema>;

export const TakeDownDtoSchema = z.object({
  reason: z.string().max(200).min(5),
});
export type TakeDownDto = z.infer<typeof TakeDownDtoSchema>;

export const TemplateVersionDtoSchema = z.object({
  title: z.string().max(60).min(2),
  content: z.string().max(500).min(2),
  smsContent: z.string().max(140).optional(),
  /** 变量名必须是字符串 */
  variables: z.array(z.string()).max(30).optional(),
});
export type TemplateVersionDto = z.infer<typeof TemplateVersionDtoSchema>;

export const TestSubscriptionDtoSchema = z.object({
  templateCode: z.string(),
  receiverId: z.int().optional(),
});
export type TestSubscriptionDto = z.infer<typeof TestSubscriptionDtoSchema>;

export const ThemeFormDtoSchema = z.object({
  name: z.string().max(40).min(2),
  type: z.enum(['SCRIPT', 'ESCAPE', 'NPC_HALL']),
  durationMin: z.int().min(60).max(480),
  bufferMin: z.int().min(0).max(120).optional(),
  minPlayers: z.int().min(1).max(30),
  maxPlayers: z.int().min(1).max(30),
  ageMin: z.int().min(0).max(18).optional(),
  pricePackage: z.int().min(1),
  priceSeat: z.int().min(1),
  depositType: z.enum(['RATE', 'FIXED']).optional(),
  depositValue: z.number().min(0).optional(),
  description: z.string().max(2000).min(20),
  sellingPoints: z.array(z.string().max(12)).max(3).optional(),
  ageNotice: z.string().max(200).nullable().optional(),
  horrorLevel: z.int().min(1).max(5).optional(),
  difficultyLevel: z.int().min(1).max(5).optional(),
  filingStatus: z.enum(['NOT_FILED', 'FILED', 'PENDING']).optional(),
  filingNo: z.string().max(64).nullable().optional(),
  coverUrl: z.string().max(500).nullable().optional(),
  galleryUrls: z.array(z.string().max(500)).max(8).optional(),
  aiDeclaration: z.boolean(),
});
export type ThemeFormDto = z.infer<typeof ThemeFormDtoSchema>;

export const TrackEventDtoSchema = z.object({
  event: z.string(),
  shopId: z.string().optional(),
  themeId: z.string().optional(),
  slotId: z.string().optional(),
  orderId: z.string().optional(),
  source: z.string().optional(),
  props: z.record(z.string(), z.unknown()).optional(),
});
export type TrackEventDto = z.infer<typeof TrackEventDtoSchema>;

export const TryonDtoSchema = z.object({
  themeId: z.string().regex(/^\d+$/),
  role: z.string().optional(),
  style: z.string().optional(),
});
export type TryonDto = z.infer<typeof TryonDtoSchema>;

export const UndoAutoAssignDtoSchema = z.object({
  autoBatchId: z.string().optional(),
});
export type UndoAutoAssignDto = z.infer<typeof UndoAutoAssignDtoSchema>;

export const UpdateAiSettingsDtoSchema = z.object({
  shopId: z.string().regex(/^\d+$/),
  shopEnabled: z.boolean().optional(),
  themes: z.array(AiThemeSettingDtoSchema).optional(),
});
export type UpdateAiSettingsDto = z.infer<typeof UpdateAiSettingsDtoSchema>;

export const UpdateShopConfigDtoSchema = z.object({
  depositRateBp: z.int().min(0).max(10000).optional(),
  minDepositPerPerson: z.int().min(0).optional(),
  groupDeadlineMinutes: z.int().min(0).max(1440).optional(),
  payTimeoutMinutes: z.int().min(1).max(120).optional(),
  rescheduleLimitMinutes: z.int().min(0).max(1440).optional(),
  checkinEarlyMinutes: z.int().min(0).max(240).optional(),
  checkinLateMinutes: z.int().min(0).max(240).optional(),
  overtimeUnitPrice: z.int().min(0).optional(),
  defaultBufferMin: z.int().min(0).max(120).optional(),
  dailyOfferEnabled: z.boolean().optional(),
  promoMinPriceRatioBp: z.int().min(0).max(10000).optional(),
  notifyMarketingDailyLimit: z.int().min(1).max(10).optional(),
  weeklyReportEnabled: z.boolean().optional(),
  costumeIncluded: z.boolean().optional(),
});
export type UpdateShopConfigDto = z.infer<typeof UpdateShopConfigDtoSchema>;

export const ValidateImportDtoSchema = z.object({
  shopId: z.string().regex(/^\d+$/),
  importType: z.unknown(),
  fileName: z.string().max(200).min(1),
  content: z.string().min(1),
});
export type ValidateImportDto = z.infer<typeof ValidateImportDtoSchema>;

export const WechatLoginDtoSchema = z.object({
  code: z.string().max(64).optional(),
});
export type WechatLoginDto = z.infer<typeof WechatLoginDtoSchema>;

/**
 * 报表周报推送的匿名内联请求体。
 * 来源：apps/api/src/modules/reports/weekly-report.controller.ts#push
 * 控制器写的是 `@Body() body: { shopId?: string; weekStart?: string }`，没有 DTO 类。
 */
export const WeeklyPushBodySchema = z.object({
  shopId: z.string().optional(),
  weekStart: z.string().optional(),
});
export type WeeklyPushBody = z.infer<typeof WeeklyPushBodySchema>;
