import { api, ensureLogin } from './api';

/** tabBar 订单索引（首页 0 / 订单 1 / 我的 2） */
const ORDER_TAB_INDEX = 1;

let cached = {
  count: 0,
  groups: { GROUP: 0, ORDER: 0, REFUND: 0, CAST: 0, SYSTEM: 0 } as Record<string, number>,
};

/** 未读数唯一来源：tabBar 红点、「我的」徽标、消息中心分组数字都用这一次返回值 */
export async function refreshUnread(): Promise<{ count: number; groups: Record<string, number> }> {
  try {
    await ensureLogin();
    const res = await api.messageUnreadCount();
    cached = { count: res.data.count, groups: res.data.groups ?? {} };
  } catch {
    // 未读数失败不阻断页面
  }
  applyTabBarDot(cached.count);
  return cached;
}

export function cachedUnread(): { count: number; groups: Record<string, number> } {
  return cached;
}

/** 订单 tab 只显示红点，不显示数字 */
export function applyTabBarDot(count: number): void {
  try {
    if (count > 0) {
      uni.showTabBarRedDot({ index: ORDER_TAB_INDEX, fail: () => undefined });
    } else {
      uni.hideTabBarRedDot({ index: ORDER_TAB_INDEX, fail: () => undefined });
    }
  } catch {
    // 非 tabBar 页面忽略
  }
}
