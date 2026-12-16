import { IsIn, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { IMPORT_TYPES, type ImportType } from '../import-spec';

/** 导入预检（dry-run）：上传标准 CSV 文本，不写业务数据 */
export class ValidateImportDto {
  @IsString()
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId!: string;

  @IsIn(IMPORT_TYPES as unknown as string[], { message: '导入类型仅支持 THEME/ROOM/STAFF' })
  importType!: ImportType;

  @IsString()
  @MinLength(1, { message: '文件名必填' })
  @MaxLength(200, { message: '文件名过长' })
  fileName!: string;

  /** 标准收集表 CSV 明文，最大 2MB（约 500 行） */
  @IsString()
  @MinLength(1, { message: '文件内容为空' })
  content!: string;
}
