/**
 * B3-2：仅桌面端使用的页面。
 * 窄屏（375/320）时这些页面保留当前路由并给出「请用桌面端」提示，
 * 不进入「切换现场模式」的跳转流程，顶部提示文案也要与之一致。
 */
export const DESKTOP_ONLY_ROUTES: readonly string[] = ['exports', 'audit-logs'];

export function isDesktopOnlyRoute(name: unknown): boolean {
  return typeof name === 'string' && DESKTOP_ONLY_ROUTES.includes(name);
}

/** 窄屏顶部提示：桌面端专页提示用电脑打开，其余页面提示即将切到现场模式 */
export function narrowNoticeText(name: unknown): string {
  return isDesktopOnlyRoute(name)
    ? '当前页面仅支持桌面端，请使用宽度 ≥768px 的电脑浏览器打开'
    : '手机宽度仅支持现场模式，正在为你切换…';
}
