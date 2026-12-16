import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { Role } from '../../common/enums/role.enum';
import { DatabaseService } from '../../database/database.service';
import {
  isManagerRole,
  roleLabelOf,
  toRoleEnum,
  type StaffContext,
} from './staff.types';

interface StaffRow {
  id: number;
  userId: number | null;
  shopId: number;
  shopName: string;
  name: string;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE';
}

/**
 * 员工上下文：一律从令牌取 staffId，禁止入参指定"要看谁"（产品 B2-1 §1.4）。
 * 兼容三种令牌：员工令牌（staffId）、门店账号令牌（user_id/phone 反查档案）、绑定后的店长令牌。
 */
@Injectable()
export class StaffContextService {
  constructor(private readonly db: DatabaseService) {}

  async resolve(user: AuthUser): Promise<StaffContext> {
    const context = await this.tryResolve(user);
    if (!context) {
      throw new ForbiddenException({
        code: 40300,
        message: '未找到你的员工档案，请联系店长完成绑定',
      });
    }
    return context;
  }

  async tryResolve(user: AuthUser): Promise<StaffContext | null> {    const staff = await this.findStaff(user);
    if (!staff) {
      return null;
    }

    const roleCode = await this.resolveRole(staff);
    const isManager = isManagerRole(roleCode);
    return {
      staffId: Number(staff.id),
      userId: staff.userId === null ? null : String(staff.userId),
      shopId: Number(staff.shopId),
      shopName: staff.shopName,
      name: staff.name,
      phone: staff.phone,
      role: roleCode,
      roleLabel: roleLabelOf(roleCode),
      roles: toRoleEnum(roleCode, isManager),
      isManager,
      status: staff.status,
    };
  }

  /**
   * 审批人范围：员工令牌取本人档案；门店账号令牌（无员工档案的店长）用令牌里的 shopIds。
   * 前台/DM/NPC 一律 403。
   */
  async resolveManager(user: AuthUser): Promise<{
    staffId: number | null;
    shopIds: number[];
    userAccountId: number | null;
  }> {
    const context = await this.tryResolve(user);
    if (context) {
      if (!context.isManager) {
        throw new ForbiddenException({ code: 40300, message: '仅店长可审批' });
      }
      return {
        staffId: context.staffId,
        shopIds: [context.shopId],
        userAccountId: context.userId === null ? null : Number(context.userId),
      };
    }
    const isManager = user.roles.includes(Role.SHOP_MANAGER);
    if (!isManager) {
      throw new ForbiddenException({ code: 40300, message: '仅店长可审批' });
    }
    const shopIds = user.shopIds.map((id) => Number(id)).filter(Number.isFinite);
    if (!shopIds.length) {
      throw new ForbiddenException({ code: 40300, message: '当前账号未绑定门店' });
    }
    return {
      staffId: null,
      shopIds,
      userAccountId: /^\d+$/.test(user.userId) && Number(user.userId) > 0 ? Number(user.userId) : null,
    };
  }

  private async findStaff(user: AuthUser): Promise<StaffRow | null> {
    const columns = `s.id, s.user_id AS userId, s.home_shop_id AS shopId, sh.name AS shopName,
                     s.name, s.phone, s.status`;
    if (user.staffId) {
      return this.db.queryOne<StaffRow>(
        `SELECT ${columns} FROM staff s JOIN shop sh ON sh.id = s.home_shop_id WHERE s.id = ?`,
        [Number(user.staffId)],
      );
    }
    if (user.userId && /^\d+$/.test(user.userId) && Number(user.userId) > 0) {
      const byAccount = await this.db.queryOne<StaffRow>(
        `SELECT ${columns} FROM staff s JOIN shop sh ON sh.id = s.home_shop_id WHERE s.user_id = ?`,
        [Number(user.userId)],
      );
      if (byAccount) {
        return byAccount;
      }
    }
    if (user.phone) {
      return this.db.queryOne<StaffRow>(
        `SELECT ${columns} FROM staff s JOIN shop sh ON sh.id = s.home_shop_id
          WHERE s.phone = ? AND s.status = 'ACTIVE' LIMIT 1`,
        [user.phone],
      );
    }
    return null;
  }

  private async resolveRole(staff: StaffRow): Promise<string> {
    const member = await this.db.queryOne<{ roleCode: string }>(
      `SELECT sm.role_code AS roleCode
         FROM shop_member sm
         JOIN user_account a ON a.id = sm.user_id
        WHERE sm.shop_id = ? AND sm.status = 'ACTIVE'
          AND (a.id = ? OR (? IS NOT NULL AND a.phone = ?))
        ORDER BY FIELD(sm.role_code,'SHOP_OWNER','SHOP_MANAGER','FRONT_DESK','DM','NPC') 
        LIMIT 1`,
      [staff.shopId, staff.userId ?? 0, staff.phone, staff.phone],
    );
    if (member?.roleCode) {
      return member.roleCode;
    }
    const skill = await this.db.queryOne<{ roleType: string }>(
      `SELECT role_type AS roleType FROM staff_skill
        WHERE staff_id = ? AND role_type IN ('DM','NPC') ORDER BY id LIMIT 1`,
      [staff.id],
    );
    return skill?.roleType ?? 'STAFF';
  }
}
