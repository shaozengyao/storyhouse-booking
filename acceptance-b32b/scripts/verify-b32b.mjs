import mysql from 'mysql2/promise';

const API = 'http://127.0.0.1:3000/api';
const DB = {
  host: '127.0.0.1', port: 3307, user: 'root', password: 'RootB32b!', database: 'storyhouse_fresh',
};
const DATE = '2026-10-05';
const NEXT_DATE = '2026-10-06';
const PREV_DATE = '2026-10-04';
const MARK = `AB32B${String(Date.now()).slice(-8)}`;
const results = [];
let failed = 0;

function check(name, cond, detail) {
  const ok = Boolean(cond);
  if (!ok) failed += 1;
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail === undefined ? '' : ' | ' + JSON.stringify(detail)}`);
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
}

const conn = await mysql.createConnection({ ...DB, timezone: '+08:00' });
async function q(sql, params = []) {
  const [rows] = await conn.execute(sql, params);
  return rows;
}
async function one(sql, params = []) {
  const rows = await q(sql, params);
  return rows[0] ?? null;
}

async function login(phone) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, code: '123456' }),
  });
  const body = await res.json();
  if (res.status !== 200 || body.code !== 0) throw new Error(`login ${phone} failed: ${res.status} ${JSON.stringify(body)}`);
  return { token: body.data.accessToken, userId: Number(body.data.user.userId) };
}
async function api(method, path, token, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let json = null;
  try { json = await res.json(); } catch { /* ignore */ }
  return { status: res.status, body: json };
}

// ---------- 0. cleanup stale rows for this shop/date ----------
await q(`DELETE d FROM payment_reconcile_diff d JOIN payment_reconcile r ON r.id=d.reconcile_id
          WHERE r.shop_id=1 AND r.reconcile_date IN (?, ?)`, [DATE, NEXT_DATE]);
await q(`DELETE FROM payment_reconcile WHERE shop_id=1 AND reconcile_date IN (?, ?)`, [DATE, NEXT_DATE]);
const staleOrders = await q(`SELECT id FROM booking_order WHERE order_no LIKE 'AB32B%' OR order_no LIKE 'ACCB32B%'`);
const staleIds = staleOrders.map((r) => Number(r.id));
if (staleIds.length) {
  const inList = staleIds.join(',');
  await q(`DELETE FROM refund_item WHERE order_id IN (${inList})`);
  await q(`DELETE FROM refund_record WHERE order_id IN (${inList})`);
  await q(`DELETE FROM addon_payment WHERE payment_id IN (SELECT id FROM payment_record WHERE order_id IN (${inList}))`);
  await q(`DELETE FROM payment_record WHERE order_id IN (${inList})`);
  await q(`DELETE FROM order_addon WHERE order_id IN (${inList})`);
  await q(`DELETE FROM booking_order WHERE id IN (${inList})`);
}
await q(`DELETE FROM slot WHERE (note LIKE 'AB32B%' OR note LIKE 'ACCB32B%')
           AND start_at >= ? AND start_at < ?`, [`${DATE} 00:00:00`, `${NEXT_DATE} 00:00:00`]);

const manager = await login('13800000000');
const front = await login('13800000002');
const ops = await login('13800000005');
const managerRow = await one(
  `SELECT u.id, sm.shop_id AS shopId FROM user_account u JOIN shop_member sm ON sm.user_id=u.id
    WHERE u.phone='13800000000' AND sm.role_code='SHOP_MANAGER' ORDER BY sm.shop_id LIMIT 1`);
const shopId = Number(managerRow.shopId);
const managerId = Number(managerRow.id);

// finance user (not in seed): create & bind to shop 1
let financeId = 0;
const existingFinance = await one(`SELECT id FROM user_account WHERE phone='13800000007'`);
if (existingFinance) financeId = Number(existingFinance.id);
else {
  const r = await q(`INSERT INTO user_account (phone, nickname, account_type, status) VALUES ('13800000007','验收财务','STAFF','ACTIVE')`);
  financeId = Number(r.insertId);
}
await q(`DELETE FROM shop_member WHERE user_id=? AND role_code='FINANCE'`, [financeId]);
await q(`INSERT INTO shop_member (shop_id, user_id, role_code, status) VALUES (?, ?, 'FINANCE', 'ACTIVE')`, [shopId, financeId]);
const finance = await login('13800000007');

// ---------- 1. dataset ----------
const theme = await one(`SELECT id FROM theme WHERE shop_id=? ORDER BY id LIMIT 1`, [shopId]);
const room = await one(`SELECT id FROM room WHERE shop_id=? ORDER BY id LIMIT 1`, [shopId]);
check('seed theme/room exist', Boolean(theme && room), { themeId: theme?.id, roomId: room?.id });

const slot = await q(
  `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, sale_mode,
     min_players, max_players, package_price, seat_price, status, note)
   VALUES (?, ?, ?, ?, ?, 120, 'GROUP', 4, 8, 128800, 16800, 'PUBLISHED', ?)`,
  [shopId, theme.id, room.id, `${DATE} 14:00:00`, `${DATE} 16:00:00`, `${MARK}-slot`]);
const slotId = Number(slot.insertId);
const order = await q(
  `INSERT INTO booking_order (order_no, shop_id, slot_id, mode, seats, contact_name, contact_phone,
     total_amount, deposit_amount, paid_amount, refunded_amount, status, channel, paid_at, created_at, remark)
   VALUES (?, ?, ?, 'GROUP', 2, 'B32B验收客', '13800138100', 60000, 18000, 30000, 3500,
     'CONFIRMED', 'OFFLINE', ?, ?, ?)`,
  [`${MARK}O`, shopId, slotId, `${DATE} 10:00:00`, `${DATE} 09:50:00`, MARK]);
const orderId = Number(order.insertId);

const payments = [
  ['FULL', 'CASH', 20000, `${DATE} 10:00:00`, null, 'ticket-1000-in'],
  ['EXTRA', 'CASH', 5000, `${DATE} 10:30:00`, null, 'addon-1030-in'],
  ['FULL', 'WECHAT', 30000, `${DATE} 11:00:00`, null, 'mock-wechat-excluded'],
  ['EXTRA', 'WECHAT', 1000, `${DATE} 11:10:00`, managerId, 'wechat-collected-in'],
  ['FULL', 'CASH', 9999, `${PREV_DATE} 23:59:59`, null, 'prev-day-out'],
  ['FULL', 'CASH', 8888, `${NEXT_DATE} 00:00:00`, null, 'next-day-0000-in-next'],
  ['FULL', 'CASH', 7777, `${DATE} 23:40:00`, null, 'same-day-2340-in'],
  ['FULL', 'CASH', 6666, `${DATE} 00:00:00`, null, 'same-day-0000-in'],
  ['FULL', 'CASH', 4321, `${NEXT_DATE} 00:10:00`, null, 'next-day-0010-in-next'],
];
const paymentIds = [];
for (let i = 0; i < payments.length; i += 1) {
  const [type, provider, amount, at, collectedBy, tag] = payments[i];
  const r = await q(
    `INSERT INTO payment_record (order_id, out_trade_no, pay_type, provider, amount, status, paid_at, collected_by)
     VALUES (?, ?, ?, ?, ?, 'SUCCESS', ?, ?)`,
    [orderId, `${MARK}P${i + 1}`, type, provider, amount, at, collectedBy]);
  paymentIds.push(Number(r.insertId));
}

const refundOk = await q(
  `INSERT INTO refund_record (order_id, refund_no, amount, reason, status, requested_at, finished_at, shop_id, created_at)
   VALUES (?, ?, 3000, '验收正常退款', 'SUCCESS', ?, ?, ?, ?)`,
  [orderId, `${MARK}-RF1`, `${DATE} 12:00:00`, `${DATE} 12:05:00`, shopId, `${DATE} 12:00:00`]);
const refundOkId = Number(refundOk.insertId);
await q(
  `INSERT INTO refund_item (shop_id, order_id, refund_id, item_type, ref_id, item_name, rule_code, rule_text, amount, status, finished_at)
   VALUES (?, ?, ?, 'TICKET', 0, '票款', 'R_TICKET', '开场前可退', 3000, 'SUCCESS', ?),
          (?, ?, ?, 'DEPOSIT', 0, '租赁押金', 'R_RENTAL', '押金仅展示', 7000, 'EXCLUDED', NULL)`,
  [shopId, orderId, refundOkId, `${DATE} 12:05:00`, shopId, orderId, refundOkId]);

// 归属错误退款：业务侧(按 refund_record.shop_id)查不到，台账(按订单门店)计入 → 差异
const refundMis = await q(
  `INSERT INTO refund_record (order_id, refund_no, amount, reason, status, requested_at, finished_at, shop_id, created_at)
   VALUES (?, ?, 500, '验收归属错误退款', 'SUCCESS', ?, ?, 999999, ?)`,
  [orderId, `${MARK}-RF2`, `${DATE} 12:30:00`, `${DATE} 12:35:00`, `${DATE} 12:30:00`]);

const sku = await one(`SELECT id FROM addon_sku WHERE shop_id=? ORDER BY id LIMIT 1`, [shopId]);
const addon = await q(
  `INSERT INTO order_addon (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price,
     deposit_amount, amount, paid_amount, status, service_start_at, service_end_at, created_at)
   VALUES (?, ?, ?, ?, 'PHOTO_SHOOT', '验收跟拍', 1, 5000, 7000, 5000, 5000, 'PAID', ?, ?, ?)`,
  [shopId, orderId, slotId, sku.id, `${DATE} 16:00:00`, `${DATE} 16:30:00`, `${DATE} 10:30:00`]);
check('dataset inserted', true, { orderId, payments: paymentIds.length, refundOkId, refundMisId: Number(refundMis.insertId) });

// ---------- 2. independent SQL totals (design §6.3) ----------
const pay = await one(
  `SELECT SUM(p.pay_type IN ('DEPOSIT','FULL')) AS ticketCount,
          COALESCE(SUM(CASE WHEN p.pay_type IN ('DEPOSIT','FULL') THEN p.amount END),0) AS ticketFen,
          SUM(p.pay_type='EXTRA') AS addonCount,
          COALESCE(SUM(CASE WHEN p.pay_type='EXTRA' THEN p.amount END),0) AS addonFen
     FROM payment_record p JOIN booking_order o ON o.id=p.order_id
    WHERE p.status='SUCCESS' AND p.paid_at>=? AND p.paid_at<?
      AND o.shop_id=? AND (p.provider<>'WECHAT' OR p.collected_by IS NOT NULL)`,
  [`${DATE} 00:00:00`, `${NEXT_DATE} 00:00:00`, shopId]);
const refund = await one(
  `SELECT COUNT(*) AS refundCount, COALESCE(SUM(amount),0) AS refundFen
     FROM refund_record WHERE shop_id=? AND status='SUCCESS' AND finished_at>=? AND finished_at<?`,
  [shopId, `${DATE} 00:00:00`, `${NEXT_DATE} 00:00:00`]);
const ledger = await one(
  `SELECT COUNT(*) AS ledgerCount, COALESCE(SUM(l.amount_fen),0) AS ledgerFen
     FROM v_revenue_ledger l
     LEFT JOIN payment_record p ON l.entry_type='PAY' COLLATE utf8mb4_general_ci AND p.id=l.source_id
    WHERE l.shop_id=? AND l.biz_date=?
      AND (l.entry_type='REFUND' COLLATE utf8mb4_general_ci OR (p.provider<>'WECHAT' OR p.collected_by IS NOT NULL))`,
  [shopId, DATE]);
const expected = {
  ticketCount: Number(pay.ticketCount), ticketFen: Number(pay.ticketFen),
  addonCount: Number(pay.addonCount), addonFen: Number(pay.addonFen),
  refundCount: Number(refund.refundCount), refundFen: Number(refund.refundFen),
  ledgerCount: Number(ledger.ledgerCount), ledgerFen: Number(ledger.ledgerFen),
};
expected.businessCount = expected.ticketCount + expected.addonCount + expected.refundCount;
expected.businessFen = expected.ticketFen + expected.addonFen - expected.refundFen;
expected.countDelta = expected.businessCount - expected.ledgerCount;
expected.netDelta = expected.businessFen - expected.ledgerFen;
console.log('INDEPENDENT_SQL_TOTALS', JSON.stringify(expected));
eq('SQL ticketCount', expected.ticketCount, 3);
eq('SQL ticketFen', expected.ticketFen, 34443);
eq('SQL addonCount', expected.addonCount, 2);
eq('SQL addonFen', expected.addonFen, 6000);
eq('SQL refundCount', expected.refundCount, 1);
eq('SQL refundFen (DEPOSIT/EXCLUDED 7000 not counted)', expected.refundFen, 3000);
eq('SQL ledgerCount', expected.ledgerCount, 7);
eq('SQL ledgerFen', expected.ledgerFen, 36943);
eq('SQL countDelta', expected.countDelta, -1);
eq('SQL netDelta', expected.netDelta, 500);

// ---------- 3. run reconcile + compare API vs SQL ----------
const run = await api('POST', '/store/finance/reconcile-runs', manager.token, { shopId: String(shopId), date: DATE });
check('POST reconcile HTTP 201', run.status === 201, run.status);
eq('run summary status', run.body?.data?.status, 'DIFF');
const r0 = run.body?.data?.results?.[0] ?? {};
eq('API timezone', r0.timezone, 'Asia/Shanghai');
eq('API triggerType', r0.triggerType, 'MANUAL');
eq('API ticketCount', r0.ticketCount, expected.ticketCount);
eq('API ticketFen', r0.ticketFen, expected.ticketFen);
eq('API addonCount', r0.addonCount, expected.addonCount);
eq('API addonFen', r0.addonFen, expected.addonFen);
eq('API refundCount', r0.refundCount, expected.refundCount);
eq('API refundFen', r0.refundFen, expected.refundFen);
eq('API ledgerCount', r0.ledgerCount, expected.ledgerCount);
eq('API ledgerFen', r0.ledgerFen, expected.ledgerFen);
eq('API businessCount', r0.businessCount, expected.businessCount);
eq('API businessFen', r0.businessFen, expected.businessFen);
eq('API countDelta (API extra field)', r0.countDelta, expected.countDelta);
eq('API netDelta', r0.netDelta, expected.netDelta);
eq('API status DIFF', r0.status, 'DIFF');
eq('API diffCount', r0.diffCount, 1);
eq('API diffFen', r0.diffFen, 500);
eq('API openDiffCount', r0.openDiffCount, 1);
check('API onlineChannel label', run.body?.data?.onlineChannel?.label === '线上通道未接入'
  && run.body.data.onlineChannel.connected === false
  && run.body.data.onlineChannel.mockPaymentsExcluded === true, run.body?.data?.onlineChannel);
check('API depositNotice mentions 押金', String(run.body?.data?.depositNotice ?? '').includes('押金'), run.body?.data?.depositNotice);

const batch = await one(
  `SELECT id, status, ticket_count, ticket_fen, addon_count, addon_fen, refund_count, refund_fen,
          ledger_count, ledger_fen, diff_fen, diff_count, timezone, trigger_type, operator_id, note
     FROM payment_reconcile WHERE shop_id=? AND reconcile_date=? AND provider='OFFLINE'`, [shopId, DATE]);
check('DB one batch per shop x date', Boolean(batch), batch?.id);
eq('DB status', batch?.status, 'DIFF');
eq('DB diff_count unsigned value', Number(batch?.diff_count), 1);
eq('DB diff_fen', Number(batch?.diff_fen), 500);
eq('DB ticket/ledger fens', [Number(batch?.ticket_fen), Number(batch?.ledger_fen)], [expected.ticketFen, expected.ledgerFen]);
check('DB note marks 线上通道未接入', String(batch?.note ?? '').includes('线上通道未接入'), batch?.note);
const batchCount = await one(`SELECT COUNT(*) AS n FROM payment_reconcile WHERE shop_id=? AND reconcile_date=?`, [shopId, DATE]);
eq('DB batch count', Number(batchCount.n), 1);

const diffRows = await q(
  `SELECT id, biz_type, biz_key, diff_type, amount_fen, biz_fen, ledger_fen, delta_fen, status
     FROM payment_reconcile_diff WHERE reconcile_id=?`, [batch.id]);
eq('DB diff rows', diffRows.length, 1);
const d0 = diffRows[0];
eq('diff bizType', d0?.biz_type, 'REFUND');
eq('diff bizKey', d0?.biz_key, `${MARK}-RF2`);
eq('diff type (ledger has, business missing)', d0?.diff_type, 'MISSING_LOCAL');
eq('diff amount/delta', [Number(d0?.amount_fen), Number(d0?.delta_fen), Number(d0?.ledger_fen)], [500, 500, -500]);

// ---------- 4. repeat + concurrent idempotency ----------
const repeat = await api('POST', '/store/finance/reconcile-runs', manager.token, { shopId: String(shopId), date: DATE });
eq('repeat returns same batch id', repeat.body?.data?.results?.[0]?.id, r0.id);
const parallel = await Promise.all(Array.from({ length: 8 }, () =>
  api('POST', '/store/finance/reconcile-runs', manager.token, { shopId: String(shopId), date: DATE })));
const ids = parallel.map((r) => r.body?.data?.results?.[0]?.id);
check('8 concurrent runs all succeed', parallel.every((r) => r.status === 201), parallel.map((r) => r.status));
check('8 concurrent runs share one batch id', new Set(ids).size === 1 && ids[0] === r0.id, ids);
const postBatchCount = await one(`SELECT COUNT(*) AS n FROM payment_reconcile WHERE shop_id=? AND reconcile_date=?`, [shopId, DATE]);
eq('batch count still 1 after concurrent runs', Number(postBatchCount.n), 1);
const postDiffCount = await one(`SELECT COUNT(*) AS n FROM payment_reconcile_diff WHERE reconcile_id=?`, [batch.id]);
eq('diff count still 1 after concurrent runs', Number(postDiffCount.n), 1);

// 数据层说明：uk_diff_biz 为普通索引，DB 层无唯一约束（单飞仅进程内）；此处仅记录结构事实
const idx = await q(`SELECT index_name, non_unique, seq_in_index, column_name FROM information_schema.statistics
                      WHERE table_schema=DATABASE() AND table_name='payment_reconcile_diff' AND index_name='uk_diff_biz'
                      ORDER BY seq_in_index`);
check('uk_diff_biz exists as NON-UNIQUE index', idx.length === 4 && idx.every((r) => Number(r.NON_UNIQUE) === 1), idx);
const colType = await one(`SELECT column_type AS columnType, column_name AS columnName FROM information_schema.columns
                            WHERE table_schema=DATABASE() AND table_name='payment_reconcile' AND column_name='diff_count'`);
eq('diff_count column type', colType?.columnType, 'int unsigned');
const ledgerRows = await one(`SELECT COUNT(*) AS n FROM v_revenue_ledger`);
check('v_revenue_ledger readable (COLLATE join used in app query)', Number(ledgerRows?.n) >= 0, Number(ledgerRows?.n));

// ---------- 5. resolve closure + audit ----------
const diffId = String(d0.id);
const badCode = await api('POST', `/store/finance/reconcile-runs/diffs/${diffId}/resolve`, manager.token,
  { resolution: 'BAD', reason: '测试' });
eq('invalid resolution -> 400', badCode.status, 400);
const shortReason = await api('POST', `/store/finance/reconcile-runs/diffs/${diffId}/resolve`, manager.token,
  { resolution: 'SUPPLEMENT', reason: 'x' });
eq('reason < 2 chars -> 400', shortReason.status, 400);
const reason = `验收补录 ${MARK}`;
const resolved = await api('POST', `/store/finance/reconcile-runs/diffs/${diffId}/resolve`, manager.token,
  { resolution: 'SUPPLEMENT', reason });
eq('resolve HTTP 201', resolved.status, 201);
eq('diff status RESOLVED', resolved.body?.data?.diff?.status, 'RESOLVED');
eq('resolutionCode', resolved.body?.data?.diff?.resolutionCode, 'SUPPLEMENT');
eq('resolution note = reason', resolved.body?.data?.diff?.note, reason);
eq('resolvedBy = manager id', resolved.body?.data?.diff?.resolvedBy, String(managerId));
eq('run converged to RESOLVED', resolved.body?.data?.run?.status, 'RESOLVED');
eq('openDiffCount 0', resolved.body?.data?.run?.openDiffCount, 0);
eq('resolvedDiffCount 1', resolved.body?.data?.run?.resolvedDiffCount, 1);
const dbRunStatus = await one(`SELECT status FROM payment_reconcile WHERE id=?`, [batch.id]);
eq('DB batch status RESOLVED', dbRunStatus?.status, 'RESOLVED');
const dbDiff = await one(`SELECT status, resolution_code, resolved_by, resolved_at, note FROM payment_reconcile_diff WHERE id=?`, [d0.id]);
eq('DB diff closure fields', [dbDiff.status, dbDiff.resolution_code, Number(dbDiff.resolved_by), Boolean(dbDiff.resolved_at), dbDiff.note],
  ['RESOLVED', 'SUPPLEMENT', managerId, true, reason]);
const audit = await q(`SELECT id, actor_id, action, object_type, object_id, reason, after_data, created_at
                         FROM audit_log WHERE action IN ('FINANCE_RECONCILE_RUN','FINANCE_RECONCILE_RESOLVE')
                          AND object_type IN ('payment_reconcile','payment_reconcile_diff')
                          ORDER BY id DESC LIMIT 20`);
check('audit rows for run/resolve exist', audit.length >= 2, audit.length);
const auditResolve = audit.find((a) => a.action === 'FINANCE_RECONCILE_RESOLVE' && Number(a.object_id) === d0.id);
check('audit resolve actor + reason', auditResolve && Number(auditResolve.actor_id) === managerId, auditResolve);
check('audit resolve after_data contains note/reason', auditResolve && JSON.stringify(auditResolve.after_data).includes('SUPPLEMENT'), auditResolve?.after_data);
const again = await api('POST', `/store/finance/reconcile-runs/diffs/${diffId}/resolve`, manager.token,
  { resolution: 'SUPPLEMENT', reason });
eq('resolve again idempotent', again.body?.data?.alreadyResolved, true);
const conflict = await api('POST', `/store/finance/reconcile-runs/diffs/${diffId}/resolve`, manager.token,
  { resolution: 'IGNORE', reason: '换结论' });
eq('different resolution after closure -> 422', conflict.status, 422);

// 已结案后重跑不覆盖结案；无 OPEN 差异时批次保持 RESOLVED
const rerun = await api('POST', '/store/finance/reconcile-runs', manager.token, { shopId: String(shopId), date: DATE });
eq('rerun after resolution keeps RESOLVED', rerun.body?.data?.results?.[0]?.status, 'RESOLVED');
eq('rerun does not enqueue duplicate diff', rerun.body?.data?.results?.[0]?.openDiffCount, 0);
const diffAfterRerun = await one(`SELECT COUNT(*) AS n FROM payment_reconcile_diff WHERE reconcile_id=?`, [batch.id]);
eq('diff row count unchanged after rerun', Number(diffAfterRerun.n), 1);

// ---------- 6. permissions ----------
const finGet = await api('GET', `/store/finance/reconcile-runs?shopId=${shopId}&date=${DATE}`, finance.token);
eq('FINANCE read 200', finGet.status, 200);
const finPost = await api('POST', '/store/finance/reconcile-runs', finance.token, { shopId: String(shopId), date: DATE });
eq('FINANCE write 201', finPost.status, 201);
const opsGet = await api('GET', `/store/finance/reconcile-runs?shopId=${shopId}&date=${DATE}`, ops.token);
eq('REGIONAL_OPS read 200', opsGet.status, 200);
const opsPost = await api('POST', '/store/finance/reconcile-runs', ops.token, { shopId: String(shopId), date: DATE });
eq('REGIONAL_OPS write 403', opsPost.status, 403);
const frontGet = await api('GET', `/store/finance/reconcile-runs?shopId=${shopId}&date=${DATE}`, front.token);
eq('FRONT_DESK read 403', frontGet.status, 403);

const otherShop = await q(
  `INSERT INTO shop (name, city, address, phone, timezone, status) VALUES (?, '验收城', '验收地址', '13800009998', 'Asia/Shanghai', 'ACTIVE')`,
  [`${MARK}-other`]);
const otherShopId = Number(otherShop.insertId);
const crossGet = await api('GET', `/store/finance/reconcile-runs?shopId=${otherShopId}&date=${DATE}`, manager.token);
eq('cross-shop read 403', crossGet.status, 403);
const crossPost = await api('POST', '/store/finance/reconcile-runs', manager.token, { shopId: String(otherShopId), date: DATE });
eq('cross-shop write 403', crossPost.status, 403);

// ---------- 7. PARTIAL + rerun ----------
const partialShop = await q(
  `INSERT INTO shop (name, city, address, phone, timezone, status) VALUES (?, '验收城', '验收地址', '13800009997', 'Asia/Shanghai', 'ACTIVE')`,
  [`${MARK}-partial`]);
const partialShopId = Number(partialShop.insertId);
await q(`INSERT INTO shop_member (shop_id, user_id, role_code, status) VALUES (?, ?, 'SHOP_MANAGER', 'ACTIVE')`, [partialShopId, managerId]);
const manager2 = await login('13800000000'); // token now includes partial shop
await q(`UPDATE shop SET status='SUSPENDED' WHERE id=?`, [partialShopId]);
const partial = await api('POST', '/store/finance/reconcile-runs', manager2.token,
  { shopIds: [String(shopId), String(partialShopId)], date: DATE });
eq('multi-shop PARTIAL status', partial.body?.data?.status, 'PARTIAL');
eq('PARTIAL results only successful shop', partial.body?.data?.results?.length, 1);
eq('PARTIAL failedShops lists failed shop', partial.body?.data?.failedShops?.map((s) => s.shopId), [String(partialShopId)]);
check('PARTIAL failReason mentions 停用', String(partial.body?.data?.failedShops?.[0]?.reason ?? '').includes('停用'), partial.body?.data?.failedShops);
const failedRow = await one(`SELECT status, fail_reason FROM payment_reconcile WHERE shop_id=? AND reconcile_date=?`, [partialShopId, DATE]);
eq('DB failed shop status PARTIAL', failedRow?.status, 'PARTIAL');
check('DB fail_reason persisted', String(failedRow?.fail_reason ?? '').includes('停用'), failedRow?.fail_reason);
await q(`UPDATE shop SET status='ACTIVE' WHERE id=?`, [partialShopId]);
const rerunShop = await api('POST', '/store/finance/reconcile-runs', manager2.token, { shopId: String(partialShopId), date: DATE });
eq('failed shop rerun MATCHED', rerunShop.body?.data?.results?.[0]?.status, 'MATCHED');
eq('failed shop rerun countDelta 0', rerunShop.body?.data?.results?.[0]?.countDelta, 0);

// ---------- 8. half-open next-day boundary ----------
await q(`DELETE d FROM payment_reconcile_diff d JOIN payment_reconcile r ON r.id=d.reconcile_id WHERE r.shop_id=? AND r.reconcile_date=?`, [shopId, NEXT_DATE]);
await q(`DELETE FROM payment_reconcile WHERE shop_id=? AND reconcile_date=?`, [shopId, NEXT_DATE]);
const nextRun = await api('POST', '/store/finance/reconcile-runs', manager.token, { shopId: String(shopId), date: NEXT_DATE });
const nr = nextRun.body?.data?.results?.[0] ?? {};
eq('next-day status MATCHED (00:00 + 00:10 included)', nr.status, 'MATCHED');
eq('next-day ticketCount 2', nr.ticketCount, 2);
eq('next-day ticketFen 13209', nr.ticketFen, 13209);
eq('next-day ledgerCount 2', nr.ledgerCount, 2);
eq('next-day ledgerFen 13209', nr.ledgerFen, 13209);
eq('next-day countDelta 0', nr.countDelta, 0);
eq('next-day netDelta 0', nr.netDelta, 0);
const prevPay = await one(`SELECT COUNT(*) AS n FROM payment_record WHERE order_id=? AND paid_at>=? AND paid_at<?`, [orderId, `${PREV_DATE} 00:00:00`, `${DATE} 00:00:00`]);
check('previous-day 23:59:59 payment exists outside DATE window', Number(prevPay.n) >= 1, Number(prevPay.n));

// ---------- summary ----------
const summary = { mark: MARK, shopId, date: DATE, nextDate: NEXT_DATE, expected, batchId: batch.id, diffId: d0.id, failed, total: results.length, results };
console.log('\nSUMMARY', JSON.stringify({ mark: MARK, failed, total: results.length }));
await conn.end();
if (failed > 0) process.exit(1);
