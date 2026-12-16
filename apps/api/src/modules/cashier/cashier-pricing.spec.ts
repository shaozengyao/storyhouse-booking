import { providerOf, validateCollectedAmount, validatePriceOverride } from './cashier-pricing';

describe('C-01 收银台金额口径', () => {
  it('未改价时应收等于定价', () => {
    const result = validatePriceOverride({ pricingAmount: 12000, canOverride: true });
    expect(result.ok).toBe(true);
    expect(result.expectedAmount).toBe(12000);
  });

  it('店长改价在 50%–120% 内成功，并按改价后金额结算', () => {
    const result = validatePriceOverride({
      pricingAmount: 10000,
      overrideAmount: 8000,
      overrideReason: '老客回访优惠',
      canOverride: true,
    });
    expect(result.ok).toBe(true);
    expect(result.expectedAmount).toBe(8000);
  });

  it('前台改价被拒绝', () => {
    const result = validatePriceOverride({
      pricingAmount: 10000,
      overrideAmount: 8000,
      overrideReason: '老客回访优惠',
      canOverride: false,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('无权改价');
  });

  it('改价原因不足 5 字被拒绝', () => {
    const result = validatePriceOverride({
      pricingAmount: 10000,
      overrideAmount: 8000,
      overrideReason: '优惠',
      canOverride: true,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('至少 5 个字');
  });

  it('改价超出 50%–120% 被拒绝', () => {
    const low = validatePriceOverride({
      pricingAmount: 10000,
      overrideAmount: 4000,
      overrideReason: '老客回访优惠',
      canOverride: true,
    });
    const high = validatePriceOverride({
      pricingAmount: 10000,
      overrideAmount: 13000,
      overrideReason: '老客回访优惠',
      canOverride: true,
    });
    expect(low.ok).toBe(false);
    expect(high.ok).toBe(false);
  });

  it('实收不得超过应收，且不可为负', () => {
    expect(validateCollectedAmount(10000, 10001).ok).toBe(false);
    expect(validateCollectedAmount(10000, -1).ok).toBe(false);
    expect(validateCollectedAmount(10000, 0).ok).toBe(true);
    expect(validateCollectedAmount(10000, 10000).ok).toBe(true);
  });

  it('收款方式映射到 payment_record.provider，线下单独立记账', () => {
    expect(providerOf('CASH')).toBe('CASH');
    expect(providerOf('TRANSFER')).toBe('OFFLINE_TRANSFER');
    expect(providerOf('GROUPON')).toBe('GROUPON');
    expect(providerOf('OTHER')).toBe('OTHER');
    expect(providerOf('WECHAT')).toBe('WECHAT');
  });
});
