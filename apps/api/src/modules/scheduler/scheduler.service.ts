import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '../../config/configuration';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { addDays, nowLocal, todayLocal } from '../../common/utils/datetime';
import { AddonReleaseService } from '../addons/addon-release.service';
import { ReconcileRunsService } from '../finance/reconcile-runs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrdersService } from '../orders/orders.service';
import { StaffAttendanceService } from '../staff/staff-attendance.service';
import { StaffGapService } from '../staff/staff-gap.service';
import { StaffTasksService } from '../staff/staff-tasks.service';

const SWEEP_INTERVAL_MS = 30_000;
/** N-18 关注门店新场次：每日 10:00 后扫描一次（B2.5 C-11） */
const FAVORITE_SCAN_HOUR = 10;

/**
 * V1 单实例轻量调度：定时兜底清理支付超时订单与到期未成局拼场。
 * 同时订单查询/支付会做惰性回收（OrdersService.expireDueOrders），
 * 定时任务只负责无人访问时的兜底；扩容前需外置为独立任务调度。
 *
 * V2 边界：本模块只负责“时间驱动”，通知发送由 NotificationsModule 承担，
 * 后续接入消息队列时把 sweep 替换为队列消费者即可，业务 service 不感知。
 */
@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Scheduler');
  private timer?: NodeJS.Timeout;
  private running = false;
  /** 员工缺下班卡日结的已处理日期（每日 00:10 后跑一次） */
  private lastAttendanceSettleDate = '';
  /** 日终对账的已处理日期（每日 00:10 后对昨日跑一次） */
  private lastReconcileDate = '';
  /** 已执行 N-18 扫描的日期（YYYY-MM-DD），保证每日只跑一次 */
  private favoriteScanDay: string | null = null;

  constructor(
    private readonly ordersService: OrdersService,
    private readonly notifications: NotificationsService,
    private readonly staffTasks: StaffTasksService,
    private readonly staffAttendance: StaffAttendanceService,
    private readonly idempotency: IdempotencyService,
    private readonly staffGap: StaffGapService,
    private readonly addonRelease: AddonReleaseService,
    private readonly reconcileRuns: ReconcileRunsService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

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
      // 开场前 2 小时提醒（N-05），按订单幂等，重复扫描不会重复落库
      const reminded = await this.ordersService.sendClassReminders();
      if (reminded > 0) {
        this.logger.log(`已发送开场提醒 ${reminded} 条`);
      }

      // 拼场截止前 2h / 30min 站内提醒（N-02 / N-03），按 bizKey 幂等
      const groupReminded = await this.notifications.scanGroupReminders();
      if (groupReminded > 0) {
        this.logger.log(`已发送拼场提醒 ${groupReminded} 条`);
      }

      // B2.6-2b：开场前 24h 角色确认（N-20），按订单幂等
      const castReminded = await this.notifications.scanCharacterAssignedReminders();
      if (castReminded > 0) {
        this.logger.log(`已发送角色确认提醒 ${castReminded} 条`);
      }

      // 退款消费者：REFUND_WORKER_ENABLED=false 时跳过，仅保留人工 QUEUE + 监控。
      if (this.configService.get('refund.workerEnabled', { infer: true })) {
        const refunded = await this.ordersService.processDueRefunds();
        if (refunded > 0) {
          this.logger.log(`退款 worker 处理 ${refunded} 条`);
        }
      }

      // 人工兜底监控：worker 关闭或失败时，滞留退款必须可见。
      const backlog = await this.ordersService.refundBacklog();
      if (backlog.pending > 0 || backlog.stuckOrders > 0) {
        this.logger.warn(
          `退款滞留：待处理退款单 ${backlog.pending} 条，REFUNDING 超时订单 ${backlog.stuckOrders} 条`,
        );
      }

      // 幂等记录兜底：PROCESSING 超时置 FAILED，避免进程崩溃后同 Key 永久 409
      const staleKeys = await this.idempotency.cleanupStaleProcessing(30);
      if (staleKeys > 0) {
        this.logger.log(`清理超时幂等记录 ${staleKeys} 条`);
      }

      // B2.7-3 线上预订兜底：开场仍未到店/未确认的预订自动取消并释放容量（未收款，不退款）
      const expiredReservations = await this.addonRelease.expireOnlineReservations(nowLocal());
      if (expiredReservations > 0) {
        this.logger.log(`释放超时未到店预订 ${expiredReservations} 条`);
      }

      // 员工冲突挂起到期释放（OPEN + conflict_hold=PENDING → RELEASED）
      const released = await this.staffTasks.releaseExpiredHolds();
      if (released > 0) {
        this.logger.log(`冲突挂起到期释放 ${released} 条`);
      }

      // 员工缺下班卡日结：每日 00:10 后跑一次
      await this.settleStaffAttendance();

      // B3-2b 日终对账：每日 00:10 后对昨日全部营业门店跑一次（心跳由批次推导）
      await this.settleDailyReconcile();

      // B2.5 ⑤：爽约记分（只改 attendance_status，不改 task.status）+ 完成记分 + 开场前 2h 缺口汇总
      const noShows = await this.staffGap.scanNoShow();
      if (noShows > 0) {
        this.logger.log(`NPC 爽约记分 ${noShows} 条`);
      }
      const completed = await this.staffGap.scanCompleted();
      if (completed > 0) {
        this.logger.log(`NPC 完成记分 ${completed} 条`);
      }
      const gapAlerts = await this.staffGap.scanGapAlerts();
      if (gapAlerts > 0) {
        this.logger.log(`NPC 缺口汇总提醒 ${gapAlerts} 个场次`);
      }

      await this.scanFavoritesOncePerDay();
    } catch (error) {
      this.logger.warn(`到期清理失败：${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async settleStaffAttendance(): Promise<void> {
    const today = todayLocal();
    if (this.lastAttendanceSettleDate === today) {
      return;
    }
    if (nowLocal() < `${today} 00:10:00`) {
      return;
    }
    const settled = await this.staffAttendance.settleMissingOuts();
    this.lastAttendanceSettleDate = today;
    if (settled > 0) {
      this.logger.log(`员工缺下班卡日结 ${settled} 条`);
    }
  }

  /**
   * B3-2b 日终对账：每日 00:10 后对昨日全部营业门店执行一次。
   * 单店失败不影响其他店（整体 PARTIAL），失败由 ReconcileRunsService 写审计告警；
   * 页面通过批次推导的心跳判断任务是否滞后。RECONCILE_DAILY_ENABLED=false 时关闭。
   */
  private async settleDailyReconcile(): Promise<void> {
    if (!this.configService.get('reconcile.dailyEnabled', { infer: true })) {
      return;
    }
    const today = todayLocal();
    if (this.lastReconcileDate === today) {
      return;
    }
    if (nowLocal() < `${today} 00:10:00`) {
      return;
    }
    this.lastReconcileDate = today;
    const bizDate = addDays(today, -1).slice(0, 10);
    const summary = await this.reconcileRuns.runDaily(bizDate);
    if (summary.failedShops.length === 0) {
      this.logger.log(`日终对账完成 ${summary.results.length} 家门店（${bizDate}）`);
    }
  }

  /** 关注门店新场次（N-18）：每日 10:00 后首次扫描，当日不重复 */
  private async scanFavoritesOncePerDay(): Promise<void> {
    const today = todayLocal();
    if (this.favoriteScanDay === today) {
      return;
    }
    if (Number(nowLocal().slice(11, 13)) < FAVORITE_SCAN_HOUR) {
      return;
    }
    this.favoriteScanDay = today;
    const sent = await this.notifications.scanFavoriteNewSlots();
    if (sent > 0) {
      this.logger.log(`已发送关注门店新场次提醒 ${sent} 条`);
    }
  }
}
