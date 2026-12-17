/** B3-2 PS-21：四类导出类型、字段清单与枚举中文映射（字段清单与导出中心页面逐列一致） */

export type ExportType = 'ORDER' | 'REFUND' | 'ADDON' | 'STAFF_TASK';

export const EXPORT_TYPES: ExportType[] = ['ORDER', 'REFUND', 'ADDON', 'STAFF_TASK'];

export const EXPORT_TYPE_LABELS: Record<ExportType, string> = {
  ORDER: '订单',
  REFUND: '退款（含分项）',
  ADDON: '加购',
  STAFF_TASK: '员工任务',
};

/**
 * 四类 CSV 的列定义（顺序即文件列顺序）。
 * 手机号列默认脱敏（中间 4 位）；全部类型均不包含 openid 与地址。
 */
export const EXPORT_COLUMNS: Record<ExportType, string[]> = {
  ORDER: [
    '订单号',
    '门店',
    '主题',
    '场地',
    '开场时间',
    '场次状态',
    '订单状态',
    '人数',
    '渠道',
    '联系人',
    '手机号码',
    '订单总额(元)',
    '定金(元)',
    '已付(元)',
    '已退(元)',
    '加时费(元)',
    '支付时间',
    '下单时间',
  ],
  REFUND: [
    '退款单号',
    '订单号',
    '门店',
    '退款状态',
    '退款单金额(元)',
    '申请时间',
    '完成时间',
    '分项类型',
    '分项名称',
    '分项状态',
    '分项金额(元)',
    '退款规则码',
    '规则说明',
    '驳回/失败原因',
    '押金标记',
    '联系人',
    '手机号码',
  ],
  ADDON: [
    '加购单号',
    '订单号',
    '门店',
    '主题',
    '开场时间',
    'SKU类型',
    'SKU名称',
    '数量',
    '单价(元)',
    '应收(元)',
    '已收(元)',
    '已退(元)',
    '押金(元·仅展示)',
    '状态',
    '服务开始',
    '服务结束',
    '创建时间',
  ],
  STAFF_TASK: [
    '任务号',
    '门店',
    '主题',
    '场地',
    '开场时间',
    '人员姓名',
    '手机号码',
    '角色类型',
    '饰演角色',
    '难度',
    '计费方式',
    '费用(元)',
    '任务状态',
    '派单时间',
    '接单时间',
    '到场时间',
    '离场时间',
    '替补原任务',
  ],
};

export const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING_PAY: '待支付',
  PENDING_GROUP: '待成局',
  CONFIRMED: '已成局',
  CHECKED_IN: '已核销',
  IN_PROGRESS: '进行中',
  COMPLETED: '已完成',
  NO_SHOW: '未到店',
  CANCELLED: '已取消',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
};

export const SLOT_STATUS_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  PUBLISHED: '可约',
  LOCKED: '待成局',
  CONFIRMED: '已成局',
  IN_PROGRESS: '进行中',
  RESETTING: '待复位',
  DONE: '已完成',
  CANCELLED: '已取消',
  CONFLICT: '冲突',
};

export const CHANNEL_LABELS: Record<string, string> = {
  SELF: '自营线上',
  MEITUAN: '美团',
  DOUYIN: '抖音',
  OFFLINE: '线下',
};

export const REFUND_STATUS_LABELS: Record<string, string> = {
  PENDING: '待审批',
  PROCESSING: '退款中',
  SUCCESS: '退款成功',
  FAILED: '退款失败',
};

export const REFUND_ITEM_TYPE_LABELS: Record<string, string> = {
  TICKET: '票款',
  ADDON: '加购项',
  DEPOSIT: '押金',
};

export const REFUND_ITEM_STATUS_LABELS: Record<string, string> = {
  REQUESTED: '待审批',
  APPROVED: '已批准',
  REJECTED: '已驳回',
  SUCCESS: '已退成功',
  FAILED: '退款失败',
  EXCLUDED: '不可退（仅展示）',
};

export const ADDON_STATUS_LABELS: Record<string, string> = {
  PENDING: '待收款',
  PAID: '已收款',
  IN_SERVICE: '服务中',
  DONE: '已完成',
  CANCELLED: '已取消',
  REFUNDED: '已退款',
};

export const ADDON_SKU_TYPE_LABELS: Record<string, string> = {
  COSTUME_BASIC: '基础服装',
  MAKEUP_LIGHT: '轻妆',
  MAKEUP_FULL: '全妆',
  MAKEUP_PRO: '专业妆造',
  PHOTO_SHOOT: '跟拍',
  PHOTO_RETOUCH: '照片精修',
  COSTUME_RENTAL: '服装租赁',
};

export const TASK_STATUS_LABELS: Record<string, string> = {
  OPEN: '待派单',
  PENDING: '待确认',
  CONFIRMED: '已确认',
  DECLINED: '已拒单',
  CHECKED_IN: '已到场',
  DONE: '已完成',
  ABSENT: '缺席',
  REPLACED: '已换人',
  SETTLING: '结算中',
  SETTLED: '已结算',
};

export const ROLE_TYPE_LABELS: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

export const FEE_TYPE_LABELS: Record<string, string> = {
  PER_SHOW: '按场',
  HOURLY: '按小时',
};

export function labelOf(map: Record<string, string>, value: unknown): string {
  const key = value === null || value === undefined ? '' : String(value);
  return map[key] ?? key;
}
