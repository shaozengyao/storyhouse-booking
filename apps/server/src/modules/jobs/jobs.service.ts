import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OrdersService } from '../orders/orders.service';

const SWEEP_INTERVAL_MS = 30_000;

/**
 * V1 单实例轻量调度：定时兜底清理支付超时订单与到期未成局拼场。
 * 同时订单查询/支付会做惰性回收（OrdersService.expireDueOrders），
 * 定时任务只负责无人访问时的兜底；扩容前需外置为独立任务调度。
 */
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Jobs');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly ordersService: OrdersService) {}

  onModuleInit(): void {
    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  private async sweep(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      const affected = await this.ordersService.expireDueOrders();
      if (affected > 0) {
        this.logger.log(`已清理到期订单/拼场 ${affected} 条`);
      }
    } catch (error) {
      this.logger.warn(`到期清理失败：${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
