import { IsOptional, IsString, MaxLength } from 'class-validator';

export class DeclineTaskDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '拒单原因不超过 200 字' })
  reason?: string;
}
