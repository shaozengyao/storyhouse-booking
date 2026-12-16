import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** 分配/改派：门店把一个角色给到某单 */
export class AssignCastDto {
  @IsString()
  @Matches(/^\d+$/, { message: '角色参数不合法' })
  characterId!: string;

  @IsString()
  @Matches(/^\d+$/, { message: '订单参数不合法' })
  orderId!: string;
}

/** 释放：必须写原因，玩家端会原样看到 */
export class ReleaseCastDto {
  @IsString()
  @Matches(/^\d+$/, { message: '订单参数不合法' })
  orderId!: string;

  @IsString()
  @MinLength(2, { message: '请填写释放原因（至少 2 个字）' })
  @MaxLength(100, { message: '释放原因最多 100 个字' })
  reason!: string;
}

/** 玩家申请更换：原因可选，门店在选角工作台能看到 */
export class ChangeCastRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '更换原因最多 100 个字' })
  reason?: string;
}
