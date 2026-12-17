import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { Role } from '../enums/role.enum';

export type AppSource = 'MINI' | 'STORE' | 'OPS' | 'STAFF' | 'SYSTEM';

/**
 * 审计/变更日志的 app_source 归属（PRD v2 R-18）：
 * 玩家端 → MINI；区域运营 → OPS；仅执行角色（DM/NPC）→ STAFF；其余店员 → STORE；系统任务 → SYSTEM。
 */
export function appSourceOf(user?: AuthUser | null): AppSource {
  if (!user) {
    return 'SYSTEM';
  }
  if (user.scope === 'platform') {
    return 'OPS';
  }
  if (user.roles.length === 1 && user.roles.includes(Role.PLAYER)) {
    return 'MINI';
  }
  if (user.roles.includes(Role.REGIONAL_OPS)) {
    return 'OPS';
  }
  const executor = user.roles.includes(Role.DM) || user.roles.includes(Role.NPC);
  const manager = [Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE, Role.VENUE].some((role) =>
    user.roles.includes(role),
  );
  return executor && !manager ? 'STAFF' : 'STORE';
}
