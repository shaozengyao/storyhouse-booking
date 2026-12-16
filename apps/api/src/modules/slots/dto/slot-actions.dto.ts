import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class SlotReasonDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '原因不超过 200 字' })
  reason?: string;
}

export class CancelSlotDto extends SlotReasonDto {}
export class ForceConfirmDto extends SlotReasonDto {}
export class DissolveGroupDto extends SlotReasonDto {}

/** 开场：未到开场时间时需店长手动放行并填写原因 */
export class StartSlotDto extends SlotReasonDto {
  @IsOptional()
  @IsBoolean({ message: 'force 必须为布尔值' })
  force?: boolean;
}
