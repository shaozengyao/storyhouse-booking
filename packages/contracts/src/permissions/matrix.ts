/**
 * 权限矩阵推导：角色 × 端点 × 期望状态码。
 *
 * 口径：以现网全局守卫与控制器装饰器为准（不凭印象填写）——
 *   1. JwtAuthGuard        → 非 @Public 且无令牌 = 401；
 *   2. PlatformScopeGuard  → 平台令牌只能访问 /api/ops/**；门店/员工/玩家令牌不能访问 /api/ops/**，
 *                            过渡期 REGIONAL_OPS 仅保留 GET 只读面（shops/tenants/themes）；
 *   3. RolesGuard          → @Roles 未命中 = 403；
 *   4. PlatformPermissionGuard → 平台令牌缺 @RequirePermission 权限码 = 403；
 *   5. StaffScopeGuard     → 员工令牌（scope=staff）只能访问 /api/staff/** 与 /api/mini/staff/**；
 *   6. StaffFeatureGuard（控制器级）→ 员工命名空间内玩家令牌 = 403（@AllowPlayerInStaff 除外）。
 *
 * 放行时给出控制器的成功状态码（GET 200 / POST 201 / @HttpCode 覆盖），
 * 不代表业务层一定成功；抽样实跑只断言矩阵可确定的端点。
 */

/** 员工令牌可访问的命名空间（与 apps/api/src/common/guards/staff-scope.guard.ts 对齐） */
export const STAFF_NAMESPACE_PREFIXES = ['/api/staff', '/api/mini/staff'] as const;

/** 过渡期 REGIONAL_OPS 仍可访问的 /api/ops 只读面（与 platform-scope.guard.ts 对齐） */
export const OPS_READONLY_TRANSITION_PREFIXES = [
  '/api/ops/shops',
  '/api/ops/tenants',
  '/api/ops/themes',
] as const;

/** 身份域：anonymous 无令牌；legacy 门店端账号令牌（scope 为空）；platform 平台运营令牌 */
export type PrincipalScope = 'anonymous' | 'player' | 'staff' | 'legacy' | 'platform';

export interface MatrixPrincipal {
  key: string;
  label: string;
  scope: PrincipalScope;
  roles: readonly string[];
  permissions: readonly string[];
}

/** 期望值的来源（写入矩阵文档，便于人工复核） */
export type CellReason =
  | 'PUBLIC'
  | 'UNAUTHENTICATED'
  | 'SCOPE_DENIED'
  | 'ROLE_DENIED'
  | 'PERMISSION_DENIED'
  | 'STAFF_FEATURE_PLAYER'
  | 'SIGNATURE_REQUIRED'
  | 'ALLOWED';

export interface RouteRule {
  method: string;
  path: string;
  isPublic: boolean;
  /** @Roles 解析后的角色码（已展开 PLATFORM_ROLES / 文件内常量） */
  roles: readonly string[];
  /** @RequirePermission 解析后的权限码 */
  permissions: readonly string[];
  /** 控制器是否挂 @UseGuards(StaffFeatureGuard) */
  staffFeature: boolean;
  /** 绑定接口的 @AllowPlayerInStaff */
  allowPlayerInStaff: boolean;
  /** @Public 但要求 HMAC 签名头（支付回调），缺签名 401 */
  signatureProtected: boolean;
  /** 控制器成功状态码（GET 200 / POST 201 / @HttpCode） */
  successStatus: number;
  /** 契约登记的错误状态码 */
  errorStatuses: readonly number[];
}

export interface MatrixCell {
  status: number;
  reason: CellReason;
}

function isOpsPath(path: string): boolean {
  return path === '/api/ops' || path.startsWith('/api/ops/');
}

