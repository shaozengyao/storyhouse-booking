/**
 * 生成权限矩阵（角色 × 端点 × 期望状态码）。
 *
 * 用法：npm run permissions:generate
 * 产物：
 * - packages/contracts/generated/permission-matrix.json（测试与门禁读取）
 * - docs/b3-3b-permission-matrix.md（人工复核）
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMatrix, permissionArtifactPaths, renderMatrixMarkdown } from './lib/permission-matrix.mjs';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(pkgRoot, '..', '..');

const { matrix, modules } = buildMatrix(repoRoot);
const paths = permissionArtifactPaths(repoRoot);

mkdirSync(dirname(paths.json), { recursive: true });
mkdirSync(dirname(paths.markdown), { recursive: true });
writeFileSync(paths.json, `${JSON.stringify(matrix, null, 2)}\n`, 'utf8');
writeFileSync(paths.markdown, `${renderMatrixMarkdown({ matrix, modules })}\n`, 'utf8');

console.log('权限矩阵已生成：');
console.log(`  端点 ${matrix.summary.endpoints} 条 / 身份 ${matrix.principals.length} 类 / 单元格 ${matrix.summary.cells} 个`);
console.log(`  模块 ${matrix.summary.modules} 个 / 含 422 期望 ${matrix.summary.with422} 条`);
console.log(`  状态码分布 ${JSON.stringify(matrix.summary.byStatus)}`);
console.log(`  ${paths.json}`);
console.log(`  ${paths.markdown}`);
