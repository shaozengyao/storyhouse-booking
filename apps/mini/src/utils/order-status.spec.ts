import { describe, expect, it } from 'vitest';
import type { Order } from '@storyhouse/types';
import {
  ORDER_TABS,
  matchesTab,
  orderRefundSubStatusText,
  orderStatusText,
  primaryActionOf,
  refundStatusText,
  secondaryActionsOf,
} from './order-status';

function makeOrder(patch: Partial<Order> = {}): Order {
  return {
    id: '1',
    orderNo: 'SO202612160001',
    shopId: '1',
    slotId: '10',
    mode: 'GROUP',
    seats: 2,
    contactName: '测试',
    contactPhone: '13800000000',
    totalAmount: 20000,
    depositAmount: 6000,
    paidAmount: 6000,
    refundedAmount: 0,
    status: 'UPCOMING',
    createdAt: '2026-12-16T10:00:00+08:00',
    ...patch,
  } as Order;
}

describe('C-06 订单 6 个状态筛选 + 全部', () => {
  it('提供全部 + 6 个状态筛选', () => {
    expect(ORDER_TABS).toHaveLength(7);
    expect(ORDER_TABS.filter((tab) => tab.key !== 'ALL')).toHaveLength(6);
  });

  it('每个 tab 只匹配自己的对外状态，已完成含未到场', () => {
    expect(matchesTab(makeOrder({ status: 'TO_PAY' }), 'TO_PAY')).toBe(true);
    expect(matchesTab(makeOrder({ status: 'TO_PAY' }), 'UPCOMING')).toBe(false);
    expect(matchesTab(makeOrder({ status: 'MISSED' }), 'FINISHED')).toBe(true);
    expect(matchesTab(makeOrder({ status: 'CLOSED' }), 'FINISHED')).toBe(false);
    expect(matchesTab(makeOrder({ status: 'CLOSED' }), 'ALL')).toBe(true);
  });
});

describe('C-06 文案不暴露内部枚举', () => {
  it('优先使用服务端 statusText', () => {
    expect(orderStatusText(makeOrder({ status: 'UPCOMING', statusText: '待到场' }))).toBe('待到场');
    expect(orderStatusText(makeOrder({ status: 'GROUPING' }))).toBe('待成局');
  });

  it('退款单状态全部映射为中文', () => {
    expect(refundStatusText('REQUESTED')).toBe('申请已提交，等待门店确认');
    expect(refundStatusText('PENDING')).toBe('退款处理中');
    expect(refundStatusText('PROCESSING')).toBe('退款处理中');
    expect(refundStatusText('SUCCESS')).toBe('已退款');
    expect(refundStatusText('DONE')).toBe('已退款');
    expect(refundStatusText('FAILED')).toBe('退款异常，门店会尽快联系你');
    expect(refundStatusText('REJECTED')).toBe('申请未通过');
    expect(refundStatusText('UNKNOWN_INTERNAL')).toBe('退款处理中');
  });

  it('卡片退款子态优先用服务端文案', () => {
    expect(
      orderRefundSubStatusText(makeOrder({ status: 'CLOSED', refundSubStatus: 'PENDING', refundSubStatusText: '退款中' })),
    ).toBe('退款中');
    expect(orderRefundSubStatusText(makeOrder({ status: 'UPCOMING' }))).toBe('');
    expect(orderRefundSubStatusText(makeOrder({ status: 'UPCOMING', refundSubStatus: 'NONE' }))).toBe('');
  });
});

describe('C-06 7 态主操作', () => {
  it.each([
    ['TO_PAY', '去支付'],
    ['GROUPING', '邀请同场'],
    ['UPCOMING', '到店验券'],
    ['ONGOING', '查看核销码'],
    ['FINISHED', '再约一场'],
    ['MISSED', '再约一场'],
  ])('%s 的主操作是 %s', (status, label) => {
    expect(primaryActionOf(makeOrder({ status: status as Order['status'] })).label).toBe(label);
  });

  it('已取消有退款子态看进度，无退款再约一场', () => {
    expect(primaryActionOf(makeOrder({ status: 'CLOSED', refundSubStatus: 'PENDING' })).label).toBe('查看退款进度');
    expect(primaryActionOf(makeOrder({ status: 'CLOSED', refundSubStatus: 'DONE' })).label).toBe('查看退款进度');
    expect(primaryActionOf(makeOrder({ status: 'CLOSED', refundSubStatus: 'NONE' })).label).toBe('再约一场');
  });
});

describe('C-06 次操作对齐', () => {
  it('待到场给改签 / 申请取消 / 联系门店', () => {
    expect(secondaryActionsOf(makeOrder({ status: 'UPCOMING' })).map((item) => item.label)).toEqual([
      '改签',
      '申请取消',
      '联系门店',
    ]);
  });

  it('待支付与待成局可取消订单', () => {
    expect(secondaryActionsOf(makeOrder({ status: 'TO_PAY' })).map((item) => item.label)).toEqual(['取消订单']);
    expect(secondaryActionsOf(makeOrder({ status: 'GROUPING' })).map((item) => item.label)).toEqual(['取消订单']);
  });

  it('待到场退款申请中只留撤回与联系门店', () => {
    expect(
      secondaryActionsOf(makeOrder({ status: 'UPCOMING', refundSubStatus: 'REQUESTED' })).map((item) => item.label),
    ).toEqual(['撤回申请', '联系门店']);
  });

  it('驳回后恢复改签 / 再次申请', () => {
    expect(
      secondaryActionsOf(makeOrder({ status: 'UPCOMING', refundSubStatus: 'REJECTED' })).map((item) => item.label),
    ).toEqual(['改签', '申请取消', '联系门店']);
  });

  it('撤回后不可再次申请，隐藏「申请取消」', () => {
    expect(
      secondaryActionsOf(makeOrder({ status: 'UPCOMING', canRequestRefund: false })).map((item) => item.label),
    ).toEqual(['改签', '联系门店']);
  });

  it('进行中 / 已完成 / 已取消只留联系门店', () => {
    for (const status of ['ONGOING', 'FINISHED', 'MISSED', 'CLOSED'] as const) {
      expect(secondaryActionsOf(makeOrder({ status })).map((item) => item.label)).toEqual(['联系门店']);
    }
  });
});
