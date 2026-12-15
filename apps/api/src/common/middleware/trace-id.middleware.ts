import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { runWithTraceId } from '../trace/trace.storage';

const TRACE_HEADER = 'x-trace-id';

/**
 * 为每个请求生成/透传 traceId，供日志、错误响应与前端排障使用。
 */
export function traceIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header(TRACE_HEADER);
  const traceId = incoming && incoming.length <= 64 ? incoming : randomUUID();

  res.setHeader(TRACE_HEADER, traceId);
  runWithTraceId(traceId, next);
}
