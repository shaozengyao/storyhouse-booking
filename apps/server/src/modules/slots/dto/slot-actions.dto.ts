import { IsOptional, IsString, MaxLength } from 'class-validator';

export class SlotReasonDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '原因不超过 200 字' })
  reason?: string;
}

export class CancelSlotDto extends SlotReasonDto {}
export class ForceConfirmDto extends SlotReasonDto {}
export class DissolveGroupDto extends SlotReasonDto {}
