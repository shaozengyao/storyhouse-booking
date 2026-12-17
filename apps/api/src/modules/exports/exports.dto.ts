import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { EXPORT_TYPES, type ExportType } from './exports.constants';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** PS-21 生成导出任务；明文导出必须显式 confirmPlain（二次确认）。 */
export class CreateExportDto {
  @IsIn(EXPORT_TYPES, { message: '导出类型仅支持 ORDER/REFUND/ADDON/STAFF_TASK' })
  exportType!: ExportType;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId?: string;

  /**
   * 开始日期，可省略：省略时默认「昨天」（Asia/Shanghai）；
   * to 也省略时导出区间即昨天单日。
   */
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: '开始日期格式应为 YYYY-MM-DD' })
  from?: string;

  /** 结束日期，可省略：省略时默认与 from 相同（单日） */
  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: '结束日期格式应为 YYYY-MM-DD' })
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  keyword?: string;

  /** true=明文手机号；必须同时 confirmPlain=true，并单独写审计 */
  @IsOptional()
  @IsBoolean()
  plain?: boolean;

  @IsOptional()
  @IsBoolean()
  confirmPlain?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  idempotencyKey?: string;
}
