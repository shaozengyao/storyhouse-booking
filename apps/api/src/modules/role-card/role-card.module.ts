import { Module } from '@nestjs/common';
import { RoleCardService } from './role-card.service';

/** P1 角色卡发放：订单核销时写入，道具箱读取 */
@Module({
  providers: [RoleCardService],
  exports: [RoleCardService],
})
export class RoleCardModule {}
