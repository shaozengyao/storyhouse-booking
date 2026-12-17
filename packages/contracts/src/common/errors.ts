/**
 * 业务错误码唯一来源。
 *
 * 与 apps/api/src/common/enums/error-code.enum.ts 逐项对齐（`npm run verify` 会校验，
 * 任何一侧改动而另一侧未同步都会失败）。规则：code = HTTP 状态码 * 100 + 序号，0 表示成功。
 */
export const ERROR_CODES = {
  OK: 0,
  BAD_REQUEST: 40000,
  UNAUTHORIZED: 40100,
  FORBIDDEN: 40300,
  CLIENT_VERSION_UNSUPPORTED: 40301,
  MINI_READONLY_MODE: 40302,
  NOT_FOUND: 40400,
  METHOD_NOT_ALLOWED: 40500,
  CONFLICT: 40900,
  UNPROCESSABLE_ENTITY: 42200,
  TOO_MANY_REQUESTS: 42900,
  INTERNAL_SERVER_ERROR: 50000,
  AUDIT_WRITE_FAILED: 50001,
  NOT_IMPLEMENTED: 50100,
  SERVICE_UNAVAILABLE: 50300,
} as const;

export type ErrorCodeName = keyof typeof ERROR_CODES;

/** HTTP 状态码 → 业务错误码（与 apps/api 的 AllExceptionsFilter 映射一致） */
export const STATUS_TO_ERROR_CODE: Record<number, ErrorCodeName> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_SERVER_ERROR',
  501: 'NOT_IMPLEMENTED',
  503: 'SERVICE_UNAVAILABLE',
};

/** 预置错误响应描述（OpenAPI 用），避免各端点各写一套文案 */
export const ERROR_DESCRIPTIONS: Record<ErrorCodeName, string> = {
  OK: '成功',
  BAD_REQUEST: '请求参数不合法',
  UNAUTHORIZED: '未登录或登录态失效',
  FORBIDDEN: '无权访问该资源',
  CLIENT_VERSION_UNSUPPORTED: '客户端版本过低，需强制更新',
  MINI_READONLY_MODE: '灰度只读模式，写操作已拦截',
  NOT_FOUND: '资源不存在',
  METHOD_NOT_ALLOWED: '请求方法不被支持',
  CONFLICT: '状态冲突或重复提交',
  UNPROCESSABLE_ENTITY: '业务校验未通过',
  TOO_MANY_REQUESTS: '请求过于频繁',
  INTERNAL_SERVER_ERROR: '服务器内部错误',
  AUDIT_WRITE_FAILED: '审计写入失败，操作已拒绝',
  NOT_IMPLEMENTED: '能力未开启',
  SERVICE_UNAVAILABLE: '依赖服务不可用',
};
