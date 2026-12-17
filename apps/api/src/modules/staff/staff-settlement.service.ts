import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { StaffContextService } from './staff-context.service';
import { settlementOf, standbyMinutes, waitReferenceFee } from './staff-p0.util';

/**
 * 按场结算单（NPC-06 / 4.8）：只读、仅本人、税前口径。
 * 场费 + 妆造 + 交通计入合计；等戏按 Q-NPC-03 只展示参考金额，不计费、不代发。
 * 合计由明细汇总得出，接口显式返回 detailSum/total/consistent，前端再做一次校验。
 */
@Injectable()
export class StaffSettlementService {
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
      `SELECT k.id, k.shop_id AS shopId, sh.name AS shopName, k.slot_id AS slotId, k.status,
              k.role_type AS roleType, k.character_name AS characterName, k.costume_note AS costumeNote,
              k.fee_amount AS feeAmount, k.fee_base AS feeBase, k.fee_makeup AS feeMakeup,
              k.fee_wait AS feeWait, k.fee_transport AS feeTransport,
              COALESCE(src.standby_rate, 0) AS standbyRate,
              s.start_at AS startAt, s.end_at AS endAt, t.name AS themeName, r.name AS roomName
         FROM task k
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         JOIN shop sh ON sh.id = k.shop_id
         LEFT JOIN shop_rule_config src ON src.shop_id = k.shop_id
        WHERE k.staff_id = ? AND k.status IN ('DONE','SETTLING','SETTLED')
          AND s.start_at >= ? AND s.start_at < ?
        ORDER BY s.start_at DESC, k.id`,
      [context.staffId, `${start} 00:00:00`, `${end} 00:00:00`],
    );

    const logs = await this.loadLogs(rows.map((row) => Number(row.id)));
    const items = rows.map((row) => this.toItem(row, logs.get(Number(row.id)) ?? []));
    const totalAmount = items.reduce((sum, item) => sum + item.total, 0);
    const waitReferenceTotal = items.reduce((sum, item) => sum + item.waitReference, 0);
    const settledAmount = items
      .filter((item) => item.status === 'SETTLED')
      .reduce((sum, item) => sum + item.total, 0);

    return {
      month: period,
      items,
      totalAmount,
      totalCount: items.length,
      settledAmount,
      waitReferenceTotal,
      consistent: items.every((item) => item.consistent),
      notice: '场费 + 妆造 + 交通计入合计；等戏默认不计费，仅展示参考金额；实际以门店结算为准',
    };
  }

  async detail(user: AuthUser, taskId: number) {
    const context = await this.context.resolve(user);
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT k.id, k.staff_id AS staffId, k.shop_id AS shopId, sh.name AS shopName,
              k.slot_id AS slotId, k.status,
              k.role_type AS roleType, k.character_name AS characterName, k.costume_note AS costumeNote,
              k.fee_amount AS feeAmount, k.fee_base AS feeBase, k.fee_makeup AS feeMakeup,
              k.fee_wait AS feeWait, k.fee_transport AS feeTransport,
              COALESCE(src.standby_rate, 0) AS standbyRate,
              s.start_at AS startAt, s.end_at AS endAt, t.name AS themeName, r.name AS roomName
         FROM task k
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         JOIN shop sh ON sh.id = k.shop_id
         LEFT JOIN shop_rule_config src ON src.shop_id = k.shop_id
        WHERE k.id = ?`,
      [taskId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '任务不存在' });
    }
    if (Number(row.staffId) !== context.staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能查看自己的结算单' });
    }
    const logs = await this.loadLogs([taskId]);
    const item = this.toItem(row, logs.get(taskId) ?? []);
    return {
      ...item,
      formula:
        `场费 ${item.feeBase} + 妆造 ${item.feeMakeup} + 交通 ${item.feeTransport} = ${item.total}（分）；` +
        `等戏 ${item.waitMinutes} 分钟参考 ${item.waitReference} 分，默认不计费`,
      checkedAt: toIso(nowLocal()),
    };
  }

  private async loadLogs(taskIds: number[]) {
    const map = new Map<number, Array<{ event: string; occurredAt: string }>>();
    if (!taskIds.length) {
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT task_id AS taskId, event, occurred_at AS occurredAt
         FROM task_time_log
        WHERE task_id IN (${taskIds.map(() => '?').join(',')})
        ORDER BY occurred_at, id`,
      taskIds,
    );
    for (const row of rows) {
      const taskId = Number(row.taskId);
      const list = map.get(taskId) ?? [];
      list.push({ event: String(row.event), occurredAt: toIso(row.occurredAt as string) ?? '' });
      map.set(taskId, list);
    }
    return map;
  }

  private toItem(row: Record<string, unknown>, logs: Array<{ event: string; occurredAt: string }>) {
    const minutes = standbyMinutes(logs, nowLocal());
    const rate = Number(row.standbyRate ?? 0);
    const waitReference = Math.max(Number(row.feeWait ?? 0), waitReferenceFee(rate, minutes));
    const view = settlementOf({
      feeBase: Number(row.feeBase ?? row.feeAmount ?? 0),
      feeMakeup: Number(row.feeMakeup ?? 0),
      feeTransport: Number(row.feeTransport ?? 0),
      feeWait: waitReference,
    });
    const status = this.settleStatus(String(row.status));
    return {
      taskId: String(row.id),
      shopId: String(row.shopId),
      shopName: row.shopName,
      slotId: String(row.slotId),
      themeName: row.themeName,
      roomName: row.roomName,
      roleType: row.roleType,
      characterName: row.characterName,
      costumeNote: row.costumeNote,
      startAt: toIso(row.startAt as string),
      endAt: toIso(row.endAt as string),
      status,
      statusLabel: this.settleLabel(status),
      feeBase: Number(row.feeBase ?? row.feeAmount ?? 0),
      feeMakeup: Number(row.feeMakeup ?? 0),
      feeTransport: Number(row.feeTransport ?? 0),
      waitMinutes: minutes,
      waitReference,
      waitCounted: false,
      lines: view.lines,
      detailSum: view.detailSum,
      total: view.total,
      consistent: view.consistent,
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

  private settleLabel(status: 'DONE' | 'SETTLING' | 'SETTLED'): string {
    if (status === 'SETTLING') {
      return '结算中';
    }
    if (status === 'SETTLED') {
      return '已结算';
    }
    // DONE 表示“本场已完成、结算单未开始”，不是等门店确认某件事，口径与我的收入一致
    return '待结算';
  }
}
