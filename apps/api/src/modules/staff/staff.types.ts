import { Role } from '../../common/enums/role.enum';

/** 员工令牌 scope：与玩家 token 互不兼容 */
export const STAFF_TOKEN_SCOPE = 'staff';

/** 员工视角任务状态（产品 B2-1 §4.1）；库内沿用 V1 任务状态机，接口层做映射 */
export type StaffTaskStatus =
  | 'OPEN'
  | 'ACCEPTED'
  | 'CHECKED_IN'
  | 'DONE'
  | 'PENDING_REASSIGN'
  | 'ABSENT'
  | 'CANCELLED';

/**
 * 库内 task.status → 员工视角状态：
 * - PENDING（派单待确认）/ OPEN（拒单后重新放出的待接任务）→ OPEN
 * - CONFIRMED → ACCEPTED（产品叫"已接单"）
 * - DECLINED/REPLACED → PENDING_REASSIGN（已拒单/已改派，等待店长重新安排）
 * - SETTLING/SETTLED 对员工仍是 DONE（结算状态不在员工端展开）
 */
export function toStaffTaskStatus(dbStatus: string): StaffTaskStatus {
  switch (dbStatus) {
    case 'PENDING':
    case 'OPEN':
      return 'OPEN';
    case 'CONFIRMED':
      return 'ACCEPTED';
    case 'CHECKED_IN':
      return 'CHECKED_IN';
    case 'DONE':
    case 'SETTLING':
    case 'SETTLED':
      return 'DONE';
    case 'DECLINED':
    case 'REPLACED':
      return 'PENDING_REASSIGN';
    case 'ABSENT':
      return 'ABSENT';
    default:
      return 'CANCELLED';
  }
}

/** 员工可接单的库内状态：派单待确认 + 拒单后重新放出的任务 */
export const ACCEPTABLE_TASK_STATUS = ['PENDING', 'OPEN'];

export interface StaffContext {
  staffId: number;
  /** 员工账号（user_account.id）；无账号的员工为 null */
  userId: string | null;
  shopId: number;
  shopName: string;
  name: string;
  phone: string | null;
  /** 展示用角色：SHOP_MANAGER / FRONT_DESK / DM / NPC / STAFF */
  role: string;
  roleLabel: string;
  roles: Role[];
  isManager: boolean;
  status: 'ACTIVE' | 'INACTIVE';
}

const ROLE_LABEL: Record<string, string> = {
  SHOP_MANAGER: '店长',
  SHOP_OWNER: '店长',
  FRONT_DESK: '前台',
  DM: 'DM',
  NPC: 'NPC',
  STAFF: '员工',
};

export function roleLabelOf(role: string | null | undefined): string {
  return ROLE_LABEL[String(role ?? '')] ?? '员工';
}

/** shop_member.role_code / staff_skill.role_type → 系统角色枚举 */
export function toRoleEnum(roleCode: string, isManager: boolean): Role[] {
  const roles: Role[] = [];
  if (isManager) {
    roles.push(Role.SHOP_MANAGER);
  }
  if (roleCode === 'FRONT_DESK') {
    roles.push(Role.FRONT_DESK);
  } else if (roleCode === 'DM') {
    roles.push(Role.DM);
  } else if (roleCode === 'NPC') {
    roles.push(Role.NPC);
  }
  if (!roles.length) {
    roles.push(Role.DM);
  }
  return [...new Set(roles)];
}

export function isManagerRole(roleCode: string | null | undefined): boolean {
  return roleCode === 'SHOP_MANAGER' || roleCode === 'SHOP_OWNER';
}
