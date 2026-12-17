/**
 * 契约校验的纯函数部分（可单测）。
 *
 * 校验的目标是双向一致：
 * 1. 源码端点 ⊆ 登记（未登记端点必须失败并列出）；
 * 2. 登记 ⊆ 源码端点（登记了但实现已删除也必须失败）；
 * 3. 登记细节（查询参数/路径参数/请求体）与控制器签名一致；
 * 4. 生成物与登记源一致（手工改生成物必须失败并给出差异路径）。
 */
import { z } from 'zod';
import type { ExpandedOperation } from './registry.js';

/** 扫描结果的最小结构（避免 src 反向依赖 scripts） */
export interface ScannedRoute {
  httpMethod: string;
  path: string;
  file: string;
  controllerClass: string;
  handler: string;
  queryParams: string[];
  pathParams: string[];
  hasQueryObject: boolean;
  bodyType: string | null;
  /** 匿名内联请求体的字段（如 @Body() body: { shopId?: string }） */
  bodyShape?: Array<{ name: string; optional: boolean; type: string }> | null;
}

const key = (method: string, path: string) => `${method} ${path}`;

/** 源码 TS 类型 → 契约校验用的粗粒度标签（只比较可表达的形状，忽略空格/`| undefined`） */
function normalizeSourceType(raw: string): string {
  let text = raw.replace(/\s+/g, ' ').trim();
  text = text
    .replace(/\s*\|\s*undefined\b/g, '')
    .replace(/^undefined\s*\|\s*/, '')
    .trim();
  if (text.startsWith('{')) return 'object';
  const array = /^(.*)\[\]$/.exec(text);
  if (array) return `${normalizeSourceType(array[1]!)}[]`;
  const genericArray = /^Array<(.+)>$/.exec(text);
  if (genericArray) return `${normalizeSourceType(genericArray[1]!)}[]`;
  if (text === 'Record<string, unknown>' || text === 'object') return 'object';
  return text;
}

/** JSON Schema → 粗粒度类型标签（数组展开到元素类型，nullable 追加 `| null`） */
function jsonTypeLabel(json: unknown): string {
  if (!json || typeof json !== 'object') return 'unknown';
  const node = json as Record<string, unknown>;
  const union = node.anyOf ?? node.oneOf;
  if (Array.isArray(union)) {
    return [...new Set(union.map((item) => jsonTypeLabel(item)))].join(' | ');
  }
  const nullable = node.nullable === true;
  let label: string;
  if (node.type === 'array') label = `${jsonTypeLabel(node.items ?? {})}[]`;
  else if (node.type === 'object' || node.properties) label = 'object';
  else if (node.type === 'integer' || node.type === 'number') label = 'number';
  else if (node.type === 'boolean') label = 'boolean';
  else if (node.type === 'string' || Array.isArray(node.enum)) label = 'string';
  else label = typeof node.type === 'string' ? node.type : 'unknown';
  return nullable ? `${label} | null` : label;
}

/** 登记侧的字段形状：类型标签 + 是否接受 undefined（与源码 `field?:` 语义对齐） */
function registeredFieldShape(schema: unknown): { type: string; optional: boolean } {
  const field = schema as z.ZodType | undefined;
  const optional =
    typeof field?.safeParse === 'function' ? field.safeParse(undefined).success : false;
  let type = 'unknown';
  if (field) {
    try {
      type = jsonTypeLabel(
        z.toJSONSchema(field, {
          target: 'openapi-3.0',
          io: 'output',
          unrepresentable: 'any',
          reused: 'inline',
        }),
      );
    } catch {
      type = 'unknown';
    }
  }
  return { type, optional };
}

/** 端点集合差异：missing = 源码有但未登记；extra = 已登记但源码已无 */
export function diffRoutes(
  scanned: readonly ScannedRoute[],
  operations: readonly ExpandedOperation[],
): { missing: string[]; extra: string[] } {
  const scannedKeys = new Set(scanned.map((r) => key(r.httpMethod, r.path)));
  const registeredKeys = new Set(operations.map((o) => key(o.method, o.path)));
  return {
    missing: [...scannedKeys].filter((k) => !registeredKeys.has(k)).sort(),
    extra: [...registeredKeys].filter((k) => !scannedKeys.has(k)).sort(),
  };
}

