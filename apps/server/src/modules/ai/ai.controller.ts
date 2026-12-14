import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { ErrorCode } from '../../common/enums/error-code.enum';
import { NotImplementedException } from '@nestjs/common';

/**
 * AI 能力 V1 只做占位（PRD 10.2）：
 * 关闭试装开关、暴露入口文案、创建任务返回 501，前端据此展示“敬请期待”。
 */
@Controller('ai')
export class AiController {
  @Public()
  @Get('feature-flags')
  flags(@Query('shopId') shopId?: string) {
    return {
      shopId: shopId ?? null,
      tryonEnabled: false,
      aiScriptEnabled: false,
      tryonEntryText: 'AI 试装（敬请期待）',
      tryonNotice: 'V1 仅展示入口，正式能力在 V1.5 试点',
    };
  }

  @Public()
  @Post('tryon-tasks')
  @HttpCode(HttpStatus.NOT_IMPLEMENTED)
  createTryonTask(@Body() body: Record<string, unknown>) {
    throw new NotImplementedException({
      code: ErrorCode.NOT_IMPLEMENTED,
      message: 'AI 试装功能尚未开放，敬请期待 V1.5 试点',
      data: { received: body ?? null },
    });
  }
}
