/**
 * 生成物构建（OpenAPI JSON / TS 类型）。
 *
 * generate 与 verify 共用本模块：generate 落盘，verify 在内存重建后与入库文件逐字比对。
 */
import { z } from 'zod';
import * as bodies from '../../dist/schemas/bodies.js';
import * as responses from '../../dist/schemas/responses.js';
import { errorEnvelope, jsonObject } from '../../dist/common/envelope.js';
import { ERROR_CODES, ERROR_DESCRIPTIONS, STATUS_TO_ERROR_CODE } from '../../dist/common/errors.js';

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/** zod → JSON Schema（OpenAPI 3.0），并去掉无意义的 safe-integer 边界 */
export function toJsonSchema(schema) {
  const json = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: 'output',
    unrepresentable: 'any',
    reused: 'inline',
  });
  return normalize(json);
}

function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, raw] of Object.entries(value)) {
      if (key === '$schema') continue;
      if ((key === 'minimum' && raw === -MAX_SAFE) || (key === 'maximum' && raw === MAX_SAFE)) continue;
      // OpenAPI 3.0 的 nullable 必须与 type 同时出现；无 type（如 unknown）直接省略
      if (key === 'nullable' && raw === true) {
        out[key] = true;
        continue;
      }
      out[key] = normalize(raw);
    }
    if (out.nullable === true && !out.type && !out.$ref) delete out.nullable;
    return out;
  }
  return value;
}

/** Nest 路径参数 `:id` → OpenAPI 模板 `{id}`；通配参数 `*path` → `{path}` */
export function toOpenApiPath(path) {
  return path
    .replace(/:([A-Za-z0-9_]+)/g, '{$1}')
    .replace(/\*([A-Za-z0-9_]+)/g, '{$1}');
}

const pascal = (value) =>
  value
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');

/** 命中登记实体的嵌套结构改为类型引用，避免生成物里堆内联字面量 */
function namedSchemaMap() {
  const map = new Map();
  const push = (prefix, group) => {
    for (const name of Object.keys(group).sort()) {
      if (!name.endsWith('Schema')) continue;
      const typeName = name.slice(0, -'Schema'.length);
      const json = toJsonSchema(group[name]);
      const key = JSON.stringify(json);
      if (!map.has(key)) map.set(key, `${prefix}${typeName}`);
    }
  };
  push('', bodies);
  push('', responses);
  return map;
}

/** zod 实例 → 类型名：结构完全相同的 DTO 也能在顶层保留自己的名字 */
function namedIdentityMap() {
  const map = new Map();
  for (const group of [bodies, responses]) {
    for (const name of Object.keys(group).sort()) {
      if (!name.endsWith('Schema')) continue;
      const schema = group[name];
      if (!map.has(schema)) map.set(schema, name.slice(0, -'Schema'.length));
    }
  }
  return map;
}

/** JSON Schema → TS 类型文本 */
export function jsonSchemaToTs(schema, named, depth = 0) {
  if (!schema || typeof schema !== 'object') return 'unknown';
  if (depth > 12) return 'unknown';
  const key = JSON.stringify(schema);
  if (named.has(key)) return named.get(key);

  if (schema.anyOf || schema.oneOf) {
    const list = schema.anyOf ?? schema.oneOf;
    const parts = list.map((item) => jsonSchemaToTs(item, named, depth + 1));
    return [...new Set(parts)].join(' | ') || 'unknown';
  }
  if (schema.enum) {
    if (schema.enum.length === 1) return JSON.stringify(schema.enum[0]);
    return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  }
  if (schema.type === 'array') {
    const item = jsonSchemaToTs(schema.items ?? {}, named, depth + 1);
    return /[|&]/.test(item) ? `Array<${item}>` : `${item}[]`;
  }
  if (schema.type === 'object' || schema.properties || schema.additionalProperties) {
    const props = schema.properties ?? {};
    const required = new Set(schema.required ?? []);
    const lines = [];
    for (const [name, propSchema] of Object.entries(props)) {
      const optional = required.has(name) ? '' : '?';
      const safeName = /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
      lines.push(`${safeName}${optional}: ${jsonSchemaToTs(propSchema, named, depth + 1)};`);
    }
    const loose = schema.additionalProperties !== false;
    if (loose) lines.push('[key: string]: unknown;');
    if (lines.length === 0) return loose ? 'Record<string, unknown>' : 'Record<string, never>';
    return `{ ${lines.join(' ')} }`;
  }
  const base =
    schema.type === 'integer' || schema.type === 'number'
      ? 'number'
      : schema.type === 'boolean'
        ? 'boolean'
        : schema.type === 'string'
          ? 'string'
          : schema.type === 'null'
            ? 'null'
            : 'unknown';
  return schema.nullable ? `${base} | null` : base;
}

