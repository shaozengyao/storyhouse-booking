import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { CreateInspectionDto } from './dto/ops-inspection.dto';

export interface InspectionTemplateItem {
  itemCode: string;
  itemLabel: string;
  sortNo: number;
}

/**
 * 巡检 12 项兜底（db-v2/seed.sql 的 dict_item(inspection_item) 已 seed 同口径 12 项）。
 * 字典未导入时用它保证接口可用；正常环境以字典为准。
 */
const DEFAULT_INSPECTION_ITEMS: InspectionTemplateItem[] = [
  { itemCode: 'SHOP_INFO', itemLabel: '门店信息完整', sortNo: 10 },
  { itemCode: 'BIZ_HOURS', itemLabel: '营业时间', sortNo: 20 },
  { itemCode: 'ROOM', itemLabel: '至少1个场地', sortNo: 30 },
  { itemCode: 'THEME', itemLabel: '至少1个主题', sortNo: 40 },
  { itemCode: 'THEME_ROLE', itemLabel: '主题有角色需求', sortNo: 50 },
  { itemCode: 'THEME_PRICE', itemLabel: '主题有价格与定金', sortNo: 60 },
  { itemCode: 'CHECKLIST', itemLabel: '检查模板绑定', sortNo: 70 },
  { itemCode: 'STAFF', itemLabel: '员工至少3人且角色覆盖', sortNo: 80 },
  { itemCode: 'RULES', itemLabel: '规则配置', sortNo: 90 },
  { itemCode: 'PAY_MERCHANT', itemLabel: '支付商户号绑定', sortNo: 100 },
  { itemCode: 'MINI_CONFIG', itemLabel: '小程序门店展示配置', sortNo: 110 },
  { itemCode: 'REFUND_ACCOUNT', itemLabel: '退款账户可用', sortNo: 120 },
];

interface InspectionRow {
  inspectionId: number;
  inspectionNo: string;
  shopId: number;
  shopName: string;
  inspectorOpsUserId: number | null;
  inspectorName: string | null;
  inspectedAt: string | Date;
  totalItems: number;
  passedItems: number;
  result: string;
  readyMarked: number;
  note: string | null;
  failedItems: number;
}

