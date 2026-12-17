/**
 * 权限矩阵门禁（CI 与本地共用）。
 *
 * 失败条件：
 * 1. 新增端点缺矩阵行（生成物未重新生成）；
 * 2. 矩阵与源不一致（控制器装饰器/守卫/seed 权限码变化后未重新生成）；
 * 3. 任一端点 × 身份缺期望值；
 * 4. 守卫口径与矩阵常量不一致（防止矩阵抄错守卫）；
 * 5. 实跑抽样探针缺失：每模块 <3 条端点、探针期望值与矩阵不一致、探针端点不存在。
 *
 * 用法：npm run permissions:verify
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildMatrix, permissionArtifactPaths } from './lib/permission-matrix.mjs';
import { scanRoutes } from './scan-routes.mjs';
import {
  OPS_READONLY_TRANSITION_PREFIXES,
  STAFF_NAMESPACE_PREFIXES,
} from '../dist/permissions/matrix.js';

const repoRoot = join(import.meta.dirname, '..', '..', '..');

const failures = [];
const fail = (section, items) => {
  if (items.length) failures.push({ section, items });
};

/** 递归比较两个 JSON，返回差异路径（最多 40 条） */
function deepDiff(expected, actual, path = '', out = []) {
  if (out.length >= 40) return out;
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      out.push(`${path}：类型不一致（期望 ${Array.isArray(expected) ? 'array' : typeof expected}）`);
      return out;
    }
    if (expected.length !== actual.length) {
      out.push(`${path}：长度不一致（期望 ${expected.length}，实际 ${actual.length}）`);
    }
    for (let i = 0; i < Math.min(expected.length, actual.length); i++) {
      deepDiff(expected[i], actual[i], `${path}[${i}]`, out);
    }
    return out;
  }
  if (expected && actual && typeof expected === 'object' && typeof actual === 'object') {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      if (!(key in expected)) {
        out.push(`${path}.${key}：矩阵多出该字段`);
      } else if (!(key in actual)) {
        out.push(`${path}.${key}：矩阵缺少该字段（手工删除或未重新生成）`);
      } else {
        deepDiff(expected[key], actual[key], `${path}.${key}`, out);
      }
      if (out.length >= 40) break;
    }
    return out;
  }
  if (expected !== actual) {
    out.push(`${path}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
  return out;
}

const { matrix, modules } = buildMatrix(repoRoot);
const paths = permissionArtifactPaths(repoRoot);

// 1. 生成物存在
let committedMatrix = matrix;
if (!existsSync(paths.json)) {
  failures.push({ section: '矩阵文件缺失', items: ['先执行 npm run permissions:generate'] });
} else {
  committedMatrix = JSON.parse(readFileSync(paths.json, 'utf8'));
  const diffs = deepDiff(matrix, committedMatrix);
  fail('矩阵与源码不一致（先执行 npm run permissions:generate）', diffs);
}

// 2. 端点覆盖 + 单元格完整
const scannedKeys = new Set(
  scanRoutes(repoRoot).map((route) => `${route.httpMethod} ${route.path}`),
);
const matrixKeys = new Set(
  committedMatrix.rows.map((row) => `${row.method} ${row.path}`),
);
fail(
  '新增端点缺矩阵行（源码有、矩阵无）',
  [...scannedKeys].filter((key) => !matrixKeys.has(key)).sort(),
);
fail(
  '矩阵多出源码已无的端点（先生成再删代码，或手工改过矩阵）',
  [...matrixKeys].filter((key) => !scannedKeys.has(key)).sort(),
);
const duplicates = committedMatrix.rows
  .map((row) => `${row.method} ${row.path}`)
  .filter((key, index, list) => list.indexOf(key) !== index);
fail('矩阵存在重复端点行', [...new Set(duplicates)]);
const emptyCells = [];
for (const row of committedMatrix.rows) {
  for (const principal of matrix.principals) {
    if (typeof row.cells[principal.key] !== 'number') {
      emptyCells.push(`${row.method} ${row.path} × ${principal.key}`);
    }
  }
}
fail('矩阵缺少期望状态码', emptyCells);

// 3. 守卫口径一致性（矩阵常量必须能在现网守卫源码中找到）
const platformGuard = readFileSync(
  join(repoRoot, 'apps/api/src/common/guards/platform-scope.guard.ts'),
  'utf8',
);
const staffGuard = readFileSync(join(repoRoot, 'apps/api/src/common/guards/staff-scope.guard.ts'), 'utf8');
fail(
  '平台域过渡白名单与 platform-scope.guard.ts 不一致',
  OPS_READONLY_TRANSITION_PREFIXES.filter((prefix) => !platformGuard.includes(`'${prefix}'`)),
);
fail(
  '平台域过渡白名单未限定 GET',
  platformGuard.includes("method !== 'GET'") ? [] : ['platform-scope.guard.ts 不再限定 GET，矩阵需重算'],
);
fail(
  '员工命名空间与 staff-scope.guard.ts 不一致',
  STAFF_NAMESPACE_PREFIXES.filter((prefix) => !staffGuard.includes(`'${prefix}'`)),
);

const appModule = readFileSync(join(repoRoot, 'apps/api/src/app.module.ts'), 'utf8');
const guardOrder = [
  'JwtAuthGuard',
  'PlatformScopeGuard',
  'RolesGuard',
  'PlatformPermissionGuard',
  'StaffScopeGuard',
];
const positions = guardOrder.map((name) => appModule.indexOf(`useClass: ${name}`));
fail(
  '全局守卫顺序与矩阵假设不一致',
  positions.some((position) => position < 0) ? ['app.module.ts 缺少矩阵假设的全局守卫'] : [],
);
fail(
  '全局守卫顺序与矩阵假设不一致',
  positions.every((position) => position >= 0) &&
  positions.some((position, index) => index > 0 && position < positions[index - 1])
    ? [`实际顺序与 ${guardOrder.join(' → ')} 不同`]
    : [],
);

// 4. 实跑抽样探针
const probesPath = join(repoRoot, 'apps/api/test/support/b33b-probes.json');
if (!existsSync(probesPath)) {
  failures.push({ section: '抽样探针缺失', items: [probesPath] });
} else {
  const probes = JSON.parse(readFileSync(probesPath, 'utf8'));
  const rowsByKey = new Map(matrix.rows.map((row) => [`${row.method} ${row.path}`, row]));
  const principalKeys = new Set(matrix.principals.map((principal) => principal.key));
  const moduleTags = new Set(matrix.rows.map((row) => row.tag));
  const seenIds = new Set();
  const probeProblems = [];

  for (const probe of probes) {
    const key = `${probe.method} ${probe.path}`;
    if (seenIds.has(probe.id)) probeProblems.push(`探针 id 重复：${probe.id}`);
    seenIds.add(probe.id);
    if (!moduleTags.has(probe.module)) probeProblems.push(`${probe.id}：未知模块 ${probe.module}`);
    if (!principalKeys.has(probe.principal)) {
      probeProblems.push(`${probe.id}：未知身份 ${probe.principal}`);
    }
    const row = rowsByKey.get(key);
    if (!row) {
      probeProblems.push(`${probe.id}：端点不在矩阵中 ${key}`);
      continue;
    }
    if (row.tag !== probe.module) {
      probeProblems.push(`${probe.id}：探针模块 ${probe.module} 与矩阵 ${row.tag} 不一致`);
    }
    if (probe.validation) {
      // 422 探针：断言「业务校验失败」而非守卫放行码，必须在矩阵 422 身份集合内
      if (probe.expect !== 422) {
        probeProblems.push(`${probe.id}：validation 探针期望值必须为 422`);
      }
      if (!row.validation422?.principals.includes(probe.principal)) {
        probeProblems.push(
          `${probe.id}：${probe.principal} 不在 ${key} 的 422 身份集合内（矩阵未登记可返回 422）`,
        );
      }
      continue;
    }
    const expected = row.cells[probe.principal];
    if (probe.expect !== expected) {
      probeProblems.push(
        `${probe.id}：期望 ${probe.expect}，矩阵对 ${probe.principal} 登记为 ${expected}（${key}）`,
      );
    }
  }
  fail('抽样探针与矩阵不一致', probeProblems);

  const missingModules = [];
  for (const module of modules) {
    const moduleRows = matrix.rows.filter((row) => row.tag === module);
    const moduleProbes = probes.filter((probe) => probe.module === module);
    const distinct = new Set(moduleProbes.map((probe) => `${probe.method} ${probe.path}`));
    const required = Math.min(3, moduleRows.length);
    if (distinct.size < required) {
      missingModules.push(`${module}：需 ≥${required} 个端点，实际 ${distinct.size}`);
    }
  }
  fail('每模块实跑抽样端点不足', missingModules);
  fail(
    '抽样未覆盖 401/403/2xx/422 四类期望',
    ['401', '403', '200/201/202', '422'].filter(
      (kind) =>
        !probes.some((probe) =>
          kind === '200/201/202'
            ? [200, 201, 202].includes(probe.expect)
            : probe.expect === Number(kind),
        ),
    ).map((kind) => `缺少期望 ${kind} 的探针`),
  );
}

// 5. 汇总
console.log(
  `矩阵：端点 ${matrix.summary.endpoints} / 身份 ${matrix.principals.length} / 单元格 ${matrix.summary.cells} / 模块 ${matrix.summary.modules}`,
);
console.log(`状态码分布：${JSON.stringify(matrix.summary.byStatus)}`);

if (failures.length) {
  console.error('\n✗ 权限矩阵校验失败：');
  for (const failure of failures) {
    console.error(`  ✗ ${failure.section}（${failure.items.length}）`);
    for (const item of failure.items.slice(0, 20)) console.error(`      - ${item}`);
    if (failure.items.length > 20) console.error(`      … 其余 ${failure.items.length - 20} 条省略`);
  }
  process.exit(1);
}

console.log('✓ 权限矩阵校验通过：端点全覆盖、生成物与源一致、抽样探针每模块 ≥3 且期望值一致');
