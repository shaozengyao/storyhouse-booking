import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { ErrorCode } from '../enums/error-code.enum';
import { getTraceId } from '../trace/trace.storage';

/**
 * 表单校验过滤器：块 ④ 的主题/场地/审核表单要求「必填缺失 / 字段校验失败返回 422」。
 * 仅作用于新控制器，把 class-validator 产生的 400 转成 422；
 * 路径参数等非表单错误仍保持 400，避免影响既有接口语义。
 */
@Catch(BadRequestException)
export class FormValidationFilter implements ExceptionFilter {
  catch(exception: BadRequestException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const payload = exception.getResponse();
    const body =
      typeof payload === 'string'
        ? { message: payload }
        : (payload as Record<string, unknown>);
    const rawMessage = body.message;
    const traceId = getTraceId();

    if (Array.isArray(rawMessage)) {
      response.status(422).json({
        code: ErrorCode.UNPROCESSABLE_ENTITY,
        message: String(rawMessage[0] ?? '请求参数错误'),
        data: { errors: rawMessage },
        traceId,
      });
      return;
    }

    const message =
      typeof rawMessage === 'string' ? rawMessage : exception.message || '请求参数错误';
    response.status(400).json({
      code: ErrorCode.BAD_REQUEST,
      message,
      data: body.data ?? null,
      traceId,
    });
  }
}
