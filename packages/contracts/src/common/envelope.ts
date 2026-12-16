/**
 * 响应信封与通用 schema。
 *
 * 现网所有成功/失败响应都由 apps/api 的 ResponseInterceptor / AllExceptionsFilter 包成
 * `{ code, message, data, traceId }`，契约侧统一从这里取信封，避免各端点自行描述。
 */
import { z } from 'zod';
import { ERROR_CODES } from './errors.js';

/** 任意 JSON 对象（结构尚未收敛的聚合响应先按此登记） */
export const jsonObject = () => z.looseObject({});

/** 任意 JSON 值 */
export const jsonValue = () => z.unknown();

/** 同构数组（如每日特惠列表） */
export const jsonArray = <T extends z.ZodType>(item: T) => z.array(item);

/** 分页外壳：现网列表统一返回 { list, total, page, pageSize } */
export function paged<T extends z.ZodType>(item: T) {
  return z.looseObject({
    list: z.array(item),
    total: z.number(),
    page: z.number(),
    pageSize: z.number(),
  });
}

/** 统一成功信封 */
export function envelope<T extends z.ZodType>(data: T) {
  return z.looseObject({
    code: z.literal(ERROR_CODES.OK),
    message: z.literal('ok'),
    data,
    traceId: z.string().optional(),
  });
}

/** 统一失败信封（字段与 AllExceptionsFilter 输出一致） */
export const errorEnvelope = () =>
  z.looseObject({
    code: z.number(),
    message: z.string(),
    data: z.unknown().optional(),
    traceId: z.string().optional(),
  });

/** 无响应体（204） */
export const noContent = () => z.null();
