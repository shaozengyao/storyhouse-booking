import { toStaffTaskStatus, toRoleEnum } from './staff.types';
import { Role } from '../../common/enums/role.enum';

describe('员工视角任务状态映射（B2-1 §4.1）', () => {
  it('库内状态映射到员工状态', () => {
    expect(toStaffTaskStatus('PENDING')).toBe('OPEN');
    expect(toStaffTaskStatus('OPEN')).toBe('OPEN');
    expect(toStaffTaskStatus('CONFIRMED')).toBe('ACCEPTED');
    expect(toStaffTaskStatus('CHECKED_IN')).toBe('CHECKED_IN');
    expect(toStaffTaskStatus('DONE')).toBe('DONE');
    expect(toStaffTaskStatus('SETTLING')).toBe('DONE');
    expect(toStaffTaskStatus('DECLINED')).toBe('PENDING_REASSIGN');
    expect(toStaffTaskStatus('REPLACED')).toBe('PENDING_REASSIGN');
    expect(toStaffTaskStatus('ABSENT')).toBe('ABSENT');
    expect(toStaffTaskStatus('CANCELLED')).toBe('CANCELLED');
  });

  it('角色映射：店长含 SHOP_MANAGER，DM/NPC 保留执行角色', () => {
    expect(toRoleEnum('SHOP_MANAGER', true)).toContain(Role.SHOP_MANAGER);
    expect(toRoleEnum('DM', false)).toEqual([Role.DM]);
    expect(toRoleEnum('NPC', false)).toEqual([Role.NPC]);
    expect(toRoleEnum('FRONT_DESK', false)).toEqual([Role.FRONT_DESK]);
  });
});
