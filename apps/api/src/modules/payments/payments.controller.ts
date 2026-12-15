import { Body, Controller, Headers, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { MockSettleDto, PaymentCallbackDto, PrepayDto } from './dto/payment.dto';
import { PaymentsService } from './payments.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  /** 获取支付参数（mock 仅在非生产且 PAYMENT_PROVIDER=mock 时可用） */
  @Post('prepay')
  @HttpCode(HttpStatus.OK)
  prepay(@CurrentUser() user: AuthUser, @Body() dto: PrepayDto) {
    return this.paymentsService.prepay(user, dto);
  }

  /**
   * 支付回调（服务端到服务端）。
   * 虽不依赖用户 Token，但必须携带 HMAC 签名与时间戳；无签名一律 401。
   */
  @Public()
  @Post('callback')
  @HttpCode(HttpStatus.OK)
  callback(
    @Body() dto: PaymentCallbackDto,
    @Headers('x-pay-timestamp') timestamp?: string,
    @Headers('x-pay-signature') signature?: string,
  ) {
    return this.paymentsService.callback(dto, { timestamp, signature });
  }

  /**
   * 演示环境专用：登录玩家对自己的订单发起服务端模拟支付。
   * 仅 PAYMENT_PROVIDER=mock 且非生产可用；生产环境与匿名请求一律拒绝。
   */
  @Post('mock/settle')
  @Roles(Role.PLAYER)
  @HttpCode(HttpStatus.OK)
  mockSettle(@CurrentUser() user: AuthUser, @Body() dto: MockSettleDto) {
    return this.paymentsService.mockSettle(user, dto);
  }
}
