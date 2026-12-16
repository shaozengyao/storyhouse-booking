export interface PlatformMenuGroup {
  label: string;
  items: PlatformMenuItem[];
}

export interface PlatformMenuItem {
  key: string;
  label: string;
  permission?: string;
  /** B3-1b 交付前只展示入口，不铺业务页 */
  ready: boolean;
}

/**
 * 平台运营菜单（brief §2 OPS-01～OPS-07）。
 * 菜单只按权限码过滤，不按角色名硬编码；角色调整后仍以权限码为准。
 */
export const PLATFORM_MENU: PlatformMenuGroup[] = [
  {
    label: '运营',
    items: [
      { key: 'onboard', label: '门店开户', permission: 'ops.tenant.manage', ready: false },
      { key: 'inspections', label: '门店巡检', permission: 'ops.shop.inspect', ready: false },
      { key: 'tickets', label: '工单处理', permission: 'ops.ticket.handle', ready: false },
    ],
  },
  {
    label: '内容',
    items: [
      { key: 'reviews', label: '主题审核', permission: 'ops.theme.review', ready: false },
      { key: 'templates', label: '消息模板', permission: 'ops.template.manage', ready: false },
      { key: 'banners', label: '运营位', permission: 'ops.banner.manage', ready: false },
    ],
  },
  {
    label: '系统',
    items: [{ key: 'accounts', label: '平台账号', permission: 'ops.user.manage', ready: false }],
  },
];

/** 按权限过滤菜单；平台超管等拥有全部 ops.* 时自然看到全部 */
export function visiblePlatformMenu(
  permissions: string[],
  menu: PlatformMenuGroup[] = PLATFORM_MENU,
): PlatformMenuGroup[] {
  return menu
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => !item.permission || permissions.includes(item.permission),
      ),
    }))
    .filter((group) => group.items.length > 0);
}

/** 运营端只支持桌面端：<768px 直接显示「请使用桌面端」 */
export const PLATFORM_DESKTOP_MIN_WIDTH = 768;

export function isDesktopViewport(width: number): boolean {
  return width >= PLATFORM_DESKTOP_MIN_WIDTH;
}
