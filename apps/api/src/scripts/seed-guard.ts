/**
 * demo seed 双门禁：生产禁跑 + 必须显式 ALLOW_DEMO_SEED=1。
 * 存量库自检：存在非演示订单或真实玩家时拒绝执行，避免固定 id 覆盖真实账号。
 */
export interface SeedGuardEnv {
  nodeEnv?: string;
  allowDemoSeed?: string;
}

export interface SeedDataCounts {
  realOrders: number;
  realPlayers: number;
}

export function assertDemoSeedEnvironment(
  env: SeedGuardEnv = {
    nodeEnv: process.env.NODE_ENV,
    allowDemoSeed: process.env.ALLOW_DEMO_SEED,
  },
): void {
  if (env.nodeEnv === 'production') {
    throw new Error('生产环境禁止执行演示 seed（NODE_ENV=production）');
  }
  if (env.allowDemoSeed !== '1') {
    throw new Error('需要显式 ALLOW_DEMO_SEED=1 才能执行；存量库升级请勿运行 seed');
  }
}

export function assertNoRealData(counts: SeedDataCounts): void {
  if (counts.realOrders > 0 || counts.realPlayers > 0) {
    throw new Error(
      `检测到存量真实数据（订单 ${counts.realOrders} 条、真实玩家 ${counts.realPlayers} 个），已拒绝 seed；请使用独立演示库`,
    );
  }
}
