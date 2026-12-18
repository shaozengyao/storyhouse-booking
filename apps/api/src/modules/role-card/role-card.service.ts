import { Injectable } from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { DatabaseService } from '../../database/database.service';
import { nowLocal } from '../../common/utils/datetime';

export interface RoleCardRecord {
  orderId: number;
  slotId: number;
  shopId: number;
  characterId: number;
  cardNo: string;
  assetUrl: string | null;
  status: 'ISSUED' | 'VOID';
  issuedAt: string;
  voidedAt: string | null;
  name: string;
  archetype: string;
  summary: string;
  fitTags: string;
  portraitUrl: string | null;
  sortNo: number;
  characterCount: number;
}

interface CastForCardRow {
  characterId: number;
  portraitUrl: string | null;
  sortNo: number;
  characterCount: number;
}

/**
 * P1 角色卡发放：一单一张、固定发放、不抽卡。
 * 发放来源只取 slot_character_cast 当前生效行 + theme_character 真实资料；
 * 无生效角色时不发卡，由玩家端显示「角色卡正在准备」。
 */
@Injectable()
export class RoleCardService {
  constructor(private readonly db: DatabaseService) {}

  /** 核销成功时在同一事务内调用；重复核销 / 重复调用不会产生第二张卡 */
  async issueForOrder(
    runner: QueryRunner,
    order: { orderId: number; slotId: number; shopId: number },
    issuedAt: string = nowLocal(),
  ): Promise<boolean> {
    const castRows = (await runner.query(
      `SELECT c.character_id AS characterId, ch.portrait_url AS portraitUrl,
              ch.sort_no AS sortNo,
              (SELECT COUNT(*) FROM theme_character tc
                WHERE tc.theme_id = ch.theme_id AND tc.status = 'ONLINE') AS characterCount
         FROM slot_character_cast c
         JOIN theme_character ch ON ch.id = c.character_id
        WHERE c.order_id = ? AND c.active_flag = 1 AND c.status = 'ASSIGNED'
        ORDER BY c.id DESC
        LIMIT 1`,
      [order.orderId],
    )) as CastForCardRow[];
    const cast = castRows[0];
    if (!cast) return false;

    const total = Math.max(1, Number(cast.characterCount ?? 1));
    const index = Math.min(total, Math.max(1, Number(cast.sortNo ?? 0) + 1));
    const pad = (value: number) => String(value).padStart(2, '0');

    // 固定发放：已存在时只恢复状态，不改角色/卡号/首次发放时点
    await runner.query(
      `INSERT INTO order_role_card
         (order_id, slot_id, shop_id, character_id, card_no, asset_url, status, issued_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ISSUED', ?)
       ON DUPLICATE KEY UPDATE status = 'ISSUED', voided_at = NULL`,
      [
        order.orderId,
        order.slotId,
        order.shopId,
        cast.characterId,
        `${pad(index)}/${pad(total)}`,
        cast.portraitUrl,
        issuedAt,
      ],
    );
    return true;
  }

  /** 撤销核销时作废角色卡；不删除记录，保留发放证据 */
  async voidForOrder(runner: QueryRunner, orderId: number): Promise<void> {
    await runner.query(
      `UPDATE order_role_card SET status = 'VOID', voided_at = ? WHERE order_id = ? AND status = 'ISSUED'`,
      [nowLocal(), orderId],
    );
  }

  /** 玩家道具箱读取：只返回已发放且未作废的卡，资料仍取 theme_character 真实字段 */
  async findIssuedByOrder(orderId: number): Promise<RoleCardRecord | null> {
    const rows = await this.db.query<RoleCardRecord>(
      `SELECT r.order_id AS orderId, r.slot_id AS slotId, r.shop_id AS shopId,
              r.character_id AS characterId, r.card_no AS cardNo, r.asset_url AS assetUrl,
              r.status, r.issued_at AS issuedAt, r.voided_at AS voidedAt,
              ch.name, ch.archetype, ch.summary, ch.fit_tags AS fitTags,
              ch.portrait_url AS portraitUrl, ch.sort_no AS sortNo,
              (SELECT COUNT(*) FROM theme_character tc
                WHERE tc.theme_id = ch.theme_id AND tc.status = 'ONLINE') AS characterCount
         FROM order_role_card r
         JOIN theme_character ch ON ch.id = r.character_id
        WHERE r.order_id = ? AND r.status = 'ISSUED'
        LIMIT 1`,
      [orderId],
    );
    return rows[0] ?? null;
  }
}
