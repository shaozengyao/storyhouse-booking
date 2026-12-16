import { addMinutes } from './datetime';
import {
  computeAddonRefund,
  REFUND_ITEM_RULE_LABELS,
  REFUND_ITEM_STATUS_TEXT,
} from './refund-item';

const SLOT_START = '2026-12-20 19:00:00';

function base(overrides: Partial<Parameters<typeof computeAddonRefund>[0]> = {}) {
  return {
    skuType: 'MAKEUP_FULL',
    ruleCode: 'R_24H',
    status: 'PAID',
    paidAmount: 9900,
    refundedAmount: 0,
    slotStartAt: SLOT_START,
    now: addMinutes(SLOT_START, -25 * 60),
    ...overrides,
  };
}

describe('B2.7-2 分项退款规则', () => {
  it('开场前 24 小时外全额退，24 小时内为 0 并给中文原因（AC-CP-10）', () => {
    const outside = computeAddonRefund(base());
    expect(outside.amount).toBe(9900);
    expect(outside.reason).toBe('');

    const inside = computeAddonRefund(base({ now: addMinutes(SLOT_START, -23 * 60) }));
    expect(inside.amount).toBe(0);
    expect(inside.reason).toContain('24 小时');
  });

  it('R_48H 按 48 小时窗口计算', () => {
    const outside = computeAddonRefund(base({ ruleCode: 'R_48H', now: addMinutes(SLOT_START, -49 * 60) }));
    expect(outside.amount).toBe(9900);
    const inside = computeAddonRefund(base({ ruleCode: 'R_48H', now: addMinutes(SLOT_START, -47 * 60) }));
    expect(inside.amount).toBe(0);
    expect(inside.reason).toContain('48 小时');
  });

  it('租赁：取件后或 24 小时内为 0，押金另计', () => {
    const fulfilled = computeAddonRefund(
      base({ ruleCode: 'R_RENTAL', fulfilledAt: '2026-12-19 10:00:00' }),
    );
    expect(fulfilled.amount).toBe(0);
    expect(fulfilled.reason).toContain('取件');

    const inside = computeAddonRefund(
      base({ ruleCode: 'R_RENTAL', now: addMinutes(SLOT_START, -12 * 60) }),
    );
    expect(inside.amount).toBe(0);

    const outside = computeAddonRefund(
      base({ ruleCode: 'R_RENTAL', now: addMinutes(SLOT_START, -30 * 60) }),
    );
    expect(outside.amount).toBe(9900);
  });

  it('已开始服务 / 已完成 / 不退规则一律为 0', () => {
    expect(computeAddonRefund(base({ status: 'IN_SERVICE' })).amount).toBe(0);
    expect(computeAddonRefund(base({ status: 'DONE' })).amount).toBe(0);
    expect(computeAddonRefund(base({ ruleCode: 'R_NO_REFUND' })).amount).toBe(0);
    expect(computeAddonRefund(base({ ruleCode: 'R_AFTER_DELIVERY', fulfilledAt: '2026-12-19 10:00:00' })).amount).toBe(0);
  });

  it('门店已取消但已收款的项按已收金额全额退，不静默吞钱', () => {
    const result = computeAddonRefund(
      base({ status: 'CANCELLED', now: addMinutes(SLOT_START, -1 * 60) }),
    );
    expect(result.amount).toBe(9900);
    expect(result.reason).toBe('');
  });

  it('可退基数 = 已收 − 已退，已退完为 0', () => {
    expect(computeAddonRefund(base({ paidAmount: 9900, refundedAmount: 3000 })).amount).toBe(6900);
    const done = computeAddonRefund(base({ paidAmount: 9900, refundedAmount: 9900 }));
    expect(done.amount).toBe(0);
    expect(done.reason).toContain('无可退金额');
  });

  it('票款规则随单全退', () => {
    const result = computeAddonRefund(base({ ruleCode: 'R_TICKET' }));
    expect(result.amount).toBe(9900);
    expect(result.ruleCode).toBe('R_TICKET');
  });

  it('规则码与状态都有中文说明，玩家侧不暴露内部枚举', () => {
    expect(REFUND_ITEM_RULE_LABELS.R_24H).toContain('24 小时');
    expect(REFUND_ITEM_RULE_LABELS.R_DEPOSIT).toContain('押金');
    expect(REFUND_ITEM_STATUS_TEXT.REQUESTED).toBe('待门店确认');
    expect(REFUND_ITEM_STATUS_TEXT.SUCCESS).toBe('已退款');
    expect(REFUND_ITEM_STATUS_TEXT.EXCLUDED).toBe('不可退');
  });
});