function inNamespace(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** 单个「端点 × 身份」的期望状态码 */
export function deriveCell(route: RouteRule, principal: MatrixPrincipal): MatrixCell {
  if (route.isPublic) {
    // 支付回调等对外接口在 @Public 之上要求 HMAC 签名，缺失即 401（服务层校验）
    if (route.signatureProtected) {
      return { status: 401, reason: 'SIGNATURE_REQUIRED' };
    }
    return { status: route.successStatus, reason: 'PUBLIC' };
  }

  if (principal.scope === 'anonymous') {
    return { status: 401, reason: 'UNAUTHENTICATED' };
  }

  const opsPath = isOpsPath(route.path);
  if (principal.scope === 'platform') {
    if (!opsPath) {
      return { status: 403, reason: 'SCOPE_DENIED' };
    }
  } else if (opsPath) {
    const transition =
      route.method === 'GET' && inNamespace(route.path, OPS_READONLY_TRANSITION_PREFIXES);
    if (!transition) {
      return { status: 403, reason: 'SCOPE_DENIED' };
    }
  }

  if (route.roles.length && !route.roles.some((role) => principal.roles.includes(role))) {
    return { status: 403, reason: 'ROLE_DENIED' };
  }

  if (
    principal.scope === 'platform' &&
    route.permissions.length &&
    !route.permissions.some((code) => principal.permissions.includes(code))
  ) {
    return { status: 403, reason: 'PERMISSION_DENIED' };
  }

  if (principal.scope === 'staff' && !inNamespace(route.path, STAFF_NAMESPACE_PREFIXES)) {
    return { status: 403, reason: 'SCOPE_DENIED' };
  }

  if (route.staffFeature && principal.scope === 'player' && !route.allowPlayerInStaff) {
    return { status: 403, reason: 'STAFF_FEATURE_PLAYER' };
  }

  return { status: route.successStatus, reason: 'ALLOWED' };
}

/** 422 期望：契约登记了 422 且存在放行身份时，业务校验失败可返回 422 */
export function validationExpectation(
  route: RouteRule,
  principals: readonly MatrixPrincipal[],
): { status: 422; principals: string[] } | null {
  if (!route.errorStatuses.includes(422)) return null;
  const allowed = principals
    .filter((principal) => principal.scope !== 'anonymous')
    .filter((principal) => deriveCell(route, principal).reason === 'ALLOWED')
    .map((principal) => principal.key);
  return allowed.length ? { status: 422, principals: allowed } : null;
}

export interface MatrixRow {
  method: string;
  path: string;
  tag: string;
  controller: string;
  handler: string;
  source: string;
  public: boolean;
  roles: string[];
  permissions: string[];
  staffFeature: boolean;
  allowPlayerInStaff: boolean;
  signatureProtected: boolean;
  successStatus: number;
  cells: Record<string, number>;
  reasons: Record<string, CellReason>;
  validation422: { status: 422; principals: string[] } | null;
}

/** 生成一行矩阵（端点 × 全部身份） */
export function buildRow(
  route: RouteRule,
  meta: Pick<MatrixRow, 'tag' | 'controller' | 'handler' | 'source'>,
  principals: readonly MatrixPrincipal[],
): MatrixRow {
  const cells: Record<string, number> = {};
  const reasons: Record<string, CellReason> = {};
  for (const principal of principals) {
    const cell = deriveCell(route, principal);
    cells[principal.key] = cell.status;
    reasons[principal.key] = cell.reason;
  }
  return {
    method: route.method,
    path: route.path,
    tag: meta.tag,
    controller: meta.controller,
    handler: meta.handler,
    source: meta.source,
    public: route.isPublic,
    roles: [...route.roles],
    permissions: [...route.permissions],
    staffFeature: route.staffFeature,
    allowPlayerInStaff: route.allowPlayerInStaff,
    signatureProtected: route.signatureProtected,
    successStatus: route.successStatus,
    cells,
    reasons,
    validation422: validationExpectation(route, principals),
  };
}

/** 矩阵完整性自检：每行每个身份都必须有数值期望值 */
export function matrixProblems(
  rows: readonly MatrixRow[],
  principals: readonly MatrixPrincipal[],
): string[] {
  const problems: string[] = [];
  if (!rows.length) problems.push('矩阵没有任何端点行');
  for (const row of rows) {
    for (const principal of principals) {
      const status = row.cells[principal.key];
      if (typeof status !== 'number') {
        problems.push(`${row.method} ${row.path}：缺少身份 ${principal.key} 的期望状态码`);
      }
    }
    if (row.roles.some((role) => role.startsWith('...'))) {
      problems.push(`${row.method} ${row.path}：@Roles 存在未解析的角色常量（${row.roles.join(', ')}）`);
    }
  }
  return problems;
}