/** 逐端点的登记细节比对（查询参数、路径参数、请求体、来源文件/处理函数） */
export function diffEndpointDetails(
  scanned: readonly ScannedRoute[],
  operations: readonly ExpandedOperation[],
): string[] {
  const problems: string[] = [];
  const byKey = new Map(scanned.map((r) => [key(r.httpMethod, r.path), r]));

  for (const op of operations) {
    const route = byKey.get(key(op.method, op.path));
    if (!route) continue; // 集合差异由 diffRoutes 报告
    const label = key(op.method, op.path);

    if (route.file !== op.endpoint.source) {
      problems.push(`${label}：source 登记为 ${op.endpoint.source}，源码在 ${route.file}`);
    }
    if (route.controllerClass !== op.endpoint.controller) {
      problems.push(`${label}：controller 登记为 ${op.endpoint.controller}，源码为 ${route.controllerClass}`);
    }
    if (route.handler !== op.endpoint.handler) {
      problems.push(`${label}：handler 登记为 ${op.endpoint.handler}，源码为 ${route.handler}`);
    }

    const registeredQuery = Object.keys(op.endpoint.request.query?.shape ?? {}).sort();
    const sourceQuery = [...route.queryParams].sort();
    if (!route.hasQueryObject) {
      const missing = sourceQuery.filter((q) => !registeredQuery.includes(q));
      const extra = registeredQuery.filter((q) => !sourceQuery.includes(q));
      if (missing.length) problems.push(`${label}：@Query 未登记 ${missing.join(', ')}`);
      if (extra.length) problems.push(`${label}：登记了源码没有的 @Query ${extra.join(', ')}`);
    }

    const registeredParams = Object.keys(op.endpoint.request.params?.shape ?? {}).sort();
    const sourceParams = [...new Set(route.pathParams)].sort();
    const missingParams = sourceParams.filter((p) => !registeredParams.includes(p));
    const extraParams = registeredParams.filter((p) => !sourceParams.includes(p));
    if (missingParams.length) problems.push(`${label}：路径参数未登记 ${missingParams.join(', ')}`);
    if (extraParams.length) problems.push(`${label}：登记了源码没有的路径参数 ${extraParams.join(', ')}`);

    const registeredBody = Boolean(op.endpoint.request.body);
    const sourceBody = Boolean(route.bodyType);
    if (registeredBody !== sourceBody) {
      problems.push(
        `${label}：请求体登记${registeredBody ? '存在' : '缺失'}，源码${sourceBody ? `为 ${route.bodyType}` : '无 @Body'}`,
      );
    }
    // 匿名内联请求体：字段级比对，防止把内联 Body 登记成空对象
    if (route.bodyType === '<inline>' && op.endpoint.request.body && route.bodyShape) {
      const shape = (op.endpoint.request.body as z.ZodObject<z.ZodRawShape>).shape ?? {};
      const registered = Object.keys(shape).sort();
      const source = route.bodyShape.map((field) => field.name).sort();
      const missingFields = source.filter((name) => !registered.includes(name));
      const extraFields = registered.filter((name) => !source.includes(name));
      if (missingFields.length) problems.push(`${label}：内联请求体字段未登记 ${missingFields.join(', ')}`);
      if (extraFields.length) problems.push(`${label}：登记了内联请求体没有的字段 ${extraFields.join(', ')}`);

      // 同名再比 type 与可选性：字段名对上但类型/必填漂移同样是契约失真
      for (const field of route.bodyShape) {
        if (!registered.includes(field.name)) continue;
        const declared = registeredFieldShape(shape[field.name]);
        const sourceType = normalizeSourceType(field.type);
        if (declared.type !== 'unknown' && sourceType !== declared.type) {
          problems.push(
            `${label}：内联请求体字段 ${field.name} 类型漂移（登记 ${declared.type}，源码 ${sourceType}）`,
          );
        }
        if (declared.optional !== field.optional) {
          problems.push(
            `${label}：内联请求体字段 ${field.name} 可选性漂移（登记${declared.optional ? '可选' : '必填'}，源码${field.optional ? '可选' : '必填'}）`,
          );
        }
      }
    }
  }
  return problems;
}

/** 逐键深度比对两个 JSON 值，返回形如 `paths./api/x.get.responses.200` 的差异列表 */
export function diffJson(
  expected: unknown,
  actual: unknown,
  path = '',
  out: string[] = [],
): string[] {
  if (expected === actual) return out;
  const type = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
  if (type(expected) !== type(actual)) {
    out.push(`${path || '<root>'}：期望 ${type(expected)}，实际 ${type(actual)}`);
    return out;
  }
  if (type(expected) === 'array') {
    const a = expected as unknown[];
    const b = actual as unknown[];
    if (a.length !== b.length) out.push(`${path}：数组长度期望 ${a.length}，实际 ${b.length}`);
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) diffJson(a[i], b[i], `${path}[${i}]`, out);
    return out;
  }
  if (type(expected) === 'object') {
    const a = expected as Record<string, unknown>;
    const b = actual as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) {
      if (!(k in a)) out.push(`${path}.${k}：生成物独有（源未声明）`);
      else if (!(k in b)) out.push(`${path}.${k}：源已声明但生成物缺失`);
      else diffJson(a[k], b[k], `${path}.${k}`, out);
    }
    return out;
  }
  out.push(`${path}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  return out;
}

/** 文本生成物比对：按行给出首个差异位置 */
export function diffText(expected: string, actual: string | null, label: string): string[] {
  if (actual === null) return [`${label}：文件不存在（应提交生成物）`];
  if (expected === actual) return [];
  const a = expected.split('\n');
  const b = actual.split('\n');
  const out: string[] = [];
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) {
      out.push(`${label}:${i + 1}：期望 ${JSON.stringify(a[i] ?? '<无>')}，实际 ${JSON.stringify(b[i] ?? '<无>')}`);
      if (out.length >= 10) {
        out.push(`${label}：差异超过 10 行，仅列前 10 条`);
        break;
      }
    }
  }
  return out;
}

/** 解析 apps/api 的 ErrorCode 枚举，用于校验错误码唯一来源未漂移 */
export function parseErrorCodeEnum(source: string): Record<string, number> {
  const body = /export enum ErrorCode\s*\{([\s\S]*?)\}/.exec(source)?.[1];
  if (!body) return {};
  const result: Record<string, number> = {};
  for (const m of body.matchAll(/^\s*([A-Z_]+)\s*=\s*(-?\d+)\s*,?/gm)) {
    result[m[1]!] = Number(m[2]);
  }
  return result;
}
