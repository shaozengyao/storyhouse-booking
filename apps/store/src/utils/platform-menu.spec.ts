import { describe, expect, it } from 'vitest';
import {
  PLATFORM_MENU,
  isDesktopViewport,
  visiblePlatformMenu,
} from './platform-menu';

const ADMIN_PERMISSIONS = [
  'ops.tenant.manage',
  'ops.tenant.read',
  'ops.shop.inspect',
  'ops.theme.review',
  'ops.template.manage',
  'ops.banner.manage',
  'ops.ticket.handle',
  'ops.user.manage',
];

describe('平台菜单按权限码过滤', () => {
  it('平台超管可见全部 7 个业务入口', () => {
    const groups = visiblePlatformMenu(ADMIN_PERMISSIONS);
    const keys = groups.flatMap((group) => group.items.map((item) => item.key));
    expect(keys).toEqual([
      'onboard',
      'inspections',
      'tickets',
      'reviews',
      'templates',
      'banners',
      'accounts',
    ]);
  });

  it('平台财务只看到工单入口', () => {
    const groups = visiblePlatformMenu([
      'ops.ticket.handle',
      'ops.refund.force',
      'ops.reconcile.view',
      'ops.order.read',
    ]);
    expect(groups.flatMap((group) => group.items.map((item) => item.key))).toEqual(['tickets']);
  });

  it('无权限时返回空菜单，由页面展示空态', () => {
    expect(visiblePlatformMenu([])).toEqual([]);
  });

  it('B3-1b 起全部业务入口已接入（ready=true）', () => {
    expect(PLATFORM_MENU.flatMap((group) => group.items).every((item) => item.ready)).toBe(true);
  });

  it('每个菜单项都指向已注册的平台路由名', () => {
    const names = PLATFORM_MENU.flatMap((group) => group.items).map((item) => item.routeName);
    expect(names).toEqual([
      'platform-onboard',
      'platform-inspections',
      'platform-tickets',
      'platform-reviews',
      'platform-templates',
      'platform-banners',
      'platform-accounts',
    ]);
  });
});

describe('运营端视口边界', () => {
  it('320 / 375 窄屏不渲染平台壳内容', () => {
    expect(isDesktopViewport(320)).toBe(false);
    expect(isDesktopViewport(375)).toBe(false);
    expect(isDesktopViewport(767)).toBe(false);
  });

  it('1440 桌面视口正常渲染', () => {
    expect(isDesktopViewport(768)).toBe(true);
    expect(isDesktopViewport(1440)).toBe(true);
  });
});
