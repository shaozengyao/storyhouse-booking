import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PaymentCallbackDto, PrepayDto } from './dto/payment.dto';
import { PaymentsService } from './payments.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  /** 获取支付参数（V1 返回模拟参数） */
  @Post('prepay')
  @HttpCode(HttpStatus.OK)
  prepay(@CurrentUser() user: AuthUser, @Body() dto: PrepayDto) {
    return this.paymentsService.prepay(user, dto);
  }

  /** 支付回调（模拟微信回调，正式接入时替换为验签处理） */
  @Public()
  @Post('callback')
  @HttpCode(HttpStatus.OK)
  callback(@Body() dto: PaymentCallbackDto) {
    return this.paymentsService.callback(dto);
  }
}
