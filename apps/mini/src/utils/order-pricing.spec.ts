import { describe, expect, it } from 'vitest';
import { orderModeOf, packageDepositPreview, packageSeats } from './order-pricing';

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
