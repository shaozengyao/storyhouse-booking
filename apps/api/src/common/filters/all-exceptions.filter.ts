import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../audit/audit.service';
import { ErrorCode } from '../enums/error-code.enum';
import type { DeniedAuditRequest } from '../interfaces/denied-audit.interface';
import type { ApiResponse } from '../interfaces/api-response.interface';
import { getTraceId, hasAuditWritten } from '../trace/trace.storage';
import { clientIp } from '../utils/request-ip';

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

  constructor(private readonly audit: AuditService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();
    const error = this.normalize(exception);
    const traceId = getTraceId();

    if (error.status === HttpStatus.UNAUTHORIZED || error.status === HttpStatus.FORBIDDEN) {
      this.auditDenied(request, error);
    }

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

  /**
   * B3-2：导出中心/审计查询的越权访问必须留痕（AC-B32-02 / AC-B32-09）。
   * B3-3b：身份交叉调用（401/403）统一留痕（AC-B33-06），守卫在进入控制器前即返回，
   * 统一在这里补写审计，业务代码无需重复。
   * P2：平台守卫不再自行落库，只把专项意图挂到 request.deniedAudit（OPS_SCOPE_DENIED /
   * OPS_PERMISSION_DENIED / OPS_TOKEN_REVOKED），由这里写且只写一条，避免同 trace 双写。
   */
  private auditDenied(request: Request, error: NormalizedError): void {
    const path = (request.path ?? request.originalUrl ?? '').split('?')[0] ?? '';
    const user = (request as Request & { user?: AuthUser }).user;
    const at = new Date().toISOString();
    const intent = (request as Request & DeniedAuditRequest).deniedAudit;

    if (intent) {
      void this.audit.write({
        actor: user ?? null,
        action: intent.action,
        objectType: intent.objectType,
        objectId: intent.objectId,
        reason: intent.reason,
        appSource: intent.appSource,
        ip: clientIp(request),
        after: {
          ...(intent.after ?? {}),
          status: error.status,
          path,
          method: request.method,
          at,
        },
      });
      return;
    }

    // 业务层已在本请求内写过专项审计（如选角越权、平台登录失败），不再补写通用行
    if (hasAuditWritten()) {
      return;
    }

    const isExport = /(^|\/)store\/exports(?:\/|$)/.test(path);
    const isAudit = /(^|\/)store\/audit-logs(?:\/|$)/.test(path);

    if (error.status === HttpStatus.FORBIDDEN && (isExport || isAudit)) {
      const queryShop = Number(request.query?.shopId ?? request.body?.shopId ?? 0);
      const shopId = Number.isFinite(queryShop) && queryShop > 0
        ? queryShop
        : user?.shopIds?.length
          ? Number(user.shopIds[0])
          : null;
      const rawId = Number((request.params as Record<string, unknown> | undefined)?.id ?? 0);
      void this.audit.write({
        shopId,
        actor: user ?? null,
        action: isExport ? 'EXPORT_ACCESS_DENIED' : 'AUDIT_LOG_ACCESS_DENIED',
        objectType: isExport ? 'export' : 'audit_log',
        objectId: Number.isFinite(rawId) ? rawId : 0,
        reason: error.message,
        ip: clientIp(request),
        after: {
          result: 'DENIED',
          method: request.method,
          path,
          status: 403,
          at,
        },
      });
      return;
    }

    void this.audit.write({
      actor: user ?? null,
      action: error.status === HttpStatus.UNAUTHORIZED ? 'AUTH_REQUIRED' : 'ACCESS_DENIED',
      objectType: 'api.endpoint',
      objectId: 0,
      reason: error.message,
      ip: clientIp(request),
      after: {
        result: error.status === HttpStatus.UNAUTHORIZED ? 'UNAUTHENTICATED' : 'DENIED',
        method: request.method,
        path,
        status: error.status,
        scope: user?.scope ?? null,
        roles: user?.roles ?? null,
        at,
      },
    });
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
