import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const TICKET_TYPES = [
  'REFUND_FAIL',
  'SUPPORT',
  'INSPECTION',
  'CONSISTENCY',
  'THEME_REVIEW',
] as const;

/** OPS-03 建单：type 沿用库内枚举（开户用 SUPPORT + subject 前缀 [开户]） */
export class CreateTicketDto {
  @IsIn(TICKET_TYPES as unknown as string[], { message: '工单类型不合法' })
  type!: (typeof TICKET_TYPES)[number];

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '订单 ID 不合法' })
  orderId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '退款单 ID 不合法' })
  refundId?: string;

  /** 主题审核转工单时携带；库内无 theme_id 列，写入描述前缀 */
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '主题 ID 不合法' })
  themeId?: string;

  @IsString()
  @MinLength(4, { message: '工单主题至少 4 个字' })
  @MaxLength(100, { message: '工单主题最多 100 个字' })
  subject!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: '工单描述最多 1000 个字' })
  description?: string;

  @IsOptional()
  @IsIn(['P0', 'P1', 'P2'], { message: '优先级仅支持 P0/P1/P2' })
  priority?: 'P0' | 'P1' | 'P2';
}

/** 指派 / 改派 */
export class AssignTicketDto {
  @IsString()
  @Matches(/^\d+$/, { message: '负责人 ID 不合法' })
  assigneeOpsUserId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '指派备注最多 500 个字' })
  note?: string;
}

/** 关闭：结论必填 5-300 字 */
export class CloseTicketDto {
  @IsString()
  @MinLength(5, { message: '关闭结论至少 5 个字' })
  @MaxLength(300, { message: '关闭结论最多 300 个字' })
  closeNote!: string;
}
