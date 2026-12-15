import { IsIn, IsInt, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { SUBSCRIPTION_TEMPLATE_CODES } from '../subscription-templates';

export class GrantSubscriptionDto {
  @IsIn(SUBSCRIPTION_TEMPLATE_CODES as unknown as string[], { message: '订阅模板不存在' })
  templateCode!: string;

  @IsIn(['ACCEPT', 'REJECT'], { message: 'action 仅支持 ACCEPT/REJECT' })
  action!: 'ACCEPT' | 'REJECT';

  @IsOptional()
  @IsString()
  @Matches(/^N-\d{2}$/, { message: '场景码格式应为 N-xx' })
  sceneCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  sourcePage?: string;
}

export class TestSubscriptionDto {
  @IsIn(SUBSCRIPTION_TEMPLATE_CODES as unknown as string[], { message: '订阅模板不存在' })
  templateCode!: string;

  @IsOptional()
  @IsInt()
  receiverId?: number;
}
