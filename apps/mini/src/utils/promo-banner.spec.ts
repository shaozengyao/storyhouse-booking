import { describe, expect, it } from 'vitest';
import { resolveBannerRoute } from './promo-banner';

function banner(linkType: string, linkValue: string | null, linkThemeId: string | null = null) {
  return { linkType, linkValue, linkThemeId };
}

describe('resolveBannerRoute', () => {
  it('THEME 仅接受纯数字主题 ID', () => {
    expect(resolveBannerRoute(banner('THEME', '12'), '1')).toBe(
      '/pages/theme/index?id=12&entryScene=banner',
    );
    expect(resolveBannerRoute(banner('THEME', '12;drop'), '1')).toBeNull();
    expect(resolveBannerRoute(banner('THEME', ''), '1')).toBeNull();
  });

  it('SLOT 需要同门店场次补全的主题，缺一不跳', () => {
    expect(resolveBannerRoute(banner('SLOT', '99', '12'), '1')).toBe(
      '/pages/slots/index?slotId=99&themeId=12&shopId=1',
    );
    expect(resolveBannerRoute(banner('SLOT', '99', null), '1')).toBeNull();
    expect(resolveBannerRoute(banner('SLOT', 'abc', '12'), '1')).toBeNull();
    expect(resolveBannerRoute(banner('SLOT', '99', '12'), '')).toBeNull();
  });

  it('PAGE 只放行站内白名单页面', () => {
    expect(resolveBannerRoute(banner('PAGE', '/pages/help/index'), '1')).toBe('/pages/help/index');
    expect(resolveBannerRoute(banner('PAGE', '/pages/favorites/index?tab=shop'), '1')).toBe(
      '/pages/favorites/index?tab=shop',
    );
    expect(resolveBannerRoute(banner('PAGE', '/pages/not-exist/index'), '1')).toBeNull();
    expect(resolveBannerRoute(banner('PAGE', 'https://evil.example.com'), '1')).toBeNull();
    expect(resolveBannerRoute(banner('PAGE', '//evil.example.com/pages/help/index'), '1')).toBeNull();
    expect(resolveBannerRoute(banner('PAGE', 'javascript:alert(1)'), '1')).toBeNull();
  });

  it('ACTIVITY / NONE / 未知类型不产生跳转', () => {
    expect(resolveBannerRoute(banner('ACTIVITY', 'spring-2027'), '1')).toBeNull();
    expect(resolveBannerRoute(banner('NONE', null), '1')).toBeNull();
    expect(resolveBannerRoute(banner('UNKNOWN', '1'), '1')).toBeNull();
  });
});