/** 门店巡检（OPS-02，brief §3 第 8~10 条）：逐项结果落 shop_inspection_item，提交后不可改 */
@Injectable()
export class OpsInspectionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async getTemplate(): Promise<{ items: InspectionTemplateItem[]; total: number }> {
    const rows = await this.db.query<{ itemCode: string; itemLabel: string; sortNo: number }>(
      `SELECT item_value AS itemCode, item_label AS itemLabel, sort_no AS sortNo
         FROM dict_item
        WHERE dict_code = 'inspection_item' AND status = 'ACTIVE'
        ORDER BY sort_no, id`,
    );
    const items = rows.length
      ? rows.map((row) => ({
          itemCode: row.itemCode,
          itemLabel: row.itemLabel,
          sortNo: Number(row.sortNo ?? 0),
        }))
      : DEFAULT_INSPECTION_ITEMS;
    return { items, total: items.length };
  }

  async list(
    user: AuthUser,
    query: {
      shopId?: string;
      result?: string;
      from?: string;
      to?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    const filters: string[] = [];
    const params: unknown[] = [];

    if (query.shopId?.trim()) {
      assertShopAccess(user, query.shopId);
      filters.push('i.shop_id = ?');
      params.push(Number(query.shopId));
    }
    if (query.result?.trim()) {
      const result = query.result.trim().toUpperCase();
      if (!['PASS', 'FAIL'].includes(result)) {
        throw new UnprocessableEntityException({ code: 42200, message: '巡检结果不合法' });
      }
      filters.push('i.result = ?');
      params.push(result);
    }
    if (query.from) {
      filters.push('i.inspected_at >= ?');
      params.push(parseLocal(query.from));
    }
    if (query.to) {
      filters.push('i.inspected_at <= ?');
      params.push(parseLocal(`${query.to.slice(0, 10)} 23:59:59`));
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.db.query<InspectionRow>(
      `SELECT i.id AS inspectionId, i.inspection_no AS inspectionNo, i.shop_id AS shopId,
              s.name AS shopName, i.inspector_ops_user_id AS inspectorOpsUserId,
              ou.name AS inspectorName, i.inspected_at AS inspectedAt,
              i.total_items AS totalItems, i.passed_items AS passedItems, i.result,
              i.ready_marked AS readyMarked, i.note,
              (SELECT COUNT(*) FROM shop_inspection_item it
                WHERE it.inspection_id = i.id AND it.passed = 0) AS failedItems
         FROM shop_inspection i
         JOIN shop s ON s.id = i.shop_id
         LEFT JOIN ops_user ou ON ou.id = i.inspector_ops_user_id
        ${where}
        ORDER BY i.inspected_at DESC, i.id DESC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM shop_inspection i ${where}`,
      params,
    );

    return {
      list: rows.map((row) => ({
        inspectionId: String(row.inspectionId),
        inspectionNo: row.inspectionNo,
        shopId: String(row.shopId),
        shopName: row.shopName,
        inspectorName: row.inspectorName,
        inspectedAt: toIso(row.inspectedAt),
        totalItems: Number(row.totalItems ?? 0),
        passedItems: Number(row.passedItems ?? 0),
        failedItems: Number(row.failedItems ?? 0),
        result: row.result,
        readyMarked: Number(row.readyMarked) === 1,
        note: row.note,
      })),
      total: Number(countRows[0]?.total ?? 0),
      page,
      pageSize,
    };
  }

  /** 巡检详情：逐项结果（问题项转工单时带上下文） */
  async getDetail(user: AuthUser, inspectionId: string) {
    const row = await this.db.queryOne<{
      inspectionId: number;
      inspectionNo: string;
      shopId: number;
      shopName: string;
      inspectorName: string | null;
      inspectedAt: string | Date;
      totalItems: number;
      passedItems: number;
      result: string;
      readyMarked: number;
      note: string | null;
    }>(
      `SELECT i.id AS inspectionId, i.inspection_no AS inspectionNo, i.shop_id AS shopId,
              s.name AS shopName, ou.name AS inspectorName, i.inspected_at AS inspectedAt,
              i.total_items AS totalItems, i.passed_items AS passedItems, i.result,
              i.ready_marked AS readyMarked, i.note
         FROM shop_inspection i
         JOIN shop s ON s.id = i.shop_id
         LEFT JOIN ops_user ou ON ou.id = i.inspector_ops_user_id
        WHERE i.id = ?`,
      [Number(inspectionId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '巡检记录不存在' });
    }
    assertShopAccess(user, row.shopId);

    const items = await this.db.query<{
      itemCode: string;
      itemLabel: string;
      passed: number;
      note: string | null;
    }>(
      `SELECT item_code AS itemCode, item_label AS itemLabel, passed, note
         FROM shop_inspection_item WHERE inspection_id = ? ORDER BY id`,
      [Number(inspectionId)],
    );

    return {
      inspectionId: String(row.inspectionId),
      inspectionNo: row.inspectionNo,
      shopId: String(row.shopId),
      shopName: row.shopName,
      inspectorName: row.inspectorName,
      inspectedAt: toIso(row.inspectedAt),
      totalItems: Number(row.totalItems ?? 0),
      passedItems: Number(row.passedItems ?? 0),
      result: row.result,
      readyMarked: Number(row.readyMarked) === 1,
      note: row.note,
      items: items.map((item) => ({
        itemCode: item.itemCode,
        itemLabel: item.itemLabel,
        passed: Number(item.passed) === 1,
        note: item.note,
      })),
    };
  }

  async create(user: AuthUser, dto: CreateInspectionDto, idempotencyKey?: string) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }
    return this.idempotency.run(
      'POST:/api/ops/inspections',
      key,
      {
        operatorId: String(user.opsUserId ?? user.userId),
        shopId: dto.shopId,
        items: dto.items,
        note: dto.note ?? null,
        readyMarked: Boolean(dto.readyMarked),
      },
      () => this.insertInspection(user, dto),
      undefined,
      { resourceType: 'shop_inspection' },
    );
  }

  private async insertInspection(user: AuthUser, dto: CreateInspectionDto) {
    const shopId = Number(dto.shopId);
    assertShopAccess(user, shopId, { write: true, permissionCode: 'ops.shop.inspect' });

    const shop = await this.db.queryOne<{ id: number; name: string }>(
      'SELECT id, name FROM shop WHERE id = ? LIMIT 1',
      [shopId],
    );
    if (!shop) {
      throw new NotFoundException({ code: 40400, message: '门店不存在' });
    }

    const template = await this.getTemplate();
    const templateCodes = new Set(template.items.map((item) => item.itemCode));
    const labelByCode = new Map(template.items.map((item) => [item.itemCode, item.itemLabel]));

    const submitted = new Map<string, { passed: boolean; note?: string }>();
    for (const item of dto.items) {
      if (!templateCodes.has(item.itemCode)) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: `巡检项 ${item.itemCode} 不在模板内，请刷新后重试`,
        });
      }
      if (submitted.has(item.itemCode)) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: `巡检项 ${labelByCode.get(item.itemCode)} 重复提交`,
        });
      }
      submitted.set(item.itemCode, { passed: item.passed, note: item.note });
    }
    const missing = template.items.filter((item) => !submitted.has(item.itemCode));
    if (missing.length) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `还有 ${missing.length} 项未勾选：${missing.map((item) => item.itemLabel).join('、')}`,
      });
    }

    const passedItems = template.items.filter((item) => submitted.get(item.itemCode)?.passed).length;
    const allPassed = passedItems === template.items.length;
    if (dto.readyMarked && !allPassed) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '存在未通过项，不能标记为可营业',
      });
    }

    const todaySubmitted = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM shop_inspection
        WHERE shop_id = ? AND DATE(inspected_at) = CURDATE() LIMIT 1`,
      [shopId],
    );
    if (todaySubmitted) {
      throw new ConflictException({
        code: 40900,
        message: '该门店今日已提交巡检，提交后不可修改；如需复检请次日新建',
      });
    }

    const inspectionNo = await this.generateInspectionNo();
    const inspectedAt = nowLocal();
    const inspectionId = await this.db.transaction(async (runner) => {
      const inserted = (await runner.query(
        `INSERT INTO shop_inspection
           (inspection_no, shop_id, inspector_ops_user_id, inspected_at, total_items,
            passed_items, result, ready_marked, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          inspectionNo,
          shopId,
          Number(user.opsUserId ?? user.userId) || null,
          inspectedAt,
          template.items.length,
          passedItems,
          allPassed ? 'PASS' : 'FAIL',
          dto.readyMarked ? 1 : 0,
          dto.note?.trim() || null,
        ],
      )) as { insertId?: number };
      const id = Number(inserted.insertId ?? 0);
      for (const item of template.items) {
        const detail = submitted.get(item.itemCode);
        await runner.query(
          `INSERT INTO shop_inspection_item (inspection_id, item_code, item_label, passed, note)
           VALUES (?, ?, ?, ?, ?)`,
          [id, item.itemCode, item.itemLabel, detail?.passed ? 1 : 0, detail?.note?.trim() || null],
        );
      }
      return id;
    });

    const failedItems = template.items
      .filter((item) => !submitted.get(item.itemCode)?.passed)
      .map((item) => item.itemLabel);

    await this.audit.write({
      shopId,
      actor: user,
      action: 'OPS_INSPECTION_SUBMIT',
      objectType: 'ops.inspection',
      objectId: inspectionId,
      after: {
        inspectionNo,
        shopId,
        totalItems: template.items.length,
        passedItems,
        result: allPassed ? 'PASS' : 'FAIL',
        readyMarked: Boolean(dto.readyMarked),
        failedItems,
      },
    });

    return {
      inspectionId: String(inspectionId),
      inspectionNo,
      shopId: String(shopId),
      shopName: shop.name,
      totalItems: template.items.length,
      passedItems,
      result: allPassed ? 'PASS' : 'FAIL',
      readyMarked: Boolean(dto.readyMarked),
      failedItems,
      inspectedAt: toIso(inspectedAt),
    };
  }

  private async generateInspectionNo(): Promise<string> {
    const stamp = nowLocal().replace(/[-: ]/g, '').slice(0, 14);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const suffix = String(Math.floor(Math.random() * 900) + 100);
      const inspectionNo = `INSP-${stamp}-${suffix}`;
      const exists = await this.db.queryOne<{ id: number }>(
        'SELECT id FROM shop_inspection WHERE inspection_no = ? LIMIT 1',
        [inspectionNo],
      );
      if (!exists) {
        return inspectionNo;
      }
    }
    throw new ConflictException({ code: 40900, message: '巡检单号生成失败，请重试' });
  }
}
