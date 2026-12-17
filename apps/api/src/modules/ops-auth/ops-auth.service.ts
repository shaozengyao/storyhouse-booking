import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare } from 'bcryptjs';
import type { AuthUser, JwtPayload } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { ErrorCode } from '../../common/enums/error-code.enum';
import type { PlatformRole } from '../../common/enums/platform-role';
import { Role } from '../../common/enums/role.enum';
import { maskPhone, nowLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { PlatformLoginDto } from './dto/platform-login.dto';

/** 平台令牌有效期固定 8h（brief §1.2；不做 refresh token） */
export const PLATFORM_TOKEN_TTL_SECONDS = 8 * 60 * 60;
const PASSWORD_EXPIRE_DAYS = 90;

export interface PlatformUser {
  opsUserId: string;
  name: string;
  phone: string;
  platformRole: PlatformRole;
  permissions: string[];
  lastLoginAt: string | null;
  passwordExpired: boolean;
}

export interface PlatformLoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: PlatformUser;
}

interface OpsUserRow {
  id: number;
  phone: string;
  name: string;
  passwordHash: string;
  roleCode: PlatformRole;
  status: string;
  lastLoginAt: string | Date | null;
  passwordChangedAt: string | Date | null;
}

interface PermissionRow {
  permissionCode: string;
  accessLevel: string;
}

/**
 * 平台运营认证（Q-B3-01 默认方案）：
 * - 复用 ops_user / ops_role / ops_role_permission，不新建 platform_account；
 * - JWT scope=platform，载荷含 opsUserId / roleCode / permissions；
 * - 与门店 /api/auth/login 完全分离，同一手机号不会串号。
 */
@Injectable()
export class OpsAuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async login(dto: PlatformLoginDto, ip: string | null): Promise<PlatformLoginResult> {
    const row = await this.db.queryOne<OpsUserRow>(
      `SELECT id, phone, name, password_hash AS passwordHash, role_code AS roleCode, status,
              last_login_at AS lastLoginAt, password_changed_at AS passwordChangedAt
         FROM ops_user
        WHERE phone = ?
        LIMIT 1`,
      [dto.phone],
    );

    if (!row) {
      await this.writeLoginAudit(null, dto.phone, 'FAILED', 'PHONE_NOT_FOUND', ip);
      throw invalidCredentials();
    }

    if (row.status !== 'ACTIVE') {
      await this.writeLoginAudit(row, dto.phone, 'FAILED', 'ACCOUNT_DISABLED', ip, 'OPS_LOGIN_DISABLED');
      throw invalidCredentials();
    }

    const matched = await compare(dto.password, row.passwordHash);
    if (!matched) {
      await this.writeLoginAudit(row, dto.phone, 'FAILED', 'PASSWORD_MISMATCH', ip);
      throw invalidCredentials();
    }

    const permissions = await this.loadPermissions(row.roleCode);
    await this.db.execute('UPDATE ops_user SET last_login_at = ? WHERE id = ?', [
      nowLocal(),
      row.id,
    ]);

    const user: PlatformUser = {
      opsUserId: String(row.id),
      name: row.name,
      phone: row.phone,
      platformRole: row.roleCode,
      permissions,
      lastLoginAt: toIso(row.lastLoginAt),
      passwordExpired: isPasswordExpired(row.passwordChangedAt),
    };

    const accessToken = await this.signPlatformToken(user);
    await this.writeLoginAudit(row, dto.phone, 'SUCCESS', null, ip);

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: PLATFORM_TOKEN_TTL_SECONDS,
      user,
    };
  }

  /** /ops/auth/me：以库内当前状态为准，停用后立即失效 */
  async me(user: AuthUser): Promise<PlatformUser> {
    const row = await this.db.queryOne<OpsUserRow>(
      `SELECT id, phone, name, password_hash AS passwordHash, role_code AS roleCode, status,
              last_login_at AS lastLoginAt, password_changed_at AS passwordChangedAt
         FROM ops_user
        WHERE id = ?
        LIMIT 1`,
      [Number(user.opsUserId ?? user.userId)],
    );

    if (!row || row.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHORIZED,
        message: '平台账号已停用或不存在，请重新登录',
      });
    }

    return {
      opsUserId: String(row.id),
      name: row.name,
      phone: row.phone,
      platformRole: row.roleCode,
      permissions: await this.loadPermissions(row.roleCode),
      lastLoginAt: toIso(row.lastLoginAt),
      passwordExpired: isPasswordExpired(row.passwordChangedAt),
    };
  }

  private async loadPermissions(roleCode: string): Promise<string[]> {
    const rows = await this.db.query<PermissionRow>(
      `SELECT permission_code AS permissionCode, access_level AS accessLevel
         FROM ops_role_permission
        WHERE role_code = ?
        ORDER BY permission_code`,
      [roleCode],
    );
    return rows.map((item) => item.permissionCode);
  }

  private async signPlatformToken(user: PlatformUser): Promise<string> {
    const payload: JwtPayload = {
      sub: user.opsUserId,
      name: user.name,
      phone: user.phone,
      // 与门店角色同一字段，便于 RolesGuard 复用；平台角色码与门店角色不重名
      roles: [user.platformRole as unknown as Role],
      shopIds: [],
      scope: 'platform',
      opsUserId: user.opsUserId,
      platformRole: user.platformRole,
      roleCode: user.platformRole,
      permissions: user.permissions,
    };
    return this.jwtService.signAsync(payload, { expiresIn: PLATFORM_TOKEN_TTL_SECONDS });
  }

  private async writeLoginAudit(
    row: OpsUserRow | null,
    phone: string,
    result: 'SUCCESS' | 'FAILED',
    reasonCode: string | null,
    ip: string | null,
    action = 'OPS_LOGIN_FAILED',
  ): Promise<void> {
    const operatorId = Number(row?.id ?? 0);
    await this.audit.write({
      actor: row
        ? {
            userId: String(row.id),
            name: row.name,
            phone: row.phone,
            roles: [row.roleCode as unknown as Role],
            shopIds: [],
            scope: 'platform',
            opsUserId: String(row.id),
            platformRole: row.roleCode,
          }
        : null,
      action: result === 'SUCCESS' ? 'OPS_LOGIN_SUCCESS' : action,
      objectType: 'ops.account',
      objectId: operatorId,
      reason: reasonCode,
      appSource: 'OPS',
      ip,
      after: {
        operator_type: 'OPS_USER',
        operator_id: operatorId,
        role_code: row?.roleCode ?? null,
        phone_masked: maskPhone(phone),
        result,
        reason: reasonCode,
      },
    });
  }
}

function invalidCredentials(): UnauthorizedException {
  return new UnauthorizedException({
    code: ErrorCode.UNAUTHORIZED,
    message: '手机号或密码不正确',
  });
}

function isPasswordExpired(value: string | Date | null): boolean {
  if (!value) {
    return false;
  }
  const changedAt = value instanceof Date ? value : new Date(value.replace(' ', 'T'));
  if (Number.isNaN(changedAt.getTime())) {
    return false;
  }
  return Date.now() - changedAt.getTime() > PASSWORD_EXPIRE_DAYS * 24 * 60 * 60 * 1000;
}
