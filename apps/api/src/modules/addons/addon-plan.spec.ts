import { addMinutes, parseLocal } from '../../common/utils/datetime';
import {
  defaultRefundRule,
  defaultResourceType,
  planServiceWindow,
  referenceResourceCapacity,
  reservationExpireAt,
  resourceCapacityFor,
  roundDownToFive,
} from './addon-plan';

const SLOT_START = '2026-12-18 19:00:00';
const SLOT_END = '2026-12-18 21:00:00';

describe('B2.7-1 加购口径（纯函数）', () => {
  it('建议到场时间 = 开场 −（时长 + 20 分钟），向下取整到 5 分钟', () => {
    const plan = planServiceWindow({
      skuType: 'MAKEUP_FULL',
      durationMin: 45,
      slotStartAt: SLOT_START,
      slotEndAt: SLOT_END,
    });
    expect(plan.ok).toBe(true);
    // 19:00 − 65min = 17:55
    expect(plan.suggestArriveAt).toBe('2026-12-18 17:55:00');
    expect(plan.serviceStartAt).toBe('2026-12-18 18:15:00');
    expect(plan.serviceEndAt).toBe(SLOT_START);
  });

  it('妆造时长超过 90 分钟时间窗时明确拒绝，不静默接受', () => {
    const plan = planServiceWindow({
      skuType: 'MAKEUP_PRO',
      durationMin: 120,
      slotStartAt: SLOT_START,
      slotEndAt: SLOT_END,
    });
    expect(plan.ok).toBe(false);
    expect(plan.message).toContain('妆造时间不足');
  });

  it('跟拍时间窗 = [开场, 场次结束 + 30 分钟]', () => {
    const ok = planServiceWindow({
      skuType: 'PHOTO_SHOOT',
      durationMin: 30,
      slotStartAt: SLOT_START,
      slotEndAt: SLOT_END,
    });
    expect(ok.ok).toBe(true);
    expect(ok.serviceStartAt).toBe(SLOT_START);
    expect(ok.serviceEndAt).toBe('2026-12-18 19:30:00');

    const tooLong = planServiceWindow({
      skuType: 'PHOTO_SHOOT',
      durationMin: 200,
      slotStartAt: SLOT_START,
      slotEndAt: SLOT_END,
    });
    expect(tooLong.ok).toBe(false);
    expect(tooLong.message).toContain('跟拍时间不足');
  });

  it('服装租赁次日 12:00 归还、精修无服务时间窗', () => {
    const rental = planServiceWindow({
      skuType: 'COSTUME_RENTAL',
      durationMin: 60,
      slotStartAt: SLOT_START,
      slotEndAt: SLOT_END,
    });
    expect(rental.serviceEndAt).toBe('2026-12-19 12:00:00');

    const retouch = planServiceWindow({
      skuType: 'PHOTO_RETOUCH',
      durationMin: 0,
      slotStartAt: SLOT_START,
      slotEndAt: SLOT_END,
    });
    expect(retouch.ok).toBe(true);
    expect(retouch.serviceStartAt).toBeNull();
    expect(retouch.serviceEndAt).toBeNull();
  });

  it('资源位兜底容量：化妆位每工位 2 人次、摄影位按场次时长折算', () => {
    expect(
      resourceCapacityFor({ resourceType: 'MAKEUP_CHAIR', totalCapacity: 2, slotDurationMin: 90 }),
    ).toBe(4);
    // 90 分钟场次：(90+30)/30 = 4 单/机位
    expect(
      resourceCapacityFor({ resourceType: 'PHOTOGRAPHER', totalCapacity: 1, slotDurationMin: 90 }),
    ).toBe(4);
    expect(referenceResourceCapacity('PHOTOGRAPHER', 1)).toBe(5);
  });

  it('退款规则码按 SKU 类型给默认值，资源类型默认值符合规格', () => {
    expect(defaultRefundRule('MAKEUP_LIGHT')).toBe('R_24H');
    expect(defaultRefundRule('MAKEUP_PRO')).toBe('R_48H');
    expect(defaultRefundRule('PHOTO_SHOOT')).toBe('R_48H');
    expect(defaultRefundRule('PHOTO_RETOUCH')).toBe('R_AFTER_DELIVERY');
    expect(defaultRefundRule('COSTUME_RENTAL')).toBe('R_RENTAL');
    expect(defaultRefundRule('COSTUME_BASIC')).toBe('R_TICKET');
    expect(defaultResourceType('COSTUME_RENTAL')).toBeNull();
    expect(defaultResourceType('MAKEUP_FULL')).toBe('MAKEUP_CHAIR');
  });

  it('时间工具口径：取整与加分钟保持本地时区', () => {
    expect(roundDownToFive('2026-12-18 17:58:31')).toBe('2026-12-18 17:55:00');
    expect(addMinutes(SLOT_START, -65)).toBe('2026-12-18 17:55:00');
    expect(parseLocal('2026-12-18 19:00')).toBe(SLOT_START);
  });

  it('B2.7-3 预订保留截止 = 开场 + 30 分钟宽限（未到店释放口径）', () => {
    expect(reservationExpireAt(SLOT_START)).toBe('2026-12-18 19:30:00');
    // 带毫秒/时区的入参按本地时间截断到秒，避免直接拼字符串出错
    expect(reservationExpireAt('2026-12-18 19:00:00.000')).toBe('2026-12-18 19:30:00');
    // 跨天仍按分钟累加，不做「当天封顶」
    expect(reservationExpireAt('2026-12-18 23:45:00')).toBe('2026-12-19 00:15:00');
  });
});
