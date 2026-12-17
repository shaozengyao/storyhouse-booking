import type { PromoBannerItem } from '@storyhouse/types';

/**
 * AC-B31-10 运营位跳转白名单：
 * 只允许站内已存在且非 tabBar 的页面，禁止 http(s)、协议相对地址与任意路径拼接。
 */
const INTERNAL_PAGE_PATTERN =
  /^\/pages\/(today|theme|shop|favorites|help|messages|my-characters|tryon)\/index(?:\?[A-Za-z0-9%&=_.-]*)?$/;

export type BannerLink = Pick<PromoBannerItem, 'linkType' | 'linkValue' | 'linkThemeId'>;

/**
 * 把运营位跳转配置解析为玩家端安全路由：
 * - THEME：纯数字主题 ID；
 * - SLOT：需服务端补全 linkThemeId（仅同门店场次）后拼选场页；
 * - PAGE：命中站内白名单才放行；
 * - ACTIVITY / NONE / 非法值：返回 null，调用方不跳转。
 */
export function resolveBannerRoute(banner: BannerLink, shopId: string): string | null {
  const value = String(banner.linkValue ?? '').trim();
  if (banner.linkType === 'THEME') {
    return /^\d+$/.test(value) ? `/pages/theme/index?id=${value}&entryScene=banner` : null;
  }
  if (banner.linkType === 'SLOT') {
    const themeId = String(banner.linkThemeId ?? '').trim();
    if (!/^\d+$/.test(value) || !/^\d+$/.test(themeId) || !/^\d+$/.test(shopId)) {
      return null;
    }
    return `/pages/slots/index?slotId=${value}&themeId=${themeId}&shopId=${shopId}`;
  }
  if (banner.linkType === 'PAGE') {
    return INTERNAL_PAGE_PATTERN.test(value) ? value : null;
  }
  return null;
}
