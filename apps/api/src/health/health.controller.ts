import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { ErrorCode } from '../common/enums/error-code.enum';
import { HealthResult, HealthService } from './health.service';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  /** 存活探针：服务与依赖状态 */
  @Get()
  check(): Promise<HealthResult> {
    return this.healthService.check();
  }

  /** 就绪探针：数据库不可用时返回 503，供容器编排使用 */
  @Get('ready')
  async ready(): Promise<HealthResult> {
    const result = await this.healthService.check();

    if (result.db.status === 'down') {
      throw new ServiceUnavailableException({
        code: ErrorCode.SERVICE_UNAVAILABLE,
        message: '依赖服务未就绪，请稍后重试',
        data: result,
      });
    }

    return result;
  }
}
