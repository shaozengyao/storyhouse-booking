import {
  DEFAULT_PREP_MIN,
  resolveCallTime,
  settlementOf,
  standbyMinutes,
  swapCutoffAt,
  validateEvent,
  waitReferenceFee,
  type TaskTimeEvent,
} from './staff-p0.util';

describe('NPC 场次时间口径', () => {
  it('未配置 call time 时按开场前 30 分钟推导并标记 defaulted', () => {
    const view = resolveCallTime({ startAt: '2026-12-20 19:30:00', endAt: '2026-12-20 21:30:00' });
    expect(DEFAULT_PREP_MIN).toBe(30);
    expect(view.callTime).toBe('2026-12-20 19:00:00');
    expect(view.makeupMin).toBe(30);
    expect(view.makeupEndAt).toBe('2026-12-20 19:30:00');
    expect(view.defaulted).toBe(true);
  });

  it('门店配置优先：妆造分钟与收工时间都被采纳', () => {
    const view = resolveCallTime({
      startAt: '2026-12-20 19:30:00',
      endAt: '2026-12-20 21:30:00',
      callTime: '2026-12-20 18:40:00',
      makeupMin: 50,
      releaseAt: '2026-12-20 22:00:00',
    });
    expect(view.callTime).toBe('2026-12-20 18:40:00');
    expect(view.makeupMin).toBe(50);
    expect(view.makeupEndAt).toBe('2026-12-20 19:30:00');
    expect(view.releaseAt).toBe('2026-12-20 22:00:00');
    expect(view.defaulted).toBe(false);
  });

  it('妆造分钟为 0 时按默认 30 分钟展示，不出现 0 分钟妆造', () => {
    const view = resolveCallTime({
      startAt: '2026-12-20 14:00:00',
      endAt: '2026-12-20 16:00:00',
      makeupMin: 0,
    });
    expect(view.makeupMin).toBe(30);
  });

  it('换班截止 = call time 前 2 小时', () => {
    expect(swapCutoffAt('2026-12-20 19:00:00')).toBe('2026-12-20 17:00:00');
  });
});

describe('时间轴事件顺序', () => {
  it('未到场不能记录妆造/开演/收工', () => {
    expect(validateEvent([], 'MAKEUP_START')).toContain('先记录到场');
    expect(validateEvent([], 'SHOW_START')).toContain('先记录到场');
    expect(validateEvent([], 'RELEASED')).toContain('先记录到场');
  });

  it('到场后允许妆造/等戏，重复到场与收工被拦', () => {
    const events: TaskTimeEvent[] = ['ARRIVED'];
    expect(validateEvent(events, 'MAKEUP_START')).toBeNull();
    expect(validateEvent(events, 'STANDBY_START')).toBeNull();
    expect(validateEvent(events, 'ARRIVED')).toBe('本场已记录到场');
    expect(validateEvent(['ARRIVED', 'RELEASED'], 'RELEASED')).toBe('本场已记录收工');
  });

  it('等戏必须先开后关，开演才能下场', () => {
    expect(validateEvent(['ARRIVED'], 'STANDBY_END')).toBe('当前没有进行中的等戏');
    expect(validateEvent(['ARRIVED', 'STANDBY_START'], 'STANDBY_START')).toContain('已有进行中的等戏');
    expect(validateEvent(['ARRIVED'], 'SHOW_END')).toBe('请先记录开演');
    expect(validateEvent(['ARRIVED', 'SHOW_START'], 'SHOW_END')).toBeNull();
  });
});

describe('等戏时长', () => {
  it('累加多段等戏，并按 now 截断未结束的一段', () => {
    const logs = [
      { event: 'STANDBY_START', occurredAt: '2026-12-20 18:00:00' },
      { event: 'STANDBY_END', occurredAt: '2026-12-20 18:25:00' },
      { event: 'STANDBY_START', occurredAt: '2026-12-20 19:40:00' },
      { event: 'STANDBY_END', occurredAt: '2026-12-20 19:55:00' },
    ];
    expect(standbyMinutes(logs)).toBe(40);
    expect(standbyMinutes(logs, '2026-12-20 20:10:00')).toBe(40);
  });

  it('未结束的等戏按 until 截断，无 until 时不计入', () => {
    const logs = [{ event: 'STANDBY_START', occurredAt: '2026-12-20 18:00:00' }];
    expect(standbyMinutes(logs)).toBe(0);
    expect(standbyMinutes(logs, '2026-12-20 18:30:00')).toBe(30);
  });

  it('ISO 事件与本地 until 混用时仍能截断（接口口径混合）', () => {
    const logs = [{ event: 'STANDBY_START', occurredAt: '2026-12-20T18:00:00+08:00' }];
    expect(standbyMinutes(logs, '2026-12-20 18:40:00')).toBe(40);
  });

  it('等戏参考金额按门店费率折算，未配置时为 0（默认不计费）', () => {
    expect(waitReferenceFee(6000, 45)).toBe(4500);
    expect(waitReferenceFee(0, 45)).toBe(0);
    expect(waitReferenceFee(6000, 0)).toBe(0);
  });
});

describe('按场结算单口径', () => {
  it('场费/妆造/交通计入合计，等戏只展示不计费', () => {
    const view = settlementOf({
      feeBase: 30000,
      feeMakeup: 5000,
      feeTransport: 2000,
      feeWait: 1500,
    });
    expect(view.lines.map((line) => line.key)).toEqual(['BASE', 'MAKEUP', 'WAIT', 'TRANSPORT']);
    expect(view.lines.find((line) => line.key === 'WAIT')?.counted).toBe(false);
    expect(view.detailSum).toBe(37000);
    expect(view.total).toBe(37000);
    expect(view.waitReference).toBe(1500);
    expect(view.consistent).toBe(true);
  });

  it('合计与明细不一致时 consistent=false，前端不渲染金额', () => {
    const view = settlementOf({
      feeBase: 30000,
      feeMakeup: 0,
      feeTransport: 0,
      declaredTotal: 31000,
    });
    expect(view.consistent).toBe(false);
  });

  it('负数/非法金额按 0 处理，避免出现负数账单', () => {
    const view = settlementOf({
      feeBase: -100,
      feeMakeup: Number.NaN,
      feeTransport: 2000,
    });
    expect(view.detailSum).toBe(2000);
    expect(view.lines.find((line) => line.key === 'BASE')?.amount).toBe(0);
  });
});
