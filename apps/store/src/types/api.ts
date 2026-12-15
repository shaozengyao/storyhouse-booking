export interface ApiResponse<T> {
  code: number;
  message: string;
  data: T | null;
  traceId: string | null;
}

/** 与后端 Role 枚举保持一致 */
export type Role =
  | 'PLAYER'
  | 'SHOP_MANAGER'
  | 'FRONT_DESK'
  | 'DM'
  | 'NPC'
  | 'VENUE'
  | 'FINANCE'
  | 'REGIONAL_OPS'
  | 'WRITER';

export const ROLE_LABELS: Record<Role, string> = {
  PLAYER: '玩家',
  SHOP_MANAGER: '店长',
  FRONT_DESK: '前台',
  DM: 'DM',
  NPC: 'NPC',
  VENUE: '场地',
  FINANCE: '财务',
  REGIONAL_OPS: '区域运营',
  WRITER: '内容',
};

export interface AuthUser {
  userId: string;
  name: string;
  phone: string;
  roles: Role[];
  shopIds: string[];
}

export interface LoginPayload {
  phone: string;
  code: string;
  accountType?: 'STAFF' | 'PLAYER';
}

export interface LoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: AuthUser;
}

export interface HealthResult {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  env: string;
  uptimeSec: number;
  time: string;
  db: {
    status: 'up' | 'down' | 'skipped';
    latencyMs: number;
    message?: string;
  };
}