/** 构建 OpenAPI 文档（纯对象，键顺序稳定；命名实体抽到 components 并用 $ref 复用） */
export function buildOpenApi(operations) {
  const tags = [...new Set(operations.map((op) => op.endpoint.tag))].sort();
  const named = namedSchemaMap();
  const components = {};
  for (const [jsonText, name] of named) {
    if (!components[name]) components[name] = JSON.parse(jsonText);
  }
  components.ApiError = toJsonSchema(errorEnvelope());

  const ref = (schema) => {
    const json = toJsonSchema(schema);
    const name = named.get(JSON.stringify(json));
    return name ? { $ref: `#/components/schemas/${name}` } : withRefs(json);
  };
  // 递归把可命名的子结构替换成 $ref，避免同一实体在文档里重复上百次
  const withRefs = (value) => {
    if (Array.isArray(value)) return value.map(withRefs);
    if (value && typeof value === 'object') {
      const name = named.get(JSON.stringify(value));
      if (name) return { $ref: `#/components/schemas/${name}` };
      const out = {};
      for (const [key, child] of Object.entries(value)) out[key] = withRefs(child);
      return out;
    }
    return value;
  };

  const doc = {
    openapi: '3.0.3',
    info: {
      title: 'StoryHouse Booking API',
      version: '0.1.0',
      description:
        '由 packages/contracts 的 zod 登记生成，请勿手改。校验命令：npm run verify -w @storyhouse/contracts',
    },
    servers: [{ url: '/', description: '全局前缀 /api 已包含在 path 中' }],
    tags: tags.map((tag) => ({ name: tag })),
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
      schemas: {},
    },
    security: [{ bearerAuth: [] }],
    paths: {},
  };

  for (const op of operations) {
    const openapiPath = toOpenApiPath(op.path);
    if (!doc.paths[openapiPath]) doc.paths[openapiPath] = {};
    const endpoint = op.endpoint;
    const parameters = [];
    for (const [name, schema] of Object.entries(endpoint.request.query?.shape ?? {})) {
      parameters.push({ name, in: 'query', required: false, schema: ref(schema) });
    }
    for (const [name, schema] of Object.entries(endpoint.request.params?.shape ?? {})) {
      parameters.push({ name, in: 'path', required: true, schema: ref(schema) });
    }

    const responses = {};
    if (endpoint.success.status === 204) {
      responses['204'] = { description: endpoint.success.description ?? '无响应体' };
    } else {
      const mediaType = endpoint.success.mediaType ?? 'application/json';
      responses[String(endpoint.success.status)] = {
        description: endpoint.success.description ?? '成功',
        content: {
          [mediaType]: {
            schema:
              mediaType === 'application/json'
                ? ref(endpoint.success.schema)
                : { type: 'string', format: 'binary' },
          },
        },
      };
    }
    for (const error of [...endpoint.errors].sort((a, b) => a.status - b.status)) {
      const code = ERROR_CODES[error.code];
      responses[String(error.status)] = {
        description: `${ERROR_DESCRIPTIONS[error.code]}（code=${code}）`,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } },
      };
    }

    const operation = {
      operationId: op.operationId,
      summary: endpoint.summary,
      description: `实现：${endpoint.source}#${endpoint.handler}；鉴权：${endpoint.auth.kind}`,
      tags: [endpoint.tag],
      ...(endpoint.auth.kind === 'public' ? { security: [] } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(endpoint.request.body
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: ref(endpoint.request.body) } },
            },
          }
        : {}),
      responses,
    };
    doc.paths[openapiPath][op.method.toLowerCase()] = operation;
  }

  doc.components.schemas = Object.fromEntries(
    Object.keys(components)
      .sort()
      .map((name) => [name, components[name]]),
  );

  // 只保留真正被引用的组件（含组件间传递引用），避免 Redocly no-unused-components 警告
  const used = new Set();
  const collectRefs = (value) => {
    if (Array.isArray(value)) return value.forEach(collectRefs);
    if (value && typeof value === 'object') {
      if (typeof value.$ref === 'string') used.add(value.$ref.split('/').pop());
      Object.values(value).forEach(collectRefs);
    }
  };
  collectRefs(doc.paths);
  let changed = true;
  while (changed) {
    changed = false;
    for (const name of [...used]) {
      const schema = doc.components.schemas[name];
      if (!schema) continue;
      const before = used.size;
      collectRefs(schema);
      if (used.size > before) changed = true;
    }
  }
  doc.components.schemas = Object.fromEntries(
    Object.entries(doc.components.schemas).filter(([name]) => used.has(name)),
  );

  // 路径与操作按键排序，保证生成物稳定
  const sortedPaths = {};
  for (const path of Object.keys(doc.paths).sort()) {
    const methods = doc.paths[path];
    const sortedMethods = {};
    for (const method of Object.keys(methods).sort()) sortedMethods[method] = methods[method];
    sortedPaths[path] = sortedMethods;
  }
  doc.paths = sortedPaths;
  return doc;
}

