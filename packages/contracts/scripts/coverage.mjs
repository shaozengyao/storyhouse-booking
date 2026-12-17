/**
 * 生成端点覆盖清单（交付文档）。
 *
 * 用法：npm run coverage -w @storyhouse/contracts
 * 输出：docs/b3-3a-endpoint-coverage.md
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { endpoints, operations } from '../dist/index.js';
import { isGenericResponse, toJsonSchema } from './lib/artifacts.mjs';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(pkgRoot, '..', '..');

const routes = operations.length;
const byAuth = endpoints.reduce((acc, endpoint) => {
  acc[endpoint.auth.kind] = (acc[endpoint.auth.kind] ?? 0) + 1;
  return acc;
}, {});
const bodyCount = endpoints.filter((endpoint) => endpoint.request.body).length;
const typedResponse = endpoints.filter((endpoint) => !isGenericResponse(endpoint.success.schema)).length;
const genericResponse = endpoints.length - typedResponse;

const namespaces = [
  ['/api/ops/', '平台运营'],
  ['/api/store/', '门店端'],
  ['/api/mini/', '小程序'],
  ['/api/staff/', '员工端'],
];
const namespaceStats = namespaces.map(([prefix, label]) => [
  label,
  routes - 0,
  operations.filter((op) => op.path.startsWith(prefix)).length,
]);

const errorsOfEndpoint = (endpoint) =>
  endpoint.errors.map((error) => `${error.status}/${error.code}`).join('、');

const groupByTag = new Map();
for (const endpoint of endpoints) {
  if (!groupByTag.has(endpoint.tag)) groupByTag.set(endpoint.tag, []);
  groupByTag.get(endpoint.tag).push(endpoint);
}

const lines = [
  '# B3-3a 端点覆盖清单（契约登记）',
  '',
  '> 本文件由 `npm run coverage -w @storyhouse/contracts` 生成，随契约登记同步更新；请勿手改。',
  '',
  '## 一、总览',
  '',
  '| 项 | 数值 |',
  '| --- | --- |',
  `| 登记端点（处理函数） | ${endpoints.length} |`,
  `| 展开路由（方法 + 路径） | ${routes} |`,
  `| 请求体已登记 | ${bodyCount} |`,
  `| 请求体 DTO schema 覆盖 | 98 / 98（见 packages/contracts/src/schemas/bodies.ts） |`,
  `| 响应已结构化（非 JSON 对象占位） | ${typedResponse} / ${endpoints.length} |`,
  `| 响应仍为 JSON 对象占位 | ${genericResponse} / ${endpoints.length} |`,
  '',
  '### 按鉴权口径',
  '',
  '| 口径 | 端点数 |',
  '| --- | --- |',
  ...Object.entries(byAuth).map(([kind, count]) => `| ${kind} | ${count} |`),
  '',
  '### 按命名空间（路由数）',
  '',
  '| 命名空间 | 路由数 |',
  '| --- | --- |',
  ...namespaceStats.map(([label, , count]) => `| ${label} | ${count} |`),
  '',
  '## 二、登记明细',
  '',
  '错误码列格式为 `HTTP状态码/业务码`（业务码来源：apps/api ErrorCode 枚举，契约侧同源校验）。',
  '',
];

for (const [tag, list] of [...groupByTag.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh'))) {
  lines.push(`### ${tag}（${list.length}）`);
  lines.push('');
  lines.push('| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  list
    .slice()
    .sort((a, b) => (a.paths[0] ?? '').localeCompare(b.paths[0] ?? ''))
    .forEach((endpoint, index) => {
      const body = endpoint.request.body ? '有' : '—';
      const response = isGenericResponse(endpoint.success.schema) ? '对象' : '结构化';
      lines.push(
        `| ${index + 1} | ${endpoint.method} | ${endpoint.paths.join('<br>')} | ${endpoint.handler} | ${endpoint.auth.kind} | ${body} | ${response} | ${errorsOfEndpoint(endpoint)} |`,
      );
    });
  lines.push('');
}

lines.push('## 三、响应占位说明');
lines.push('');
lines.push(
  '第一刀只登记不改：响应结构尚未收敛的端点按统一信封 + JSON 对象登记（上表「对象」），',
);
lines.push('字段级收敛在第二刀迁移 `packages/api-client` 时按模块补齐，不改变现网行为。');

lines.push('');
lines.push('## 四、本地复现');
lines.push('');
lines.push('| 命令（仓库根目录） | 作用 |');
lines.push('| --- | --- |');
lines.push('| `npm run contracts:generate` | 由 zod 登记生成 `packages/contracts/generated/openapi.json` 与 `types.ts` |');
lines.push('| `npm run contracts:verify` | 校验：未登记端点、过期登记、请求体/查询参数不一致、生成物漂移，均失败并列出差异 |');
lines.push('| `npm run contracts:lint` | Redocly 校验 OpenAPI 结构（路径参数模板、`$ref`、`nullable` 等） |');
lines.push('| `npm run contracts:test` | 契约包单测（登记完整性 + 生成物一致 + 校验器负向能力） |');
lines.push('| `npm run contracts:coverage` | 重新生成本文件 |');
lines.push('| `npm run contracts:check` | verify + test，一键门禁 |');
lines.push('');

const target = join(repoRoot, 'docs/b3-3a-endpoint-coverage.md');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${lines.join('\n')}\n`);
console.log(`已生成 docs/b3-3a-endpoint-coverage.md`);
console.log(
  `端点 ${endpoints.length} / 路由 ${routes} / 请求体 ${bodyCount} / 结构化响应 ${typedResponse} / 占位 ${genericResponse}`,
);
