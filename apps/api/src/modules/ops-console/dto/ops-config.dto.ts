import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  Min,
} from 'class-validator';

const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/;

/** OPS-05 模板新版本：编辑即新版本，提交后进入待审 */
export class TemplateVersionDto {
  @IsString()
  @MinLength(2, { message: '标题至少 2 个字' })
  @MaxLength(60, { message: '标题最多 60 个字' })
  title!: string;

  @IsString()
  @MinLength(2, { message: '正文至少 2 个字' })
  @MaxLength(500, { message: '正文最多 500 个字' })
  content!: string;

  @IsOptional()
  @IsString()
  @MaxLength(140, { message: '短信兜底最多 140 个字' })
  smsContent?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30, { message: '变量白名单最多 30 项' })
  @IsString({ each: true, message: '变量名必须是字符串' })
  variables?: string[];
}

/** 模板发布：版本号必须与当前版本一致 */
export class PublishTemplateDto {
  @Type(() => Number)
  @IsInt({ message: '版本号不合法' })
  @Min(1, { message: '版本号不合法' })
  version!: number;
}

/** OPS-06 运营位新建 */
export class CreateBannerDto {
  @IsIn(['PLATFORM', 'TENANT', 'SHOP'], { message: '作用域仅支持 PLATFORM/TENANT/SHOP' })
  scopeType!: 'PLATFORM' | 'TENANT' | 'SHOP';

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '租户 ID 不合法' })
  tenantId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId?: string;

  @IsIn(['MINI_HOME', 'MINI_SHOP', 'MINI_ACTIVITY'], { message: '位置不合法' })
  position!: 'MINI_HOME' | 'MINI_SHOP' | 'MINI_ACTIVITY';

  @IsString()
  @MinLength(2, { message: '标题至少 2 个字' })
  @MaxLength(60, { message: '标题最多 60 个字' })
  title!: string;

  @IsString()
  @MinLength(1, { message: '请填写素材地址' })
  @MaxLength(500, { message: '素材地址最多 500 个字符' })
  imageUrl!: string;

  @IsIn(['NONE', 'THEME', 'SLOT', 'ACTIVITY', 'PAGE'], { message: '跳转类型不合法' })
  linkType!: 'NONE' | 'THEME' | 'SLOT' | 'ACTIVITY' | 'PAGE';

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '跳转值最多 200 个字符' })
  linkValue?: string;

  @IsString()
  @Matches(DATETIME_PATTERN, { message: '生效时间格式不合法' })
  startAt!: string;

  @IsString()
  @Matches(DATETIME_PATTERN, { message: '失效时间格式不合法' })
  endAt!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '排序值不合法' })
  @Min(0, { message: '排序值不合法' })
  sortNo?: number;
}

/** OPS-07 新建平台账号 */
export class CreateAccountDto {
  @IsString()
  @MinLength(2, { message: '姓名至少 2 个字' })
  @MaxLength(40, { message: '姓名最多 40 个字' })
  name!: string;

  @IsString()
  @Matches(/^1\d{10}$/, { message: '手机号应为 11 位手机号' })
  phone!: string;

  @IsIn(
    ['PLATFORM_ADMIN', 'PLATFORM_OPS', 'CONTENT_REVIEWER', 'PLATFORM_CS', 'PLATFORM_FINANCE'],
    { message: '平台角色不合法' },
  )
  roleCode!: string;
}

/** 停用平台账号 */
export class DisableAccountDto {
  @IsString()
  @MinLength(3, { message: '停用原因至少 3 个字' })
  @MaxLength(200, { message: '停用原因最多 200 个字' })
  reason!: string;
}
