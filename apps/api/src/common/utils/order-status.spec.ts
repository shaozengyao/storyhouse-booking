import { toPlayerOrderStatus, toPlayerRefundStatus } from './order-status';

describe('B2.5 C-04 玩家退款子态（6 值）', () => {
  it('待到场 + REQUESTED → 申请已提交，主状态仍为待到场', () => {
    const view = toPlayerOrderStatus('CONFIRMED', 'PENDING', 'REQUESTED');
    expect(view.status).toBe('UPCOMING');
    expect(view.refundSubStatus).toBe('REQUESTED');
    expect(view.refundSubStatusText).toBe('申请已提交，等待门店确认');
  });

  it('待到场 + REJECTED → 申请未通过', () => {
    const view = toPlayerOrderStatus('CONFIRMED', 'NONE', 'REJECTED');
    expect(view.refundSubStatus).toBe('REJECTED');
    expect(view.refundSubStatusText).toBe('申请未通过');
  });

  it('已取消 + REFUNDING 汇总 → 退款中', () => {
    const view = toPlayerOrderStatus('REFUNDING', 'PENDING', 'PENDING');
    expect(view.status).toBe('CLOSED');
    expect(view.refundSubStatus).toBe('PENDING');
  });

  it('已取消 + REFUNDED → 已退款', () => {
    const view = toPlayerOrderStatus('REFUNDED', 'SUCCESS', 'SUCCESS');
    expect(view.status).toBe('CLOSED');
    expect(view.refundSubStatus).toBe('DONE');
    expect(view.refundSubStatusText).toBe('已退款');
  });

  it('改签降差已退但订单仍有效时不显示已退款', () => {
    const view = toPlayerOrderStatus('CONFIRMED', 'SUCCESS', 'SUCCESS');
    expect(view.status).toBe('UPCOMING');
    expect(view.refundSubStatus).toBe('NONE');
  });

  it('退款明细内部枚举转玩家文案', () => {
    expect(toPlayerRefundStatus('REQUESTED')).toEqual({
      status: 'REQUESTED',
      statusText: '申请已提交，等待门店确认',
    });
    expect(toPlayerRefundStatus('REJECTED')).toEqual({ status: 'REJECTED', statusText: '申请未通过' });
    expect(toPlayerRefundStatus('SUCCESS')).toEqual({ status: 'DONE', statusText: '已退款' });
    expect(toPlayerRefundStatus('PENDING').status).toBe('PENDING');
    expect(toPlayerRefundStatus('FAILED').status).toBe('FAILED');
  });
});
