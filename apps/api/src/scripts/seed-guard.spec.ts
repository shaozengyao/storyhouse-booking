import { assertDemoSeedEnvironment, assertNoRealData } from './seed-guard';

describe('demo seed 门禁', () => {
  it('生产环境直接拒绝', () => {
    expect(() =>
      assertDemoSeedEnvironment({ nodeEnv: 'production', allowDemoSeed: '1' }),
    ).toThrow(/生产环境禁止/);
  });

  it('未显式 ALLOW_DEMO_SEED=1 时拒绝', () => {
    expect(() => assertDemoSeedEnvironment({ nodeEnv: 'development' })).toThrow(
      /ALLOW_DEMO_SEED/,
    );
  });

  it('非生产 + 显式开关时放行', () => {
    expect(() =>
      assertDemoSeedEnvironment({ nodeEnv: 'development', allowDemoSeed: '1' }),
    ).not.toThrow();
  });

  it('存量真实订单/玩家时拒绝覆盖', () => {
    expect(() => assertNoRealData({ realOrders: 1, realPlayers: 0 })).toThrow(/真实数据/);
    expect(() => assertNoRealData({ realOrders: 0, realPlayers: 1 })).toThrow(/真实数据/);
    expect(() => assertNoRealData({ realOrders: 0, realPlayers: 0 })).not.toThrow();
  });
});
