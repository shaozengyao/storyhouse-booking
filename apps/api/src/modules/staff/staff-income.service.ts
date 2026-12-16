import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { StaffContextService } from './staff-context.service';

/**
 * 我的收入：只读、仅本人、税前口径。
 * 合计由明细汇总得出（合计=明细之和），不展示门店成本/分成/他人金额，不构成工资单。
 */
@Injectable()
export class StaffIncomeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly context: StaffContextService,
  ) {}

  async month(user: AuthUser, month?: string) {
    const context = await this.context.resolve(user);
    const period = /^\d{4}-\d{2}$/.test(month ?? '') ? String(month) : todayLocal().slice(0, 7);
    const start = `${period}-01`;
    const [year, monthNo] = period.split('-').map(Number);
    const end =
      monthNo === 12
        ? `${year + 1}-01-01`
        : `${year}-${String(monthNo + 1).padStart(2, '0')}-01`;

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT k.id, k.slot_id AS slotId, k.role_type AS roleType, k.fee_amount AS feeAmount,
              k.status, k.fee_type AS feeType, s.start_at AS startAt, s.end_at AS endAt,
              t.name AS themeName, r.name AS roomName
         FROM task k
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE k.staff_id = ? AND k.status IN ('DONE','SETTLING','SETTLED')
          AND s.start_at >= ? AND s.start_at < ?
        ORDER BY s.start_at DESC`,
      [context.staffId, `${start} 00:00:00`, `${end} 00:00:00`],
    );

    const items = rows.map((row) => ({
      taskId: String(row.id),
      slotId: String(row.slotId),
      themeName: row.themeName,
      roomName: row.roomName,
      roleType: row.roleType,
      startAt: toIso(row.startAt as string),
      endAt: toIso(row.endAt as string),
      amount: Number(row.feeAmount ?? 0),
      status: this.settleStatus(String(row.status)),
      statusLabel: this.settleLabel(String(row.status)),
    }));

    const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);
    return {
      month: period,
      items,
      totalAmount,
      totalCount: items.length,
      settledAmount: items.filter((item) => item.status === 'SETTLED').reduce((sum, item) => sum + item.amount, 0),
      notice: '仅为任务记录参考，不构成工资单；实际以门店结算为准',
    };
  }

  private settleStatus(dbStatus: string): 'DONE' | 'SETTLING' | 'SETTLED' {
    if (dbStatus === 'SETTLING') {
      return 'SETTLING';
    }
    if (dbStatus === 'SETTLED') {
      return 'SETTLED';
    }
    return 'DONE';
  }

  private settleLabel(dbStatus: string): string {
    if (dbStatus === 'SETTLING') {
      return '结算中';
    }
    if (dbStatus === 'SETTLED') {
      return '已结算';
    }
    return '待结算';
  }
}
