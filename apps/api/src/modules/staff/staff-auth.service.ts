import {
  ConflictException,
  Injectable,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../../auth/auth.service';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { addDays, addMinutes, maskPhone, nowLocal, todayLocal } from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import { staffInviteCode } from './attendance-code';
import { StaffContextService } from './staff-context.service';
import { toRoleEnum } from './staff.types';
import type { StaffBindDto } from './dto/staff-auth.dto';

/** 绑定后 7 天免登（PRD 11.1） */
const STAFF_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

interface StaffRow {
  id: number;
  userId: number | null;
  shopId: number;
  shopName: string;
  name: string;
  phone: string | null;
  status: string;
  roleCode: string | null;
}

@Injectable()
export class StaffAuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly authService: AuthService,
    private readonly context: StaffContextService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  /**
   * 扫码绑定：门店员工二维码 scene=bind:<shopId>；
   * 邀请码绑定：店长在门店端展示的 6 位邀请码（30 分钟轮换），服务端反查门店。
   * 两条路径都要手机号 + 短信验证码，避免技术串暴露给员工。
   */
  async bind(user: AuthUser, dto: StaffBindDto) {
    if (!user.wxUserId) {
      throw new UnauthorizedException({ code: 40100, message: '请在微信小程序内完成绑定' });
    }
    const mockCode = this.configService.get('auth.mockCode', { infer: true });
    if (!mockCode || dto.smsCode !== mockCode) {
      throw new UnauthorizedException({ code: 40100, message: '验证码不正确，请重新获取' });
    }
    const shopId =
      dto.scene || !dto.code ? this.parseScene(dto.scene) : await this.shopIdByInviteCode(dto.code);

    const openid = await this.openidOf(Number(user.wxUserId));
    const staff = await this.findStaffByPhone(dto.phone, shopId);
    if (!staff) {
      throw new ConflictException({ code: 40900, message: '未找到你的员工档案，请联系店长' });
    }
    if (staff.status !== 'ACTIVE') {
      throw new ConflictException({ code: 40900, message: '账号已停用，请联系店长' });
    }

    const activeByStaff = await this.db.queryOne<{ id: number; openid: string }>(
      `SELECT id, openid FROM staff_wechat_bind WHERE staff_id = ? AND status = 'ACTIVE' LIMIT 1`,
      [staff.id],
    );
    if (activeByStaff && activeByStaff.openid !== openid) {
      throw new ConflictException({
        code: 40900,
        message: '该档案已被其他微信绑定，请联系店长解绑',
      });
    }

    const activeByOpenid = await this.db.queryOne<{
      staffId: number;
      shopId: number | null;
      shopName: string | null;
    }>(
      `SELECT b.staff_id AS staffId, b.shop_id AS shopId, sh.name AS shopName
         FROM staff_wechat_bind b
         LEFT JOIN shop sh ON sh.id = b.shop_id
        WHERE b.app_id = 'mini_staff' AND b.openid = ? AND b.status = 'ACTIVE'
        LIMIT 1`,
      [openid],
    );
    // BIGINT 由驱动返回字符串（supportBigNumbers/bigNumberStrings），必须数值比较
    if (activeByOpenid && Number(activeByOpenid.staffId) !== staff.id) {
      const otherShop = activeByOpenid.shopName ?? '其他门店';
      throw new ConflictException({
        code: 40900,
        message: `你已在${otherShop}绑定员工档案，跨店请让店长重新邀请`,
      });
    }

    if (!activeByStaff) {
      await this.db.execute(
        `INSERT INTO staff_wechat_bind
           (staff_id, shop_id, app_id, openid, unionid, bound_at, expire_at, status, bind_source)
         VALUES (?, ?, 'mini_staff', ?, NULL, ?, ?, 'ACTIVE', 'QR')`,
        [staff.id, shopId, openid, nowLocal(), addDays(nowLocal(), 7)],
      );
      await this.audit.write({
        shopId,
        actor: user,
        action: 'STAFF_BIND',
        objectType: 'staff',
        objectId: staff.id,
        after: { staffId: staff.id, shopId, bindSource: 'QR' },
      });
    } else {
      // 同一微信重复绑定同一档案：幂等成功并顺延 7 天免登（令牌过期后唯一的重新登录入口）
      await this.db.execute(
        `UPDATE staff_wechat_bind SET bound_at = ?, expire_at = ?, shop_id = ?
          WHERE id = ? AND status = 'ACTIVE'`,
        [nowLocal(), addDays(nowLocal(), 7), shopId, activeByStaff.id],
      );
      await this.audit.write({
        shopId,
        actor: user,
        action: 'STAFF_BIND',
        objectType: 'staff',
        objectId: staff.id,
        reason: '重复绑定，令牌顺延',
        after: { staffId: staff.id, shopId, bindSource: 'QR', rebind: true },
      });
    }

    const token = await this.issueToken(staff.id);
    return { ...token, staff: await this.profileView(staff.id) };
  }

  /**
   * 静默恢复员工会话（P1）：已绑定员工在新会话/令牌丢失后，用玩家身份重新换取员工令牌。
   * 绑定判定与玩家侧入口卡 entry() 完全一致（只认 ACTIVE），
   * 避免出现「绑定页显示已绑定、进工作台又被打回绑定页」的循环；
   * 只返回员工令牌与脱敏档案，不含玩家 PII。
   */
  async restore(user: AuthUser) {
    if (!user.wxUserId) {
      throw new UnauthorizedException({ code: 40100, message: '请在微信小程序内完成绑定' });
    }
    const openid = await this.openidOf(Number(user.wxUserId));
    const bind = await this.db.queryOne<{ staffId: number }>(
      `SELECT staff_id AS staffId FROM staff_wechat_bind
        WHERE app_id = 'mini_staff' AND openid = ? AND status = 'ACTIVE' LIMIT 1`,
      [openid],
    );
    if (!bind) {
      throw new UnauthorizedException({ code: 40100, message: '未绑定员工档案，请先绑定' });
    }
    const staff = await this.loadStaff(Number(bind.staffId));
    if (staff.status !== 'ACTIVE') {
      throw new UnauthorizedException({ code: 40100, message: '账号已停用，请联系店长' });
    }
    const token = await this.issueToken(staff.id);
    return { ...token, staff: await this.profileView(staff.id) };
  }

  async me(user: AuthUser) {
    const context = await this.context.resolve(user);
    return this.profileView(context.staffId);
  }

  /** 小程序玩家侧入口卡：只返回绑定态与角标，不暴露员工业务数据 */
  async entry(user: AuthUser) {
    if (!user.wxUserId) {
      return { bound: false };
    }
    const openid = await this.openidOf(Number(user.wxUserId));
    const bind = await this.db.queryOne<{ staffId: number }>(
      `SELECT staff_id AS staffId FROM staff_wechat_bind
        WHERE app_id = 'mini_staff' AND openid = ? AND status = 'ACTIVE' LIMIT 1`,
      [openid],
    );
    if (!bind) {
      return { bound: false };
    }
    const profile = await this.profileView(bind.staffId);
    const count = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.staff_id = ? AND k.status IN ('PENDING','OPEN')
          AND s.start_at >= ? AND s.start_at < ?`,
      [bind.staffId, `${todayLocal()} 00:00:00`, addDays(`${todayLocal()} 00:00:00`, 1)],
    );
    return {
      bound: true,
      pendingCount: Number(count?.total ?? 0),
      staff: {
        name: profile.name,
        role: profile.role,
        roleLabel: profile.roleLabel,
        shopName: profile.shopName,
        status: profile.status,
      },
      canApprove: profile.canApprove,
    };
  }

  private async issueToken(staffId: number) {
    const row = await this.loadStaff(staffId);
    const roles = toRoleEnum(row.roleCode ?? 'STAFF', row.roleCode === 'SHOP_MANAGER' || row.roleCode === 'SHOP_OWNER');
    const tokenUser: AuthUser = {
      userId: row.userId === null ? '0' : String(row.userId),
      name: row.name,
      phone: row.phone ?? '',
      roles,
      shopIds: [String(row.shopId)],
      scope: 'staff',
      staffId: String(row.id),
      staffShopId: String(row.shopId),
    };
    const accessToken = await this.authService.signToken(tokenUser, STAFF_TOKEN_TTL_SECONDS);
    return { accessToken, tokenType: 'Bearer' as const, expiresIn: STAFF_TOKEN_TTL_SECONDS };
  }

  private async profileView(staffId: number) {
    const row = await this.loadStaff(staffId);
    const isManager = row.roleCode === 'SHOP_MANAGER' || row.roleCode === 'SHOP_OWNER';
    return {
      staffId: String(row.id),
      name: row.name,
      phoneMasked: maskPhone(row.phone),
      role: row.roleCode ?? 'STAFF',
      roleLabel: this.roleLabel(row.roleCode),
      shopId: String(row.shopId),
      shopName: row.shopName,
      status: row.status,
      canApprove: isManager,
    };
  }

  private roleLabel(roleCode: string | null): string {
    switch (roleCode) {
      case 'SHOP_MANAGER':
      case 'SHOP_OWNER':
        return '店长';
      case 'FRONT_DESK':
        return '前台';
      case 'DM':
        return 'DM';
      case 'NPC':
        return 'NPC';
      default:
        return '员工';
    }
  }

  private async loadStaff(staffId: number): Promise<StaffRow> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT s.id, s.user_id AS userId, s.home_shop_id AS shopId, sh.name AS shopName,
              s.name, s.phone, s.status,
              (SELECT sm.role_code FROM shop_member sm
                WHERE sm.shop_id = s.home_shop_id AND sm.status = 'ACTIVE'
                  AND (sm.user_id = s.user_id OR EXISTS (
                        SELECT 1 FROM user_account a
                         WHERE a.id = sm.user_id AND a.phone = s.phone))
                ORDER BY FIELD(sm.role_code,'SHOP_OWNER','SHOP_MANAGER','FRONT_DESK','DM','NPC')
                LIMIT 1) AS roleCode
         FROM staff s JOIN shop sh ON sh.id = s.home_shop_id
        WHERE s.id = ?`,
      [staffId],
    );
    if (!row) {
      throw new ConflictException({ code: 40900, message: '员工档案不存在' });
    }
    return {
      id: Number(row.id),
      userId: row.userId === null ? null : Number(row.userId),
      shopId: Number(row.shopId),
      shopName: String(row.shopName),
      name: String(row.name),
      phone: row.phone === null ? null : String(row.phone),
      status: String(row.status),
      roleCode: row.roleCode === null ? null : String(row.roleCode),
    };
  }

  private async openidOf(wxUserId: number): Promise<string> {
    const row = await this.db.queryOne<{ openid: string }>(
      `SELECT openid FROM wx_user WHERE id = ? AND status = 'ACTIVE'`,
      [wxUserId],
    );
    if (!row) {
      throw new UnauthorizedException({ code: 40100, message: '微信身份已失效，请重新登录' });
    }
    return row.openid;
  }

  private async findStaffByPhone(phone: string, shopId: number): Promise<StaffRow | null> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT s.id, s.user_id AS userId, s.home_shop_id AS shopId, sh.name AS shopName,
              s.name, s.phone, s.status, NULL AS roleCode
         FROM staff s
         JOIN shop sh ON sh.id = s.home_shop_id
         LEFT JOIN staff_shop ss ON ss.staff_id = s.id AND ss.shop_id = ?
        WHERE s.phone = ? AND (s.home_shop_id = ? OR ss.shop_id IS NOT NULL)
        LIMIT 1`,
      [shopId, phone, shopId],
    );
    if (!row) {
      return null;
    }
    return {
      id: Number(row.id),
      userId: row.userId === null ? null : Number(row.userId),
      shopId: Number(row.shopId),
      shopName: String(row.shopName),
      name: String(row.name),
      phone: row.phone === null ? null : String(row.phone),
      status: String(row.status),
      roleCode: null,
    };
  }

  /**
   * 6 位邀请码反查门店：按「门店 + 30 分钟窗口」派生，匹配当前与上一窗口。
   * 不做落库，避免多一张邀请码表；店长在门店端可随时查看当前码。
   */
  private async shopIdByInviteCode(code: string | undefined): Promise<number> {
    const value = (code ?? '').trim();
    if (!/^\d{6}$/.test(value)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '邀请码应为 6 位数字，请让店长重新生成',
      });
    }
    const secret = this.configService.get('jwt.secret', { infer: true });
    const now = nowLocal();
    const previous = addMinutes(now, -30);
    const shops = await this.db.query<{ id: number }>(
      `SELECT id FROM shop WHERE status = 'ACTIVE'`,
    );
    for (const shop of shops) {
      const shopId = Number(shop.id);
      if (
        staffInviteCode(shopId, now, secret) === value ||
        staffInviteCode(shopId, previous, secret) === value
      ) {
        return shopId;
      }
    }
    throw new UnprocessableEntityException({
      code: 42200,
      message: '邀请码不正确或已过期，请让店长重新生成',
    });
  }

  private parseScene(scene: string | undefined): number {
    const text = (scene ?? '').trim();
    const matched = /(?:bind:|staff_bind_)(\d+)/.exec(text);
    const shopId = matched ? Number(matched[1]) : NaN;
    if (!Number.isInteger(shopId) || shopId <= 0) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '二维码无效，请重新扫描门店员工二维码',
      });
    }
    return shopId;
  }
}
