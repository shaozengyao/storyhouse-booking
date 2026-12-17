/**
 * 契约包单测：登记完整性、生成物一致性、校验器负向能力。
 *
 * 运行：npm test -w @storyhouse/contracts（会先 build）
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  CreateOrderDtoSchema,
  ERROR_CODES,
  diffJson,
  diffRoutes,
  diffEndpointDetails,
  diffText,
  endpoints,
  envelope,
  jsonObject,
  operations,
  parseErrorCodeEnum,
  validationProblems,
} from '../dist/index.js';
import { artifactPaths, buildArtifacts } from '../scripts/lib/artifacts.mjs';
import { scanRoutes } from '../scripts/scan-routes.mjs';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(pkgRoot, '..', '..');
const scanned = scanRoutes(repoRoot);
const artifacts = buildArtifacts(operations);

test('登记自检通过（无重复路径、无未声明路径参数、错误码映射正确）', () => {
  assert.deepEqual(validationProblems, []);
});

test('现网端点全部登记，且没有过期登记', () => {
  const { missing, extra } = diffRoutes(scanned, operations);
  assert.deepEqual(missing, []);
  assert.deepEqual(extra, []);
  assert.equal(scanned.length, 357);
  assert.equal(operations.length, 357);
});

test('四个命名空间均有登记', () => {
  const prefixes = ['/api/ops/', '/api/store/', '/api/mini/', '/api/staff/'];
  for (const prefix of prefixes) {
    const count = operations.filter((op) => op.path.startsWith(prefix)).length;
    assert.ok(count > 0, `${prefix} 未登记任何端点`);
  }
});

test('operationId 唯一', () => {
  const ids = operations.map((op) => op.operationId);
  assert.equal(new Set(ids).size, ids.length);
});

test('每个端点都有成功状态码与错误码', () => {
  for (const endpoint of endpoints) {
    assert.ok([200, 201, 202, 204].includes(endpoint.success.status));
    assert.ok(endpoint.errors.length > 0, `${endpoint.handler} 缺少错误码`);
    for (const error of endpoint.errors) {
      assert.ok(error.status >= 400);
      assert.ok(error.code in ERROR_CODES);
    }
  }
});

test('生成物与登记源一致（openapi + types）', () => {
  const openapi = JSON.parse(readFileSync(join(pkgRoot, artifactPaths.openapi), 'utf8'));
  assert.deepEqual(diffJson(JSON.parse(artifacts.openapi), openapi, 'openapi'), []);
  const types = readFileSync(join(pkgRoot, artifactPaths.types), 'utf8');
  assert.deepEqual(diffText(artifacts.types, types, artifactPaths.types), []);
});

test('OpenAPI 内所有 $ref 都能在 components.schemas 解析', () => {
  const doc = JSON.parse(artifacts.openapi);
  const refs = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (value && typeof value === 'object') {
      if (value.$ref) refs.add(value.$ref);
      Object.values(value).forEach(walk);
    }
  };
  walk(doc);
  assert.ok(refs.size > 0);
  for (const ref of refs) {
    const name = ref.replace('#/components/schemas/', '');
    assert.ok(doc.components.schemas[name], `${ref} 未定义`);
  }
});

test('契约错误码与 apps/api ErrorCode 枚举逐项一致', () => {
  const source = readFileSync(join(repoRoot, 'apps/api/src/common/enums/error-code.enum.ts'), 'utf8');
  const apiCodes = parseErrorCodeEnum(source);
  assert.deepEqual(apiCodes, { ...ERROR_CODES });
});

test('负向：未登记端点会被识别并列出', () => {
  const fake = {
    httpMethod: 'GET',
    path: '/api/ops/unregistered-probe',
    file: 'apps/api/src/modules/ops-console/ops-config.controller.ts',
    controllerClass: 'OpsConfigController',
    handler: 'unregisteredProbe',
    queryParams: [],
    pathParams: [],
    hasQueryObject: false,
    bodyType: null,
  };
  const { missing, extra } = diffRoutes([...scanned, fake], operations);
  assert.deepEqual(missing, ['GET /api/ops/unregistered-probe']);
  assert.deepEqual(extra, []);
});

test('负向：源码删除端点后，过期登记会被识别', () => {
  const removed = scanned.find((route) => route.path === '/api/health');
  const { missing, extra } = diffRoutes(
    scanned.filter((route) => route !== removed),
    operations,
  );
  assert.deepEqual(missing, []);
  assert.ok(extra.includes(`GET ${removed.path}`));
});

test('负向：手工改生成物会被逐字段差异捕获', () => {
  const tampered = JSON.parse(artifacts.openapi);
  tampered.paths['/api/store/orders'].get.responses['200'].description = '被别人手改过';
  const diffs = diffJson(JSON.parse(artifacts.openapi), tampered, 'openapi');
  assert.ok(diffs.length > 0);
  assert.ok(diffs.some((line) => line.includes('/api/store/orders') && line.includes('200')));
});

test('负向：手工改类型生成物会按行给出差异', () => {
  const tampered = artifacts.types.replace('qty: number;', 'qty: string;');
  const diffs = diffText(artifacts.types, tampered, artifactPaths.types);
  assert.ok(diffs.length > 0);
  assert.ok(diffs[0].includes('types.ts:'));
});

test('OpenAPI 路径使用 {param} 模板，且路径参数均已声明', () => {
  const doc = JSON.parse(artifacts.openapi);
  const paths = Object.keys(doc.paths);
  assert.equal(paths.filter((path) => path.includes(':')).length, 0, '仍存在 :param 写法');
  assert.ok(paths.some((path) => path.includes('{orderId}')));
  for (const [path, methods] of Object.entries(doc.paths)) {
    const params = [...path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]);
    for (const [method, operation] of Object.entries(methods)) {
      const declared = (operation.parameters ?? [])
        .filter((param) => param.in === 'path')
        .map((param) => param.name);
      for (const name of params) {
        assert.ok(
          declared.includes(name),
          `${method.toUpperCase()} ${path} 缺少路径参数 ${name} 的声明`,
        );
      }
      for (const name of declared) {
        assert.ok(params.includes(name), `${method.toUpperCase()} ${path} 声明了多余的路径参数 ${name}`);
      }
    }
  }
});

test('OpenAPI 里不存在没有 type 的 nullable', () => {
  const doc = JSON.parse(artifacts.openapi);
  const bad = [];
  const walk = (value, path) => {
    if (Array.isArray(value)) return value.forEach((item, index) => walk(item, `${path}[${index}]`));
    if (value && typeof value === 'object') {
      if (value.nullable === true && !value.type && !value.$ref) bad.push(path);
      for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
    }
  };
  walk(doc, 'openapi');
  assert.deepEqual(bad, []);
});

test('匿名内联请求体已扫描并登记（周报推送）', () => {
  const routes = scanned.filter((route) => route.path === '/api/reports/weekly/push');
  assert.ok(routes.length > 0);
  for (const route of routes) {
    assert.equal(route.bodyType, '<inline>');
    assert.deepEqual(
      (route.bodyShape ?? []).map((field) => field.name).sort(),
      ['shopId', 'weekStart'],
    );
  }
  const doc = JSON.parse(artifacts.openapi);
  const requestBody = doc.paths['/api/reports/weekly/push'].post.requestBody;
  assert.ok(requestBody, '未登记周报推送请求体');
  let schema = requestBody.content['application/json'].schema;
  if (schema.$ref) {
    schema = doc.components.schemas[schema.$ref.replace('#/components/schemas/', '')];
  }
  assert.deepEqual(Object.keys(schema.properties).sort(), ['shopId', 'weekStart']);
});

test('负向：匿名内联请求体漏登记会被识别', () => {
  const target = operations.find((op) => op.path === '/api/reports/weekly/push');
  const tampered = operations.map((op) =>
    op === target
      ? { ...op, endpoint: { ...op.endpoint, request: { ...op.endpoint.request, body: null } } }
      : op,
  );
  const problems = diffEndpointDetails(scanned, tampered);
  assert.ok(problems.some((line) => line.includes('请求体登记缺失') && line.includes('weekly/push')));
});

test('正向：匿名内联请求体的 type 与可选性与源码一致', () => {
  const problems = diffEndpointDetails(scanned, operations).filter((line) =>
    line.includes('weekly/push'),
  );
  assert.deepEqual(problems, []);
});

test('负向：匿名内联请求体字段类型漂移会被识别', () => {
  const target = operations.find((op) => op.path === '/api/reports/weekly/push');
  const tampered = operations.map((op) =>
    op === target
      ? {
          ...op,
          endpoint: {
            ...op.endpoint,
            request: {
              ...op.endpoint.request,
              body: z.object({ shopId: z.number().optional(), weekStart: z.string().optional() }),
            },
          },
        }
      : op,
  );
  const problems = diffEndpointDetails(scanned, tampered);
  assert.ok(
    problems.some(
      (line) =>
        line.includes('weekly/push') &&
        line.includes('shopId 类型漂移') &&
        line.includes('登记 number') &&
        line.includes('源码 string'),
    ),
  );
});

test('负向：匿名内联请求体字段可选性漂移会被识别', () => {
  const target = operations.find((op) => op.path === '/api/reports/weekly/push');
  const tampered = operations.map((op) =>
    op === target
      ? {
          ...op,
          endpoint: {
            ...op.endpoint,
            request: {
              ...op.endpoint.request,
              body: z.object({ shopId: z.string().optional(), weekStart: z.string() }),
            },
          },
        }
      : op,
  );
  const problems = diffEndpointDetails(scanned, tampered);
  assert.ok(
    problems.some(
      (line) =>
        line.includes('weekly/push') &&
        line.includes('weekStart 可选性漂移') &&
        line.includes('登记必填') &&
        line.includes('源码可选'),
    ),
  );
});

test('请求体 schema 可执行（手机号正则生效）', () => {
  const valid = {
    slotId: '12',
    mode: 'PACKAGE',
    seats: 4,
    contactName: '张三',
    contactPhone: '13800000000',
  };
  assert.equal(CreateOrderDtoSchema.safeParse(valid).success, true);
  assert.equal(CreateOrderDtoSchema.safeParse({ ...valid, contactPhone: '123' }).success, false);
  assert.equal(CreateOrderDtoSchema.safeParse({ ...valid, seats: 0 }).success, false);
});

test('响应信封为统一结构', () => {
  const schema = envelope(jsonObject());
  assert.equal(schema.safeParse({ code: 0, message: 'ok', data: {}, traceId: 't-1' }).success, true);
  assert.equal(schema.safeParse({ code: 1, message: 'fail', data: {} }).success, false);
});
