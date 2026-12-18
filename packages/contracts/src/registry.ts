/**
 * 契约登记类型与公共工具。
 *
 * 端点登记文件（src/endpoints/*.ts）只声明「现网是什么」，不承载实现；
 * OpenAPI JSON 与 TS 类型都由这里派生（scripts/generate.mjs），不允许手改生成物。
 */
import { z } from 'zod';
import { STATUS_TO_ERROR_CODE, type ErrorCodeName } from './common/errors.js';

export type HttpMethod = 'GET' | 'POST';

/** 鉴权口径：public 公开、player 玩家、staff 员工、platform 平台运营、store 门店侧 */
export type AuthKind = 'public' | 'player' | 'staff' | 'platform' | 'store';

export interface AuthSpec {
  kind: AuthKind;
  /** 控制器 @Roles 声明的角色（原样登记，便于后续权限矩阵复用） */
  roles?: readonly string[];
  /** 控制器 @RequirePermission 声明的权限码 */
  permissions?: readonly string[];
}

export interface RequestSpec {
  query?: z.ZodObject<z.ZodRawShape>;
  params?: z.ZodObject<z.ZodRawShape>;
  body?: z.ZodObject<z.ZodRawShape> | null;
}

export interface ResponseSpec {
  status: number;
  schema: z.ZodType;
  description?: string;
  /** 成功响应媒体类型，默认 application/json；二进制路由声明实际图片类型 */
  mediaType?: string;
}

export interface ErrorSpec {
  status: number;
  code: ErrorCodeName;
  description?: string;
}

export interface ContractEndpoint {
  method: HttpMethod;
  /** 同一处理函数挂载的全部路径（含 /api 前缀），如订单同时挂 3 个命名空间 */
  paths: readonly string[];
  summary: string;
  tag: string;
  controller: string;
  handler: string;
  source: string;
  auth: AuthSpec;
  request: RequestSpec;
  success: ResponseSpec;
  errors: readonly ErrorSpec[];
}

/** 把 HTTP 状态码列表转成登记用的错误项（业务码由统一映射决定） */
export function errorsOf(statuses: readonly number[]): ErrorSpec[] {
  return [...new Set(statuses)]
    .sort((a, b) => a - b)
    .map((status) => {
      const code = STATUS_TO_ERROR_CODE[status];
      if (!code) throw new Error(`未登记的错误状态码：${status}`);
      return { status, code };
    });
}

/** 查询串字段：HTTP 查询参数一律以字符串到达，服务层自行转换 */
export function queryOf(names: readonly string[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const name of names) shape[name] = z.string().optional();
  return z.object(shape);
}

/** 路径参数：均为字符串 */
export function paramsOf(names: readonly string[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const name of names) shape[name] = z.string();
  return z.object(shape);
}

const pascal = (value: string) =>
  value
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');

/**
 * operationId：由具体路径 + 处理函数名派生，保证同一路径多命名空间也唯一。
 * 例：GET /api/store/orders + list → store.orders.list
 */
export function operationIdFor(method: HttpMethod, path: string, handler: string): string {
  const segments = path
    .replace(/^\/api\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((segment) => (segment.startsWith(':') ? `by${pascal(segment.slice(1))}` : segment.replace(/[^A-Za-z0-9_-]/g, '-')));
  const base = segments.length ? segments.join('.') : 'root';
  return `${base}.${handler}${method === 'GET' ? '' : `_${method.toLowerCase()}`}`;
}

export interface ExpandedOperation {
  endpoint: ContractEndpoint;
  method: HttpMethod;
  path: string;
  operationId: string;
}

/** 将登记展开为「一条路径一个操作」，供 OpenAPI 生成与校验共用 */
export function expandOperations(endpoints: readonly ContractEndpoint[]): ExpandedOperation[] {
  const list: ExpandedOperation[] = [];
  for (const endpoint of endpoints) {
    for (const path of endpoint.paths) {
      list.push({
        endpoint,
        method: endpoint.method,
        path,
        operationId: operationIdFor(endpoint.method, path, endpoint.handler),
      });
    }
  }
  return list.sort((a, b) => `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`));
}

/** 登记自检：唯一性、路径前缀、参数声明、错误码映射。返回问题列表（空 = 通过） */
export function validateEndpoints(endpoints: readonly ContractEndpoint[]): string[] {
  const problems: string[] = [];
  const seen = new Map<string, ContractEndpoint>();
  for (const endpoint of endpoints) {
    if (endpoint.method !== 'GET' && endpoint.method !== 'POST') {
      problems.push(`${endpoint.handler}：仅允许 GET/POST，实际 ${endpoint.method}`);
    }
    if (endpoint.paths.length === 0) problems.push(`${endpoint.handler}：未登记任何路径`);
    if (!endpoint.summary.trim()) problems.push(`${endpoint.handler}：缺少 summary`);
    for (const path of endpoint.paths) {
      if (!path.startsWith('/api/')) problems.push(`${endpoint.handler}：路径缺少 /api 前缀（${path}）`);
      const key = `${endpoint.method} ${path}`;
      if (seen.has(key)) problems.push(`重复登记：${key}`);
      seen.set(key, endpoint);

      // 路径参数既支持 `:id`，也支持通配参数 `*path`（如公开媒体 /api/media/*path）
      const pathParams = [...path.matchAll(/[:*]([A-Za-z0-9_]+)/g)].map((m) => m[1]!);
      const declared = new Set(Object.keys(endpoint.request.params?.shape ?? {}));
      for (const name of pathParams) {
        if (!declared.has(name)) {
          problems.push(`${key}：路径参数 :${name} 未在 request.params 声明`);
        }
      }
      for (const name of declared) {
        if (!pathParams.includes(name)) {
          problems.push(`${key}：request.params 声明了不存在的路径参数 ${name}`);
        }
      }
    }
    if (![200, 201, 202, 204].includes(endpoint.success.status)) {
      problems.push(`${endpoint.handler}：成功状态码只登记 200/201/202/204`);
    }
    if (endpoint.errors.length === 0) problems.push(`${endpoint.handler}：未登记错误码`);
    for (const error of endpoint.errors) {
      if (error.status < 400) problems.push(`${endpoint.handler}：错误状态码必须 ≥400`);
      if (STATUS_TO_ERROR_CODE[error.status] !== error.code) {
        problems.push(
          `${endpoint.handler}：${error.status} 对应业务码应为 ${STATUS_TO_ERROR_CODE[error.status]}，登记为 ${error.code}`,
        );
      }
    }
  }
  return problems;
}
