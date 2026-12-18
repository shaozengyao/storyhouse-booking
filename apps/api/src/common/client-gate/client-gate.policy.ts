import { isClientVersionBelow, normalizeClientVersion } from './client-version';

export type ClientPlatform = 'mini' | 'staff';

/** 小程序/员工端统一携带的客户端标识头（门店端与平台端不参与门禁）。 */
export const CLIENT_PLATFORM_HEADER = 'x-client-platform';
export const CLIENT_VERSION_HEADER = 'x-client-version';

/**
 * 版本门禁判定（纯函数，便于单测与口径复核）：
 * - 最低版本未配置 → 门禁关闭，全部放行；
 * - 版本达标 → 放行；
 * - 白名单 → 放行（由调用方写审计）；
 * - 员工分包 → 不提供只读降级，直接拦截；
 * - 玩家端灰度只读 → GET 放行，写请求拦截并给原因；未开只读则整体拦截。
 */
export type ClientGateKind =
  | 'DISABLED'
  | 'VERSION_OK'
  | 'WHITELIST'
  | 'READONLY_READ'
  | 'READONLY_BLOCKED'
  | 'VERSION_BLOCKED';

export interface ClientGateDecision {
  allowed: boolean;
  kind: ClientGateKind;
  /** 本次请求是否处于灰度只读模式（仅玩家端、仅低于最低版本时可能为 true） */
  readOnly: boolean;
  /** 是否需要跳强制更新页（整体拦截） */
  blocked: boolean;
  effectiveVersion: string;
  minSupportedVersion: string;
}

export interface ClientGateInput {
  platform: ClientPlatform;
  clientVersion: string | null | undefined;
  minSupportedVersion: string;
  readOnlyMode: boolean;
  whitelisted: boolean;
  method: string;
}

export function decideClientGate(input: ClientGateInput): ClientGateDecision {
  const effectiveVersion = normalizeClientVersion(input.clientVersion);
  const minSupportedVersion = input.minSupportedVersion.trim();
  const base = {
    effectiveVersion,
    minSupportedVersion,
  };

  if (!minSupportedVersion) {
    return { ...base, allowed: true, kind: 'DISABLED', readOnly: false, blocked: false };
  }

  if (!isClientVersionBelow(effectiveVersion, minSupportedVersion)) {
    return { ...base, allowed: true, kind: 'VERSION_OK', readOnly: false, blocked: false };
  }

  if (input.whitelisted) {
    return { ...base, allowed: true, kind: 'WHITELIST', readOnly: false, blocked: false };
  }

  const method = input.method.toUpperCase();
  const isRead = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  if (input.platform === 'mini' && input.readOnlyMode) {
    if (isRead) {
      return { ...base, allowed: true, kind: 'READONLY_READ', readOnly: true, blocked: false };
    }
    return { ...base, allowed: false, kind: 'READONLY_BLOCKED', readOnly: true, blocked: false };
  }

  return { ...base, allowed: false, kind: 'VERSION_BLOCKED', readOnly: false, blocked: true };
}

/** 从请求头/路径判断客户端归属；无法识别（门店端、平台端、第三方）时不参与门禁。 */
export function resolveClientPlatform(
  headerValue: string | undefined,
  path: string,
  apiPrefix: string,
): ClientPlatform | null {
  const normalized = String(headerValue ?? '').trim().toLowerCase();
  if (normalized === 'mini' || normalized === 'staff') {
    return normalized;
  }

  const prefix = `/${apiPrefix.replace(/^\/+|\/+$/g, '')}`;
  const staffPrefixes = [`${prefix}/staff`, `${prefix}/mini/staff`];
  if (staffPrefixes.some((item) => path === item || path.startsWith(`${item}/`))) {
    return 'staff';
  }

  const miniPrefixes = [`${prefix}/mini`, `${prefix}/orders`, `${prefix}/payments`];
  if (miniPrefixes.some((item) => path === item || path.startsWith(`${item}/`))) {
    return 'mini';
  }

  return null;
}

/** 门禁豁免：版本探测、登录、支付回调与公开图片（`<image>` 不带任何 Header）。 */
export function isClientGateExemptPath(path: string, apiPrefix: string): boolean {
  const prefix = `/${apiPrefix.replace(/^\/+|\/+$/g, '')}`;
  return (
    path === `${prefix}/mini/client-config` ||
    path === `${prefix}/mini/auth/login` ||
    path === `${prefix}/payments/callback` ||
    path === `${prefix}/media` ||
    path.startsWith(`${prefix}/media/`)
  );
}
