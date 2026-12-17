import type { AppSource } from '../utils/app-source';

/**
 * 守卫在抛 401/403 前把「专项留痕意图」挂到请求上，
 * 由 AllExceptionsFilter 统一写一条审计，避免守卫与过滤器各写一条造成放大。
 * 专项动作码（如 OPS_SCOPE_DENIED / OPS_PERMISSION_DENIED）保持不变。
 */
export interface DeniedAuditIntent {
  action: string;
  objectType: string;
  objectId: number | string;
  reason: string;
  appSource?: AppSource;
  after?: Record<string, unknown>;
}

export interface DeniedAuditRequest {
  deniedAudit?: DeniedAuditIntent;
}
