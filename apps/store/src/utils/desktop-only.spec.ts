import { describe, expect, it } from 'vitest';
import { DESKTOP_ONLY_ROUTES, isDesktopOnlyRoute, narrowNoticeText } from './desktop-only';

describe('窄屏提示文案（B3-2）', () => {
  it('导出/审计属于桌面端专页，窄屏不提示“正在切换”', () => {
    for (const name of DESKTOP_ONLY_ROUTES) {
      expect(isDesktopOnlyRoute(name)).toBe(true);
      expect(narrowNoticeText(name)).toContain('桌面端');
      expect(narrowNoticeText(name)).not.toContain('正在为你切换');
    }
  });

  it('其他页面仍提示切换到现场模式', () => {
    expect(isDesktopOnlyRoute('dashboard')).toBe(false);
    expect(narrowNoticeText('dashboard')).toBe('手机宽度仅支持现场模式，正在为你切换…');
    expect(narrowNoticeText(undefined)).toContain('正在为你切换');
  });
});
