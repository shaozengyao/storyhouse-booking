export type PlatformRole =
  | 'PLATFORM_ADMIN'
  | 'PLATFORM_OPS'
  | 'CONTENT_REVIEWER'
  | 'PLATFORM_CS'
  | 'PLATFORM_FINANCE';

export const PLATFORM_ROLE_LABELS: Record<PlatformRole, string> = {
  PLATFORM_ADMIN: '平台超管',
  PLATFORM_OPS: '平台运营',
  CONTENT_REVIEWER: '内容审核',
  PLATFORM_CS: '平台客服',
  PLATFORM_FINANCE: '平台财务',
};

/** 与后端 GET /api/ops/auth/me 返回一致 */
export interface PlatformUser {
  opsUserId: string;
  name: string;
  phone: string;
  platformRole: PlatformRole;
  permissions: string[];
  lastLoginAt: string | null;
  passwordExpired: boolean;
}

export interface PlatformLoginPayload {
  phone: string;
  password: string;
}

export interface PlatformLoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: PlatformUser;
}

export interface PlatformTenant {
  id: string;
  tenantNo: string;
  code: string;
  name: string;
  status: string;
  shopCount: number;
  createdAt?: string | null;
}

/** GET /api/ops/reports/summary：平台经营数据（按店汇总，口径与门店端看板一致） */
export interface PlatformOpsShopStat {
  shopId: string;
  shopName: string;
  orders: number;
  checkedInOrders: number;
  checkedInSeats: number;
  completedOrders: number;
  paidAmount: number;
  refundOrders: number;
  refundAmount: number;
  netRevenue: number;
}

export interface PlatformOpsStatTotals {
  orders: number;
  checkedInOrders: number;
  checkedInSeats: number;
  completedOrders: number;
  paidAmount: number;
  refundOrders: number;
  refundAmount: number;
  netRevenue: number;
}

export interface PlatformOpsSummary {
  date: string;
  shopCount: number;
  summary: PlatformOpsStatTotals;
  shops: PlatformOpsShopStat[];
  updatedAt: string;
}

export interface Paginated<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** GET /api/ops/shops：平台门店目录（含开户状态与等待时长） */
export interface PlatformShop {
  shopId: string;
  tenantId: string;
  tenantName: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  status: string;
  opsStatus: 'PENDING' | 'ONBOARDING' | 'READY' | 'SUSPENDED' | string;
  onboardedAt: string | null;
  suspendedReason: string | null;
  createdAt: string;
  waitingHours: number;
  themeCount: number;
  pendingReviewCount: number;
  managerName: string | null;
  managerPhoneMasked: string;
}

export interface PlatformShopDetail extends Omit<PlatformShop, 'waitingHours' | 'themeCount' | 'pendingReviewCount'> {
  submitterName: string | null;
  submittedAt: string | null;
  reviewerName: string | null;
  reviewedAt: string | null;
}

export interface CreateShopPayload {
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

export interface InspectionTemplateItem {
  itemCode: string;
  itemLabel: string;
  sortNo: number;
}

export interface InspectionListItem {
  inspectionId: string;
  inspectionNo: string;
  shopId: string;
  shopName: string;
  inspectorName: string | null;
  inspectedAt: string;
  totalItems: number;
  passedItems: number;
  failedItems: number;
  result: 'PASS' | 'FAIL' | string;
  readyMarked: boolean;
  note: string | null;
}

export interface InspectionDetail extends InspectionListItem {
  items: Array<{ itemCode: string; itemLabel: string; passed: boolean; note: string | null }>;
}

export interface TicketListItem {
  ticketId: string;
  ticketNo: string;
  type: string;
  shopId: string | null;
  shopName: string | null;
  subject: string;
  priority: 'P0' | 'P1' | 'P2' | string;
  status: string;
  assigneeOpsUserId: string | null;
  assigneeName: string | null;
  slaDueAt: string | null;
  slaBreached: boolean;
  waitingHours: number;
  createdAt: string;
  closedAt: string | null;
}

export interface TicketDetail extends TicketListItem {
  description: string | null;
  amountFen: number | null;
  playerPhoneMasked: string | null;
  orderId: string | null;
  refundId: string | null;
  firstResponseAt: string | null;
  closeNote: string | null;
  source: string;
  canOperate: boolean;
  actions: Array<{
    id: string;
    action: string;
    operatorType: string;
    operatorName: string | null;
    content: string | null;
    beforeStatus: string | null;
    afterStatus: string | null;
    createdAt: string;
  }>;
}

export interface BannerItem {
  id: string;
  scopeType: 'PLATFORM' | 'TENANT' | 'SHOP' | string;
  tenantId: string | null;
  tenantName: string | null;
  shopId: string | null;
  shopName: string | null;
  position: string;
  title: string;
  imageUrl: string;
  linkType: string;
  linkValue: string | null;
  startAt: string;
  endAt: string;
  sortNo: number;
  status: string;
  expired: boolean;
  createdAt: string;
}

export interface CreateBannerPayload {
  scopeType: 'PLATFORM' | 'TENANT' | 'SHOP';
  tenantId?: string;
  shopId?: string;
  position: 'MINI_HOME' | 'MINI_SHOP' | 'MINI_ACTIVITY';
  title: string;
  imageUrl: string;
  linkType: 'NONE' | 'THEME' | 'SLOT' | 'ACTIVITY' | 'PAGE';
  linkValue?: string;
  startAt: string;
  endAt: string;
  sortNo?: number;
}

export interface TemplateItem {
  code: string;
  sceneCode: string;
  sceneName: string | null;
  audience: string;
  channel: string;
  title: string;
  content: string;
  smsContent: string | null;
  variables: string[];
  status: string;
  version: number;
  reviewedAt: string | null;
  updatedAt: string;
}

export interface PlatformAccountItem {
  opsUserId: string;
  name: string;
  phoneMasked: string;
  roleCode: string;
  roleName: string | null;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}
