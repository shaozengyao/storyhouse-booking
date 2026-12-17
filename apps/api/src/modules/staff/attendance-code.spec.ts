import { dailyAttendanceCode, distanceMeters, parseAttendanceScene } from './attendance-code';

describe('员工打卡码与距离（B2-1）', () => {
  const secret = 'test-secret';

  it('门店码按门店+日期派生，8 位且当日稳定', () => {
    const first = dailyAttendanceCode(1, '2026-12-16', secret);
    const second = dailyAttendanceCode(1, '2026-12-16', secret);
    expect(first).toMatch(/^\d{8}$/);
    expect(second).toBe(first);
  });

  it('不同门店/不同日期派生不同门店码', () => {
    const shop1 = dailyAttendanceCode(1, '2026-12-16', secret);
    const shop2 = dailyAttendanceCode(2, '2026-12-16', secret);
    const nextDay = dailyAttendanceCode(1, '2026-12-17', secret);
    expect(shop2).not.toBe(shop1);
    expect(nextDay).not.toBe(shop1);
  });

  it('解析扫码 scene，非法 scene 返回 null', () => {
    expect(parseAttendanceScene('att:1:20261216:12345678')).toEqual({
      shopId: 1,
      date: '2026-12-16',
      code: '12345678',
    });
    expect(parseAttendanceScene('att:1:2026-12-16:12345678')).toBeNull();
    expect(parseAttendanceScene(undefined)).toBeNull();
  });

  it('Haversine 距离：同点 0 米，约 111 公里', () => {
    expect(distanceMeters(31.2304, 121.4737, 31.2304, 121.4737)).toBe(0);
    const distance = distanceMeters(31.2304, 121.4737, 32.2304, 121.4737);
    expect(distance).toBeGreaterThan(110_000);
    expect(distance).toBeLessThan(112_000);
  });
});
