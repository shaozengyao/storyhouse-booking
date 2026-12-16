import type { Order } from '@storyhouse/types';
import { PLAYER_ORDER_LABELS } from './format';

/** C-06 §4.3 映射表唯一真源：6 个状态筛选 + 全部，页面不再自行拼状态文案 */
export type OrderTabKey =
  | 'ALL'
  | 'TO_PAY'
  | 'GROUPING'
  | 'UPCOMING'
  | 'ONGOING'
  | 'FINISHED'
  | 'CLOSED';

export interface OrderTab {
  key: OrderTabKey;
  label: string;
  empty: string;
  /** 玩家对外 7 态；ALL 为空表示不过滤 */
  statuses: string[];
}

export const ORDER_TABS: OrderTab[] = [
  { key: 'ALL', label: '全部', empty: '还没有订单', statuses: [] },
  { key: 'TO_PAY', label: '待支付', empty: '没有待支付的订单', statuses: ['TO_PAY'] },
  { key: 'GROUPING', label: '待成局', empty: '暂无拼场中的订单，去看看今日可约', statuses: ['GROUPING'] },
  { key: 'UPCOMING', label: '待到场', empty: '还没有待到场的场次', statuses: ['UPCOMING'] },
  { key: 'ONGOING', label: '进行中', empty: '当前没有进行中的场次', statuses: ['ONGOING'] },
  { key: 'FINISHED', label: '已完成', empty: '还没有完成的场次，去开一场吧', statuses: ['FINISHED', 'MISSED'] },
  { key: 'CLOSED', label: '已取消', empty: '没有已取消的订单', statuses: ['CLOSED'] },
];

export function matchesTab(order: Order, tab: OrderTabKey): boolean {
  const target = ORDER_TABS.find((item) => item.key === tab);
  if (!target || !target.statuses.length) return true;
  return target.statuses.includes(String(order.status));
}

/** 退款单内部枚举只做展示映射，玩家侧不出现英文枚举（C-06） */
export const REFUND_STATUS_TEXT: Record<string, string> = {
  REQUESTED: '申请已提交，等待门店确认',
  PENDING: '退款处理中',
  PROCESSING: '退款处理中',
  SUCCESS: '已退款',
  DONE: '已退款',
  FAILED: '退款异常，门店会尽快联系你',
  REJECTED: '申请未通过',
};

export function refundStatusText(status?: string | null): string {
  if (!status) return '—';
  return REFUND_STATUS_TEXT[status] ?? '退款处理中';
}

/** 列表卡片标签：优先用服务端 statusText，缺省回落到对外 7 态文案 */
export function orderStatusText(order: Order): string {
  return order.statusText ?? PLAYER_ORDER_LABELS[String(order.status)] ?? '处理中';
}

export function orderRefundSubStatusText(order: Order): string {
  if (!order.refundSubStatus || order.refundSubStatus === 'NONE') return '';
  return order.refundSubStatusText ?? refundStatusText(order.refundSubStatus);
}

export type OrderActionKey =
  | 'PAY'
  | 'INVITE'
  | 'CHECKIN_ARRIVE'
  | 'CHECKIN_CODE'
  | 'REFUND_PROGRESS'
  | 'REBOOK'
  | 'CANCEL'
  | 'CANCEL_REQUEST'
  | 'WITHDRAW_REQUEST'
  | 'RESCHEDULE'
  | 'CONTACT';

export interface OrderAction {
  key: OrderActionKey;
  label: string;
}

export const ORDER_ACTIONS: Record<OrderActionKey, OrderAction> = {
  PAY: { key: 'PAY', label: '去支付' },
  INVITE: { key: 'INVITE', label: '邀请同场' },
  CHECKIN_ARRIVE: { key: 'CHECKIN_ARRIVE', label: '到店验券' },
  CHECKIN_CODE: { key: 'CHECKIN_CODE', label: '查看核销码' },
  REFUND_PROGRESS: { key: 'REFUND_PROGRESS', label: '查看退款进度' },
  REBOOK: { key: 'REBOOK', label: '再约一场' },
  CANCEL: { key: 'CANCEL', label: '取消订单' },
  CANCEL_REQUEST: { key: 'CANCEL_REQUEST', label: '申请取消' },
  WITHDRAW_REQUEST: { key: 'WITHDRAW_REQUEST', label: '撤回申请' },
  RESCHEDULE: { key: 'RESCHEDULE', label: '改签' },
  CONTACT: { key: 'CONTACT', label: '联系门店' },
};

export function primaryActionOf(order: Order): OrderAction {
  switch (String(order.status)) {
    case 'TO_PAY':
      return ORDER_ACTIONS.PAY;
    case 'GROUPING':
      return ORDER_ACTIONS.INVITE;
    case 'UPCOMING':
      return ORDER_ACTIONS.CHECKIN_ARRIVE;
    case 'ONGOING':
      return ORDER_ACTIONS.CHECKIN_CODE;
    case 'CLOSED':
      return order.refundSubStatus && order.refundSubStatus !== 'NONE'
        ? ORDER_ACTIONS.REFUND_PROGRESS
        : ORDER_ACTIONS.REBOOK;
    case 'FINISHED':
    case 'MISSED':
      return ORDER_ACTIONS.REBOOK;
    default:
      return ORDER_ACTIONS.REBOOK;
  }
}

export function secondaryActionsOf(order: Order): OrderAction[] {
  switch (String(order.status)) {
    case 'TO_PAY':
    case 'GROUPING':
      return [ORDER_ACTIONS.CANCEL];
    case 'UPCOMING':
      // C-04：已提交退款申请时只保留撤回与联系；驳回后恢复改签/再次申请
      if (order.refundSubStatus === 'REQUESTED') {
        return [ORDER_ACTIONS.WITHDRAW_REQUEST, ORDER_ACTIONS.CONTACT];
      }
      // 规格 C-04：撤回后不可再次申请，隐藏「申请取消」
      if (order.canRequestRefund === false) {
        return [ORDER_ACTIONS.RESCHEDULE, ORDER_ACTIONS.CONTACT];
      }
      return [ORDER_ACTIONS.RESCHEDULE, ORDER_ACTIONS.CANCEL_REQUEST, ORDER_ACTIONS.CONTACT];
    case 'ONGOING':
    case 'FINISHED':
    case 'MISSED':
    case 'CLOSED':
      return [ORDER_ACTIONS.CONTACT];
    default:
      return [ORDER_ACTIONS.CONTACT];
  }
}
