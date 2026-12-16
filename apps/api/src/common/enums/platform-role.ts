/**
 * 平台运营角色（ops_role.code）。
 * 与门店角色（Role）分属两套体系：平台账号只走 /api/ops/**，不绑定任何租户/门店。
 */
export const PLATFORM_ROLES = [
  'PLATFORM_ADMIN',
  'PLATFORM_OPS',
  'CONTENT_REVIEWER',
  'PLATFORM_CS',
  'PLATFORM_FINANCE',
] as const;

export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_ROLE_LABELS: Record<PlatformRole, string> = {
  PLATFORM_ADMIN: '平台超管',
  PLATFORM_OPS: '平台运营',
  CONTENT_REVIEWER: '内容审核',
  PLATFORM_CS: '平台客服',
  PLATFORM_FINANCE: '平台财务',
};

/** 过渡期：REGIONAL_OPS（门店员工令牌）仍可访问的 /api/ops 只读面 */
export const REGIONAL_OPS_TRANSITION_PATHS = [
  '/api/ops/themes/reviews',
  '/api/ops/themes',
  '/api/ops/shops',
  '/api/ops/tenants',
] as const;

export function isPlatformRole(code: string): code is PlatformRole {
  return (PLATFORM_ROLES as readonly string[]).includes(code);
}
