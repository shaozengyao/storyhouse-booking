export type PlatformRole =
  | 'PLATFORM_ADMIN'
  | 'PLATFORM_OPS'
  | 'CONTENT_REVIEWER'
  | 'PLATFORM_CS'
  | 'PLATFORM_FINANCE';

export const PLATFORM_ROLE_LABELS: Record<PlatformRole, string> = {
  PLATFORM_ADMIN: '平台超管',
  PLATFORM_OPS: '平台运营',
  CONTENT_REVIEWER: '内容审核',
  PLATFORM_CS: '平台客服',
  PLATFORM_FINANCE: '平台财务',
};

/** 与后端 GET /api/ops/auth/me 返回一致 */
export interface PlatformUser {
  opsUserId: string;
  name: string;
  phone: string;
  platformRole: PlatformRole;
  permissions: string[];
  lastLoginAt: string | null;
  passwordExpired: boolean;
}

export interface PlatformLoginPayload {
  phone: string;
  password: string;
}

export interface PlatformLoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: PlatformUser;
}

export interface PlatformTenant {
  id: string;
  tenantNo: string;
  code: string;
  name: string;
  status: string;
  shopCount: number;
}
