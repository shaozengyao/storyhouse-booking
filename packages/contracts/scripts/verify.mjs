/**
 * 契约校验（CI 与本地共用）。
 *
 * 失败条件：
 * 1. 登记自检（重复路径、路径参数未声明、错误码映射不符等）；
 * 2. 现网端点未登记 / 登记了源码已不存在的端点；
 * 3. 查询参数、路径参数、请求体与控制器签名不一致；
 * 4. 控制器 @Body DTO 在 packages/contracts 中没有对应 schema；
 * 5. 契约错误码与 apps/api 的 ErrorCode 枚举不一致；
 * 6. 入库生成物与登记源不一致（手工改生成物会被拒绝并给出差异路径）。
 *
 * 用法：npm run verify -w @storyhouse/contracts
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ERROR_CODES,
  diffEndpointDetails,
  diffJson,
  diffRoutes,
  diffText,
  endpoints,
  operations,
  parseErrorCodeEnum,
  validationProblems,
} from '../dist/index.js';
import * as bodies from '../dist/schemas/bodies.js';
import { artifactPaths, buildArtifacts } from './lib/artifacts.mjs';
import { scanRoutes } from './scan-routes.mjs';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(pkgRoot, '..', '..');

const failures = [];
const notes = [];
const fail = (section, items) => {
  if (items.length) failures.push({ section, items });
};

// 1. 登记自检
fail('登记自检', validationProblems);

// 2. 源码端点 vs 登记端点
const scanned = scanRoutes(repoRoot);
const { missing, extra } = diffRoutes(scanned, operations);
fail('未登记端点（源码有、契约无）', missing);
fail('过期登记（契约有、源码无）', extra);

// 3. 端点细节
fail('端点细节与实现不一致', diffEndpointDetails(scanned, operations));

// 4. 请求体 schema 覆盖
const schemaExports = new Set(Object.keys(bodies));
const bodyTypes = [
  ...new Set(scanned.map((route) => route.bodyType).filter(Boolean).filter((type) => type !== '<inline>')),
];
const bodyMissing = bodyTypes
  .map((type) => type.replace(/\[\]$/, ''))
  .filter((type) => !schemaExports.has(`${type}Schema`));
fail('请求体 DTO 缺少 schema', bodyMissing);

// 5. 错误码唯一来源对齐
const errorCodeFile = join(repoRoot, 'apps/api/src/common/enums/error-code.enum.ts');
if (!existsSync(errorCodeFile)) {
  fail('错误码对齐', [`未找到 ${errorCodeFile}`]);
} else {
  const apiCodes = parseErrorCodeEnum(readFileSync(errorCodeFile, 'utf8'));
  const diffs = [];
  for (const [name, code] of Object.entries(apiCodes)) {
    if (ERROR_CODES[name] !== code) {
      diffs.push(`apps/api 的 ${name}=${code}，契约登记为 ${ERROR_CODES[name] ?? '<缺失>'}`);
    }
  }
  for (const name of Object.keys(ERROR_CODES)) {
    if (!(name in apiCodes)) diffs.push(`契约多出 ${name}（apps/api 无此枚举）`);
  }
  fail('错误码与 apps/api 不一致', diffs);
}

// 6. 生成物 = 源
const artifacts = buildArtifacts(operations);
const openapiPath = join(pkgRoot, artifactPaths.openapi);
const typesPath = join(pkgRoot, artifactPaths.types);
if (!existsSync(openapiPath)) {
  fail('生成物缺失', [`${artifactPaths.openapi} 未入库`]);
} else {
  const actual = JSON.parse(readFileSync(openapiPath, 'utf8'));
  fail('生成物与源不一致', diffJson(JSON.parse(artifacts.openapi), actual, 'openapi'));
}
if (!existsSync(typesPath)) {
  fail('生成物缺失', [`${artifactPaths.types} 未入库`]);
} else {
  fail('生成物与源不一致', diffText(artifacts.types, readFileSync(typesPath, 'utf8'), artifactPaths.types));
}

const routeCount = endpoints.reduce((sum, endpoint) => sum + endpoint.paths.length, 0);
notes.push(`登记端点 ${endpoints.length} 个 / 展开路由 ${routeCount} 条 / 源码扫描 ${scanned.length} 条`);
notes.push(`请求体 DTO ${bodyTypes.length} 类全部有 schema`);

if (failures.length) {
  console.error('\n契约校验失败：\n');
  for (const { section, items } of failures) {
    console.error(`✗ ${section}（${items.length}）`);
    for (const item of items.slice(0, 50)) console.error(`    - ${item}`);
    if (items.length > 50) console.error(`    ... 其余 ${items.length - 50} 条省略`);
    console.error('');
  }
  console.error('修复方式：改登记文件后执行 npm run generate，再重新校验。');
  process.exit(1);
}

console.log('契约校验通过：');
for (const note of notes) console.log(`  ✓ ${note}`);
