/**
 * 权限矩阵构建（生成与校验共用）。
 *
 * 数据来源：
 * - 端点：packages/contracts 登记（tag/成功码/错误码）+ 静态扫描的控制器装饰器；
 * - 平台角色权限码：db-v2/seed.sql 的 ops_role_permission（PLATFORM_ADMIN 由 SELECT 全量授予）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPrincipals } from '../../dist/permissions/principals.js';
import { buildRow, matrixProblems } from '../../dist/permissions/matrix.js';
import { endpoints, operations } from '../../dist/index.js';
import { scanRoutes } from '../scan-routes.mjs';

/** 矩阵覆盖的平台角色（平台三角色；只读由 access_level 表达） */
const MATRIX_PLATFORM_ROLES = ['PLATFORM_ADMIN', 'PLATFORM_OPS', 'PLATFORM_FINANCE'];

/** 从 db-v2/seed.sql 解析 ops_role_permission → 角色权限码集合 */
export function parsePlatformPermissions(seedSql) {
  const opsCodes = new Set([...seedSql.matchAll(/'((?:ops)\.[a-z_.]+)'/g)].map((m) => m[1]));
  const granted = {};
  for (const role of MATRIX_PLATFORM_ROLES) granted[role] = new Set();
  // PLATFORM_ADMIN：seed 用 SELECT 把 sys_permission 中 module LIKE 'ops%' 的全部授予
  for (const code of opsCodes) granted.PLATFORM_ADMIN.add(code);
  const rowRe = /\('(PLATFORM_[A-Z_]+|CONTENT_REVIEWER)','(ops\.[a-z_.]+)'/g;
  let m;
  while ((m = rowRe.exec(seedSql))) {
    if (granted[m[1]]) granted[m[1]].add(m[2]);
  }
  return Object.fromEntries(
    Object.entries(granted).map(([role, codes]) => [role, [...codes].sort()]),
  );
}

/** 矩阵产物路径（生成与校验共用） */
export function permissionArtifactPaths(repoRoot) {
  return {
    json: join(repoRoot, 'packages', 'contracts', 'generated', 'permission-matrix.json'),
    markdown: join(repoRoot, 'docs', 'b3-3b-permission-matrix.md'),
  };
}

/** 端点登记索引：`METHOD /api/path` → 契约元数据 */
function operationIndex() {
  const map = new Map();
  for (const op of operations) {
    map.set(`${op.method} ${op.path}`, op.endpoint);
  }
  return map;
}

/**
 * 构建矩阵（未落盘）。
 * @param {string} repoRoot 仓库根目录
 */
export function buildMatrix(repoRoot) {
  const seedSql = readFileSync(join(repoRoot, 'db-v2', 'seed.sql'), 'utf8');
  const platformPermissions = parsePlatformPermissions(seedSql);
  const principals = buildPrincipals(platformPermissions);

  const ops = operationIndex();
  const routes = scanRoutes(repoRoot);
  const rows = routes.map((route) => {
    const endpoint = ops.get(`${route.httpMethod} ${route.path}`);
    if (!endpoint) {
      throw new Error(`端点未在契约登记：${route.httpMethod} ${route.path}`);
    }
    return buildRow(
      {
        method: route.httpMethod,
        path: route.path,
        isPublic: route.isPublic,
        roles: route.roles,
        permissions: route.permissions,
        staffFeature: route.staffFeature,
        allowPlayerInStaff: route.allowPlayerInStaff,
        signatureProtected: route.signatureProtected,
        successStatus: route.httpCode,
        errorStatuses: endpoint.errors.map((error) => error.status),
      },
      {
        tag: endpoint.tag,
        controller: route.controllerClass,
        handler: route.handler,
        source: route.file,
      },
      principals,
    );
  });

  const problems = matrixProblems(rows, principals);
  if (problems.length) {
    throw new Error(`权限矩阵自检失败：\n${problems.join('\n')}`);
  }

  const cells = rows.reduce((sum, row) => sum + Object.keys(row.cells).length, 0);
  const statusCounts = {};
  for (const row of rows) {
    for (const status of Object.values(row.cells)) {
      statusCounts[status] = (statusCounts[status] ?? 0) + 1;
    }
  }
  const modules = [...new Set(rows.map((row) => row.tag))].sort((a, b) => a.localeCompare(b, 'zh'));

  return {
    matrix: {
      version: 1,
      generatedBy: 'npm run permissions:generate',
      source: 'apps/api 控制器装饰器 + 全局守卫 + db-v2/seed.sql（ops_role_permission）',
      assumptions: {
        staffNamespaceEnabled: true,
        staffNamespaceNote:
          'V1_STAFF_NAMESPACE_ENABLED=false 时 /api/staff/* 一律 404（StaffFeatureGuard），矩阵按开启登记',
        guardOrder: [
          'JwtAuthGuard',
          'PlatformScopeGuard',
          'RolesGuard',
          'PlatformPermissionGuard',
          'StaffScopeGuard',
          'StaffFeatureGuard（控制器级）',
        ],
        allowedCellNote:
          'ALLOWED 期望值为控制器成功码；业务层仍可能按数据范围拒绝，抽样只断言可确定的端点',
      },
      summary: {
        endpoints: rows.length,
        cells,
        modules: modules.length,
        byStatus: Object.fromEntries(
          Object.entries(statusCounts).sort((a, b) => Number(a[0]) - Number(b[0])),
        ),
        with422: rows.filter((row) => row.validation422).length,
      },
      principals: principals.map(({ key, label, scope, roles, permissions }) => ({
        key,
        label,
        scope,
        roles,
        permissions,
      })),
      rows,
    },
    principals,
    modules,
    endpointCount: endpoints.length,
  };
}

/** 矩阵 Markdown 文档（可直接给人看，也是交付物） */
export function renderMatrixMarkdown({ matrix, modules }) {
  const principals = matrix.principals;
  const symbol = (status) => String(status);
  const lines = [
    '# B3-3b 权限矩阵：角色 × 端点 × 期望状态码',
    '',
    '> 本文件由 `npm run permissions:generate` 生成，请勿手改；源为控制器装饰器 + 全局守卫 + `db-v2/seed.sql`。',
    '',
    '## 一、口径',
    '',
    '| 项 | 说明 |',
    '| --- | --- |',
    `| 端点 | ${matrix.summary.endpoints} 条（方法 + 路径，含多命名空间展开） |`,
    `| 身份 | ${principals.length} 类（未登录 + 9 类身份） |`,
    `| 单元格 | ${matrix.summary.cells} 个，覆盖率 100% |`,
    `| 模块 | ${modules.length} 个 |`,
    '',
    '身份口径：' +
      principals.map((p) => `${p.label}（${p.key}${p.roles.length ? ` / ${p.roles.join(',')}` : ''}）`).join('、'),
    '',
    '判定顺序与状态码：',
    '',
    '1. `@Public` → 放行（成功码，通常是 200/201）；',
    '2. 无令牌 → **401**；',
    '3. 平台令牌只能访问 `/api/ops/**`，其他令牌不能访问 `/api/ops/**`（过渡期 REGIONAL_OPS 保留 GET `shops/tenants/themes`）→ 违反即 **403**；',
    '4. `@Roles` 未命中 → **403**；',
    '5. 平台令牌缺 `@RequirePermission` 权限码 → **403**（权限码来源 `db-v2/seed.sql`）；',
    '6. 员工令牌（scope=staff）只能访问 `/api/staff/**`、`/api/mini/staff/**` → 其他 **403**；',
    '7. 员工命名空间内玩家令牌 → **403**（`@AllowPlayerInStaff` 的绑定接口除外）；',
    '8. `@Public` 但要求 HMAC 签名头的服务端回调（支付回调）→ 缺签名 **401**。',
    '',
    '`422` 列：契约登记了 422 且存在放行身份时标 ✅，表示业务校验失败可返回 422（具体身份见 JSON `validation422.principals`）。',
    '',
    '> 假设：`V1_STAFF_NAMESPACE_ENABLED=true`；关闭时 `/api/staff/*` 一律 404。',
    '',
    '## 二、状态码分布',
    '',
    '| 状态码 | 单元格数 |',
    '| --- | --- |',
    ...Object.entries(matrix.summary.byStatus).map(([status, count]) => `| ${status} | ${count} |`),
    '',
  ];

  for (const module of modules) {
    const rows = matrix.rows.filter((row) => row.tag === module);
    lines.push(`## ${module}（${rows.length} 条）`, '');
    lines.push(
      `| 端点 | ${principals.map((p) => p.label).join(' | ')} | 422 | @Roles / 权限码 |`,
    );
    lines.push(`| --- | ${principals.map(() => '---').join(' | ')} | --- | --- |`);
    for (const row of rows) {
      const roleNote = row.permissions.length
        ? row.permissions.join(',')
        : row.roles.length
          ? row.roles.join(',')
          : '登录即可';
      lines.push(
        `| \`${row.method} ${row.path}\` | ${principals
          .map((p) => symbol(row.cells[p.key]))
          .join(' | ')} | ${row.validation422 ? '✅' : '—'} | ${roleNote} |`,
      );
    }
    lines.push('');
  }

  lines.push(
    '## 三、机器可读产物',
    '',
    '- `packages/contracts/generated/permission-matrix.json`：供测试与门禁读取（每格状态码 + 原因）。',
    '- `npm run permissions:verify`：矩阵与源码漂移、缺行、抽样探针覆盖不足都会失败。',
    '',
  );
  return lines.join('\n');
}
