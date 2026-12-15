import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ErrorCode } from '../enums/error-code.enum';
import type { ApiResponse } from '../interfaces/api-response.interface';
import { getTraceId } from '../trace/trace.storage';

interface NormalizedError {
  status: number;
  code: number;
  message: string;
  data: unknown;
  stack?: string;
}

function mapStatusToCode(status: number): number {
  const mapping: Record<number, ErrorCode> = {
    [HttpStatus.BAD_REQUEST]: ErrorCode.BAD_REQUEST,
    [HttpStatus.UNAUTHORIZED]: ErrorCode.UNAUTHORIZED,
    [HttpStatus.FORBIDDEN]: ErrorCode.FORBIDDEN,
    [HttpStatus.NOT_FOUND]: ErrorCode.NOT_FOUND,
    [HttpStatus.METHOD_NOT_ALLOWED]: ErrorCode.METHOD_NOT_ALLOWED,
    [HttpStatus.CONFLICT]: ErrorCode.CONFLICT,
    [HttpStatus.UNPROCESSABLE_ENTITY]: ErrorCode.UNPROCESSABLE_ENTITY,
    [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.TOO_MANY_REQUESTS,
    [HttpStatus.NOT_IMPLEMENTED]: ErrorCode.NOT_IMPLEMENTED,
    [HttpStatus.SERVICE_UNAVAILABLE]: ErrorCode.SERVICE_UNAVAILABLE,
  };

  return mapping[status] ?? ErrorCode.INTERNAL_SERVER_ERROR;
}

/**
 * 统一异常响应：{ code, message, data, traceId }
 * 4xx 记录 warn，5xx 记录 error + 堆栈；响应中不暴露堆栈与 SQL。
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();
    const error = this.normalize(exception);
    const traceId = getTraceId();

    const logMessage = `${request.method} ${request.originalUrl} -> ${error.status} code=${error.code} trace=${traceId ?? '-'} ${error.message}`;
    if (error.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(logMessage, error.stack);
    } else {
      this.logger.warn(logMessage);
    }

    const body: ApiResponse<unknown> = {
      code: error.code,
      message: error.message,
      data: error.data ?? null,
      traceId,
    };

    response.status(error.status).json(body);
  }

  private normalize(exception: unknown): NormalizedError {
    if (!(exception instanceof HttpException)) {
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: ErrorCode.INTERNAL_SERVER_ERROR,
        message: '服务器开小差了，请稍后重试',
        data: null,
        stack: exception instanceof Error ? exception.stack : undefined,
      };
    }

    const status = exception.getStatus();
    const payload = exception.getResponse();

    if (typeof payload === 'string') {
      return { status, code: mapStatusToCode(status), message: payload, data: null };
    }

    const body = payload as Record<string, unknown>;
    const rawMessage = body.message;
    const message = Array.isArray(rawMessage)
      ? String(rawMessage[0] ?? '请求参数错误')
      : typeof rawMessage === 'string'
        ? rawMessage
        : exception.message;

    return {
      status,
      code: typeof body.code === 'number' ? body.code : mapStatusToCode(status),
      message,
      data: Array.isArray(rawMessage) ? { errors: rawMessage } : (body.data ?? null),
    };
  }
}
