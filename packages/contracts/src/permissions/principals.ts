/**
 * 权限矩阵的身份口径（角色 × 端点矩阵的列）。
 *
 * 覆盖规格 §6.4 要求的：玩家 / 员工 / 店长 / 前台 / DM / 区域运营 / 平台三角色。
 * 平台账号沿用已 seed 的 5 角色，矩阵取「超管 / 运营 / 财务」三角色；
 * 只读能力由 ops_role_permission.access_level 表达，不另立只读角色（brief §1.4.6）。
 */
import type { MatrixPrincipal } from './matrix.js';

export interface PrincipalDef {
  key: string;
  label: string;
  scope: MatrixPrincipal['scope'];
  /** 令牌中的 roles 快照（平台账号为 [ops_role.code]） */
  roles: readonly string[];
  /** 平台账号的角色码；其他身份为空 */
  platformRole?: string;
}

export const PRINCIPAL_DEFS: readonly PrincipalDef[] = [
  { key: 'anonymous', label: '未登录', scope: 'anonymous', roles: [] },
  { key: 'player', label: '玩家', scope: 'player', roles: ['PLAYER'] },
  { key: 'staff', label: '员工（员工令牌）', scope: 'staff', roles: ['NPC'] },
  { key: 'shopManager', label: '店长', scope: 'legacy', roles: ['SHOP_MANAGER'] },
  { key: 'frontDesk', label: '前台', scope: 'legacy', roles: ['FRONT_DESK'] },
  { key: 'dm', label: 'DM', scope: 'legacy', roles: ['DM'] },
  { key: 'regionalOps', label: '区域运营', scope: 'legacy', roles: ['REGIONAL_OPS'] },
  {
    key: 'platformAdmin',
    label: '平台超管',
    scope: 'platform',
    roles: ['PLATFORM_ADMIN'],
    platformRole: 'PLATFORM_ADMIN',
  },
  {
    key: 'platformOps',
    label: '平台运营',
    scope: 'platform',
    roles: ['PLATFORM_OPS'],
    platformRole: 'PLATFORM_OPS',
  },
  {
    key: 'platformFinance',
    label: '平台财务',
    scope: 'platform',
    roles: ['PLATFORM_FINANCE'],
    platformRole: 'PLATFORM_FINANCE',
  },
];

/**
 * 生成矩阵列定义。
 * @param platformPermissions ops_role.code → 权限码列表（来源：db-v2/seed.sql 的 ops_role_permission）
 */
export function buildPrincipals(
  platformPermissions: Record<string, readonly string[]>,
): MatrixPrincipal[] {
  return PRINCIPAL_DEFS.map((def) => ({
    key: def.key,
    label: def.label,
    scope: def.scope,
    roles: def.roles,
    permissions: def.platformRole ? (platformPermissions[def.platformRole] ?? []) : [],
  }));
}
