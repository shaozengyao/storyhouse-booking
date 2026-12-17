import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator';

/** 分配/改派：门店把一个角色给到某单 */
export class AssignCastDto {
  @IsString()
  @Matches(/^\d+$/, { message: '角色参数不合法' })
  characterId!: string;

  @IsString()
  @Matches(/^\d+$/, { message: '订单参数不合法' })
  orderId!: string;
}

/**
 * 释放：原因必填（≥2 字）。
 * 长度校验统一放在 service 返回 422（DTO 的 MinLength 会变 400，与错误码口径不一致）。
 */
export class ReleaseCastDto {
  @IsString()
  @Matches(/^\d+$/, { message: '订单参数不合法' })
  orderId!: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

/** 拒绝某单：原因必填（≥5 字），玩家端「未匹配」可见；长度校验同样在 service */
export class RejectCastDto {
  @IsString()
  @Matches(/^\d+$/, { message: '订单参数不合法' })
  orderId!: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

/** 玩家申请更换：原因可选，门店在选角工作台能看到 */
export class ChangeCastRequestDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

/** 门店处理玩家的更换申请：同意（释放旧角色）或拒绝（保留角色 + 原因） */
export class HandleChangeRequestDto {
  @IsString()
  @Matches(/^\d+$/, { message: '订单参数不合法' })
  orderId!: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

/**
 * 一键分配：默认跳过「门店已拒绝且晚于最后一次登记」的订单，
 * 店长二次确认后传 overrideReject=true 才覆盖拒绝决定。
 */
export class AutoAssignDto {
  @IsOptional()
  @IsBoolean()
  overrideReject?: boolean;
}

/** 撤销一键分配：不传批次则撤销本场最近一批 source=AUTO 的分配 */
export class UndoAutoAssignDto {
  @IsOptional()
  @IsString()
  autoBatchId?: string;
}
