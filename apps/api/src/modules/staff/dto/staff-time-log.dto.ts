import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { TASK_TIME_EVENTS, type TaskTimeEvent } from '../staff-p0.util';

export class CreateTimeLogDto {
  @IsIn(TASK_TIME_EVENTS as unknown as string[], {
    message: '事件仅支持到场/妆造/就绪/等戏/开演/收工',
  })
  event!: TaskTimeEvent;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '备注不超过 200 字' })
  note?: string;
}
