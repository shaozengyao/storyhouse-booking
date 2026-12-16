import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DatabaseService } from '../database/database.service';
import { ErrorCode } from '../common/enums/error-code.enum';
import { Role } from '../common/enums/role.enum';
import { nowLocal } from '../common/utils/datetime';
import type { AppConfiguration } from '../config/configuration';
import type { LoginDto } from './dto/login.dto';
import type { AuthUser, JwtPayload } from './interfaces/auth-user.interface';

export interface LoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: AuthUser;
}

interface AccountRow {
  id: number;
  phone: string;
  nickname: string | null;
  accountType: string;
}

interface MemberRow {
  shopId: number;
  roleCode: string;
}

/**
 * 认证占位实现（PRD H7 / 7.1）：
 * - 固定验证码 AUTH_MOCK_CODE，替换点集中在 login()；
 * - 员工：读取 user_account + shop_member 得到角色与门店范围；
 * - 玩家：手机号首次登录自动建档，角色 PLAYER；
 * - 正式接入短信 / 微信授权时只替换验证码校验与建档逻辑，Token 形状不变。
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<AppConfiguration, true>,
    private readonly db: DatabaseService,
  ) {}

  async login(dto: LoginDto): Promise<LoginResult> {
    // mock 验证码仅非生产可用：生产环境必须接入真实短信/微信授权后再开放登录
    if (this.isProduction()) {
      throw new ServiceUnavailableException({
        code: ErrorCode.NOT_IMPLEMENTED,
        message: '验证码登录尚未接入生产通道，请联系管理员',
      });
    }

    const mockCode = this.configService.get('auth.mockCode', { infer: true });
    if (!mockCode || dto.code !== mockCode) {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHORIZED,
        message: '验证码不正确，请重新获取',
      });
    }

    const user =
      dto.accountType === 'PLAYER'
        ? await this.resolvePlayer(dto.phone)
        : await this.resolveStaff(dto.phone);

    await this.db.execute('UPDATE user_account SET last_login_at = ? WHERE id = ?', [
      nowLocal(),
      user.userId,
    ]);

    const expiresIn = this.configService.get('jwt.expiresIn', { infer: true });
    const accessToken = await this.signToken(user, expiresIn);

    return { accessToken, tokenType: 'Bearer', expiresIn, user };
  }

  /** 统一签发 Token；小程序登录补 wxUserId 后复用它，避免两套 Token 形状。 */
  async signToken(user: AuthUser, expiresIn?: number): Promise<string> {
    const payload: JwtPayload = {
      sub: user.userId,
      name: user.name,
      phone: user.phone,
      roles: user.roles,
      shopIds: user.shopIds,
      ...(user.wxUserId ? { wxUserId: user.wxUserId } : {}),
      ...(user.scope ? { scope: user.scope } : {}),
      ...(user.staffId ? { staffId: user.staffId } : {}),
      ...(user.staffShopId ? { staffShopId: user.staffShopId } : {}),
    };
    return this.jwtService.signAsync(payload, {
      expiresIn: expiresIn ?? this.configService.get('jwt.expiresIn', { infer: true }),
    });
  }

  async getProfile(user: AuthUser): Promise<AuthUser & { shops: unknown[] }> {
    const shops = await this.listShops(user);
    return { ...user, shops };
  }

  private async listShops(user: AuthUser): Promise<unknown[]> {
    if (!user.shopIds.length) {
      return [];
    }
    const ids = user.shopIds.map((id) => Number(id)).filter(Number.isFinite);
    if (!ids.length) {
      return [];
    }
    const rows = await this.db.query<{ id: number; name: string; city: string; address: string }>(
      `SELECT id, name, city, address FROM shop WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'ACTIVE' ORDER BY id`,
      ids,
    );
    return rows.map((row) => ({
      id: String(row.id),
      name: row.name,
      city: row.city,
      address: row.address,
    }));
  }

  private async resolveStaff(phone: string): Promise<AuthUser> {
    const account = await this.db.queryOne<AccountRow>(
      `SELECT id, phone, nickname, account_type AS accountType
         FROM user_account WHERE phone = ? AND account_type = 'STAFF' AND status = 'ACTIVE'`,
      [phone],
    );

    if (!account) {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHORIZED,
        message: '该手机号未开通门店账号，请使用演示账号 13800000000 登录',
      });
    }

    const members = await this.db.query<MemberRow>(
      `SELECT sm.shop_id AS shopId, sm.role_code AS roleCode
         FROM shop_member sm
         JOIN shop s ON s.id = sm.shop_id AND s.status = 'ACTIVE'
        WHERE sm.user_id = ? AND sm.status = 'ACTIVE'`,
      [account.id],
    );

    if (!members.length) {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHORIZED,
        message: '该账号未绑定任何门店，请联系店长开通权限',
      });
    }

    return {
      userId: String(account.id),
      name: account.nickname ?? phone,
      phone: account.phone,
      roles: [...new Set(members.map((item) => item.roleCode))] as Role[],
      shopIds: [...new Set(members.map((item) => String(item.shopId)))],
    };
  }

  /** 小程序登录占位：真实微信 code2session 接入后，替换 MiniService 中的调用即可 */
  async loginMockPlayer(phone: string): Promise<LoginResult> {
    this.assertMockLoginAllowed();
    const mockCode = this.configService.get('auth.mockCode', { infer: true });
    return this.login({ phone, code: mockCode, accountType: 'PLAYER' });
  }

  private isProduction(): boolean {
    return this.configService.get('nodeEnv', { infer: true }) === 'production';
  }

  private assertMockLoginAllowed(): void {
    if (this.isProduction()) {
      throw new ServiceUnavailableException({
        code: ErrorCode.NOT_IMPLEMENTED,
        message: '真实微信登录尚未接入，生产环境已禁用占位登录',
      });
    }
  }

  private async resolvePlayer(phone: string): Promise<AuthUser> {
    const existing = await this.db.queryOne<AccountRow>(
      `SELECT id, phone, nickname, account_type AS accountType
         FROM user_account WHERE phone = ? AND status = 'ACTIVE'`,
      [phone],
    );

    if (existing && existing.accountType !== 'PLAYER') {
      throw new ConflictException({
        code: ErrorCode.CONFLICT,
        message: '该手机号已开通门店员工账号，请切换为「门店员工」登录',
      });
    }

    let account = existing;
    if (!account) {
      const nickname = `玩家${phone.slice(-4)}`;
      const result = await this.db.execute(
        `INSERT INTO user_account (phone, nickname, account_type) VALUES (?, ?, 'PLAYER')`,
        [phone, nickname],
      );
      account = { id: result.insertId, phone, nickname, accountType: 'PLAYER' };
    }

    return {
      userId: String(account.id),
      name: account.nickname ?? `玩家${phone.slice(-4)}`,
      phone: account.phone,
      roles: [Role.PLAYER],
      shopIds: [],
      scope: 'player',
    };
  }
}