/** 构建 TS 类型文件（纯文本，无运行时依赖） */
export function buildTypes(operations) {
  const named = namedSchemaMap();
  const byIdentity = namedIdentityMap();
  const lines = [
    '/**',
    ' * 由 packages/contracts 的 zod 登记生成，请勿手改。',
    ' * 重新生成：npm run generate -w @storyhouse/contracts',
    ' */',
    '',
  ];

  // 1) 命名实体（请求体 DTO + 主要响应实体）
  const emitted = new Set();
  const schemaGroups = [
    ['请求体', bodies],
    ['响应实体', responses],
  ];
  for (const [title, group] of schemaGroups) {
    lines.push(`// ---------------------------------------------------------------- ${title}`);
    for (const name of Object.keys(group).sort()) {
      if (!name.endsWith('Schema')) continue;
      const typeName = name.slice(0, -'Schema'.length);
      if (emitted.has(typeName)) continue;
      emitted.add(typeName);
      const json = toJsonSchema(group[name]);
      const body = tsDeclaration(typeName, json, named);
      lines.push(body, '');
    }
  }

  // 2) 逐端点的查询/请求体/响应类型
  lines.push('// ---------------------------------------------------------------- 端点');
  for (const op of operations) {
    const prefix = pascal(op.operationId);
    const endpoint = op.endpoint;
    const queryEntries = Object.entries(endpoint.request.query?.shape ?? {});
    if (queryEntries.length) {
      const fields = queryEntries
        .map(([name, schema]) => `  ${name}?: ${jsonSchemaToTs(toJsonSchema(schema), named)};`)
        .join('\n');
      lines.push(`export interface ${prefix}Query {`, fields, '}', '');
    }
    if (endpoint.request.body) {
      const bodyType =
        byIdentity.get(endpoint.request.body) ??
        jsonSchemaToTs(toJsonSchema(endpoint.request.body), named);
      lines.push(`export type ${prefix}Body = ${bodyType};`, '');
    }
    lines.push(
      `export type ${prefix}Response = ${jsonSchemaToTs(toJsonSchema(endpoint.success.schema), named)};`,
      '',
    );
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/** 顶层对象优先输出 interface，其余输出 type */
function tsDeclaration(typeName, schemaJson, named) {
  if (schemaJson.type === 'object' && schemaJson.properties) {
    const required = new Set(schemaJson.required ?? []);
    const fields = [];
    for (const [name, propSchema] of Object.entries(schemaJson.properties)) {
      const optional = required.has(name) ? '' : '?';
      const safeName = /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
      fields.push(`  ${safeName}${optional}: ${jsonSchemaToTs(propSchema, named, 1)};`);
    }
    if (schemaJson.additionalProperties !== false) fields.push('  [key: string]: unknown;');
    return `export interface ${typeName} {\n${fields.join('\n')}\n}`;
  }
  return `export type ${typeName} = ${jsonSchemaToTs(schemaJson, named)};`;
}

export const artifactPaths = {
  openapi: 'generated/openapi.json',
  types: 'generated/types.ts',
};

/** 生成两个入库生成物的文本内容 */
export function buildArtifacts(operations) {
  return {
    openapi: `${JSON.stringify(buildOpenApi(operations), null, 2)}\n`,
    types: buildTypes(operations),
  };
}

/** 响应是否为「未收敛的 JSON 对象」（覆盖率统计用） */
export function isGenericResponse(schema) {
  const json = toJsonSchema(schema);
  const data = json.properties?.data;
  if (!data) return true;
  const isEmptyObject = (value) =>
    value && value.type === 'object' && Object.keys(value.properties ?? {}).length === 0;
  if (isEmptyObject(data)) return true;
  // 分页外壳里 list 元素仍是空对象，也算未收敛
  if (data.properties?.list?.items && isEmptyObject(data.properties.list.items)) return true;
  return false;
}

export { jsonObject, STATUS_TO_ERROR_CODE };
