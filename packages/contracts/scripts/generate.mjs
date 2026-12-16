/**
 * 由 zod 登记生成 openapi.json 与 types.ts（入库）。
 *
 * 用法：npm run generate -w @storyhouse/contracts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { operations, validationProblems, endpoints } from '../dist/index.js';
import { artifactPaths, buildArtifacts } from './lib/artifacts.mjs';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

if (validationProblems.length) {
  console.error('登记自检失败，已中止生成：');
  for (const problem of validationProblems) console.error(`  - ${problem}`);
  process.exit(1);
}

const artifacts = buildArtifacts(operations);
for (const [name, content] of Object.entries(artifacts)) {
  const target = join(pkgRoot, artifactPaths[name]);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  console.log(`已生成 ${artifactPaths[name]}（${content.split('\n').length - 1} 行）`);
}

const routes = endpoints.reduce((sum, endpoint) => sum + endpoint.paths.length, 0);
console.log(`登记端点 ${endpoints.length} 个，展开路由 ${routes} 条。`);
