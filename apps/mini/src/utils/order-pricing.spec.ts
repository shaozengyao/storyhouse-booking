import { describe, expect, it } from 'vitest';
import {
  amountSummaryOf,
  balanceOf,
  depositPreview,
  orderModeOf,
  packageDepositPreview,
  packageSeats,
} from './order-pricing';

describe('C-07 售卖模式映射', () => {
  it('只有 PACKAGE 走包场，其余按拼场', () => {
    expect(orderModeOf('PACKAGE')).toBe('PACKAGE');
    expect(orderModeOf('GROUP')).toBe('GROUP');
    expect(orderModeOf('MIXED')).toBe('GROUP');
    expect(orderModeOf(undefined)).toBe('GROUP');
  });

  it('包场人数固定为满员', () => {
    expect(packageSeats({ maxPlayers: 8 })).toBe(8);
    expect(packageSeats({ maxPlayers: 0 })).toBe(0);
  });
});

describe('C-07 包场定金预览', () => {
  it('按比例向上取整到元并封顶总额', () => {
    expect(packageDepositPreview({ packagePrice: 100000, depositType: 'RATE', depositValue: 0.3 })).toBe(30000);
    expect(packageDepositPreview({ packagePrice: 99900, depositType: 'RATE', depositValue: 0.3 })).toBe(30000);
    expect(packageDepositPreview({ packagePrice: 1000, depositType: 'RATE', depositValue: 0.3 })).toBe(300);
  });

  it('固定金额定金不超总额', () => {
    expect(packageDepositPreview({ packagePrice: 100000, depositType: 'FIXED', depositValue: 5000 })).toBe(5000);
    expect(packageDepositPreview({ packagePrice: 3000, depositType: 'FIXED', depositValue: 5000 })).toBe(3000);
  });

  it('缺少比例时按全额展示，金额为 0 不报错', () => {
    expect(packageDepositPreview({ packagePrice: 88000, depositType: 'RATE', depositValue: 0 })).toBe(88000);
    expect(packageDepositPreview({ packagePrice: 0, depositType: 'RATE', depositValue: 0.3 })).toBe(0);
  });
});

describe('拼场定金与尾款口径（1/4/6 人）', () => {
  it('按比例向上取整到元', () => {
    expect(depositPreview(16800, 'RATE', 0.3)).toBe(5100);
    expect(depositPreview(67200, 'RATE', 0.3)).toBe(20200);
    expect(depositPreview(100800, 'RATE', 0.3)).toBe(30300);
  });

  it('固定金额与封顶总额', () => {
    expect(depositPreview(16800, 'FIXED', 5000)).toBe(5000);
    expect(depositPreview(3000, 'FIXED', 5000)).toBe(3000);
    expect(depositPreview(16800, 'RATE', 2)).toBe(16800);
  });

  it('尾款 = 总价 − 定金，不为负（1 人单不再等于总价）', () => {
    expect(balanceOf(16800, 5100)).toBe(11700);
    expect(balanceOf(67200, 20200)).toBe(47000);
    expect(balanceOf(100800, 30300)).toBe(70500);
    expect(balanceOf(5100, 5100)).toBe(0);
    expect(balanceOf(5000, 9000)).toBe(0);
  });

  it('金额四件套统一：1 人待支付时实付为 0、待付为定金', () => {
    const pending = amountSummaryOf({ totalAmount: 16800, depositAmount: 5100, paidAmount: 0 });
    expect(pending).toEqual({ total: 16800, deposit: 5100, balance: 11700, paid: 0, payable: 5100 });
    const paid = amountSummaryOf({ totalAmount: 16800, depositAmount: 5100, paidAmount: 5100 });
    expect(paid.paid).toBe(5100);
    expect(paid.payable).toBe(0);
    expect(paid.balance).toBe(11700);
    expect(amountSummaryOf({ totalAmount: 100800, depositAmount: 30300, paidAmount: 30300 }).balance).toBe(70500);
  });
});
