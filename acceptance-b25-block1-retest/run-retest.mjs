/**
 * B2.5 S2–S6 修复版定向复测：权限/幂等/P2-P3
 * 前提：API 3000 使用 sh_app，REFUND_WORKER_ENABLED=false
 */
import mysql from 'mysql2/promise';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:3000/api';
const results = [];
let seq = 0;
const record = (id, name, expected, actual, pass, extra) => {
  results.push({ id, name, expected, actual, pass, extra });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} | ${actual}`);
};
const pad = (v) => String(v).padStart(2, '0');
const fmt = (ms) => {
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};

const owner = await mysql.createConnection({
  host: '127.0.0.1', port: 3306, user: 'storyhouse', password: 'storyhouse', database: 'storyhouse', timezone: '+08:00',
});
const app = await mysql.createConnection({
  host: '127.0.0.1', port: 3306, user: 'sh_app', password: 'ShApp#2026_Test!', database: 'storyhouse',
  timezone: '+08:00', allowPublicKeyRetrieval: true,
});
const q = async (sql, p = []) => (await owner.query(sql, p))[0];
const api = async (method, path, token, body, headers = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, body: json };
};
const login = async (phone, type = 'STAFF') => {
  const r = await api('POST', '/auth/login', null, { phone, code: '123456', accountType: type });
  if (!r.body?.data?.accessToken) throw new Error(`login ${phone}: ${JSON.stringify(r.body)}`);
  return r.body.data.accessToken;
};
async function createSlot(overrides = {}) {
  seq += 1;
  const start = Date.now() + (overrides.startInMinutes ?? 10 * 60 + seq * 13) * 60000;
  const rows = await q(
    `INSERT INTO slot (shop_id,theme_id,room_id,start_at,end_at,duration_min,buffer_min,sale_mode,
       min_players,max_players,package_price,seat_price,deposit_type,deposit_value,status,mini_visible,
       group_deadline,sold_seats,note)
     VALUES (1,1,1,?,?,90,15,'PACKAGE',8,8,?,12000,'RATE',0.3,?,1,?,0,'__retest__')`,
    [fmt(start), fmt(start + 90 * 60000), overrides.packagePrice ?? 120000,
      overrides.status ?? 'PUBLISHED', fmt(start - 120 * 60000)],
  );
  return Number(rows.insertId);
}
const cashierOrder = (token, slotId, input = {}, key) => api(
  'POST', '/store/cashier/orders', token,
  {
    slotId: String(slotId), mode: 'PACKAGE', seats: 8, contactName: '复测客人',
    contactPhone: '13800000009', collectMode: 'IMMEDIATE', payMethod: 'CASH', paidAmount: 120000, ...input,
  },
  { 'Idempotency-Key': key },
);
async function playerOrder(token, slotId) {
  const c = await api('POST', '/orders', token, {
    slotId: String(slotId), mode: 'PACKAGE', seats: 8, contactName: '复测玩家',
    contactPhone: '13800000008', rulesAccepted: true,
  }, { 'Idempotency-Key': `retest-player-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` });
  if (c.status !== 201) throw new Error(`player create ${JSON.stringify(c.body)}`);
  const id = Number(c.body.data.orderId);
  await api('POST', '/payments/prepay', token, { orderId: String(id) });
  const s = await api('POST', '/payments/mock/settle', token, { orderId: String(id) });
  if (![200, 201].includes(s.status)) throw new Error(`settle ${JSON.stringify(s.body)}`);
  return id;
}

const manager = await login('13800000000');
const front = await login('13800000002');
const finance = await login('13800000007');
const player = await login('13900000001', 'PLAYER');

// 1. sh_app 视图权限
const view = await app.query('SELECT COUNT(*) AS cnt FROM v_finance_daily');
const recon = await api('GET', '/store/finance/reconciliation?shopId=1&from=2026-12-16&to=2026-12-16', manager);
let deleteDenied = false;
try { await app.query('DELETE FROM booking_order WHERE id=1'); } catch (e) { deleteDenied = e.errno === 1142; }
record('1-权限', 'sh_app 查询 v_finance_daily 不再 1142，对账 200，DELETE 仍拒绝',
  'view 查询成功、recon=200、DELETE=1142',
  `viewRows=${view[0][0]?.cnt} recon=${recon.status} delete1142=${deleteDenied}`,
  recon.status === 200 && deleteDenied);

// 2. 幂等：全款 3 次
const s1 = await createSlot();
const k1 = `retest-full-${Date.now()}`;
const f1 = await cashierOrder(manager, s1, {}, k1);
const f2 = await cashierOrder(manager, s1, {}, k1);
const f3 = await cashierOrder(manager, s1, {}, k1);
const fDb = await q(
  `SELECT o.id, o.paid_amount AS paid, COUNT(p.id) AS pays
     FROM booking_order o LEFT JOIN payment_record p ON p.order_id=o.id
    WHERE o.idempotency_key=? GROUP BY o.id`, [k1]);
record('2a-全款重放', '全款同一 Key 3 次：同一单、1 条流水、paid 不翻倍',
  'ids 相同、pays=1、paid=120000',
  `http=${f1.status}/${f2.status}/${f3.status} ids=${f1.body.data?.orderId},${f2.body.data?.orderId},${f3.body.data?.orderId} pays=${fDb[0]?.pays} paid=${fDb[0]?.paid}`,
  f1.body.data?.orderId === f2.body.data?.orderId && f2.body.data?.orderId === f3.body.data?.orderId &&
    Number(fDb[0]?.pays) === 1 && Number(fDb[0]?.paid) === 120000);

// 2b. 定金 2 次
const s2 = await createSlot();
const k2 = `retest-deposit-${Date.now()}`;
const d1 = await cashierOrder(manager, s2, { paidAmount: 50000 }, k2);
const d2 = await cashierOrder(manager, s2, { paidAmount: 50000 }, k2);
const dDb = await q(
  `SELECT o.paid_amount AS paid, COUNT(p.id) AS pays FROM booking_order o
     LEFT JOIN payment_record p ON p.order_id=o.id WHERE o.idempotency_key=? GROUP BY o.id`, [k2]);
record('2b-定金重放', '定金同一 Key 2 次：paid=50000 且仅 1 条流水',
  'pays=1 paid=50000',
  `http=${d1.status}/${d2.status} ids=${d1.body.data?.orderId},${d2.body.data?.orderId} pays=${dDb[0]?.pays} paid=${dDb[0]?.paid}`,
  d1.body.data?.orderId === d2.body.data?.orderId && Number(dDb[0]?.pays) === 1 && Number(dDb[0]?.paid) === 50000);

// 2c. 补差（登记收款）2 次
const s3 = await createSlot();
const later = await cashierOrder(manager, s3, { collectMode: 'LATER', paidAmount: 0 }, `retest-later-${Date.now()}`);
const o3 = Number(later.body.data.orderId);
const k3 = `retest-extra-${Date.now()}`;
const e1 = await api('POST', `/store/orders/${o3}/payments`, manager,
  { payType: 'EXTRA', payMethod: 'CASH', amount: 20000, collectedNote: '补差登记' },
  { 'Idempotency-Key': k3 });
const e2 = await api('POST', `/store/orders/${o3}/payments`, manager,
  { payType: 'EXTRA', payMethod: 'CASH', amount: 20000, collectedNote: '补差登记' },
  { 'Idempotency-Key': k3 });
const eDb = await q(
  `SELECT paid_amount AS paid, (SELECT COUNT(*) FROM payment_record WHERE order_id=? AND pay_type='EXTRA') AS extras
     FROM booking_order WHERE id=?`, [o3, o3]);
record('2c-补差重放', '补差同一 Key 2 次：仅 1 条 EXTRA、paid 只加一次',
  'extras=1 paid=20000',
  `http=${e1.status}/${e2.status} extras=${eDb[0]?.extras} paid=${eDb[0]?.paid}`,
  [200, 201].includes(e1.status) && [200, 201].includes(e2.status) &&
    Number(eDb[0]?.extras) === 1 && Number(eDb[0]?.paid) === 20000);

// 2d. 同 Key 不同请求体
const s4 = await createSlot();
const k4 = `retest-diff-${Date.now()}`;
const diff1 = await cashierOrder(manager, s4, {}, k4);
const diff2 = await cashierOrder(manager, s4, { paidAmount: 60000 }, k4);
const diffCount = await q('SELECT COUNT(*) AS c FROM booking_order WHERE idempotency_key=?', [k4]);
record('2d-不同请求体', '同 Key 不同请求体返回 422 且不新增单',
  'HTTP422/42200 count=1',
  `http=${diff1.status}/${diff2.status} code=${diff2.body?.code} msg=${diff2.body?.message} count=${diffCount[0]?.c}`,
  diff1.status === 201 && diff2.status === 422 && diff2.body?.code === 42200 && Number(diffCount[0]?.c) === 1);

// 2e. 并发同 Key
const s5 = await createSlot();
const k5 = `retest-concurrent-${Date.now()}`;
const [c1, c2] = await Promise.all([
  cashierOrder(manager, s5, {}, k5),
  cashierOrder(manager, s5, {}, k5),
]);
const cDb = await q(
  `SELECT COUNT(*) AS orders, (SELECT COUNT(*) FROM payment_record p JOIN booking_order o ON o.id=p.order_id
     WHERE o.idempotency_key=?) AS pays FROM booking_order WHERE idempotency_key=?`, [k5, k5]);
const statuses = [c1.status, c2.status].sort().join(',');
record('2e-并发', '并发同 Key：一个成功、一个 409（或幂等返回同单），不重复收款',
  'statuses=201,409 且 orders=1 pays=1（允许 201,201 同单）',
  `statuses=${statuses} ids=${c1.body.data?.orderId},${c2.body.data?.orderId} orders=${cDb[0]?.orders} pays=${cDb[0]?.pays}`,
  Number(cDb[0]?.orders) === 1 && Number(cDb[0]?.pays) === 1 &&
    (statuses === '201,409' || (statuses === '201,201' && c1.body.data?.orderId === c2.body.data?.orderId)),
  { expectHardConflict: statuses === '201,409' });

// 3. P2：前台改价 40300
const s6 = await createSlot();
const fo = await cashierOrder(front, s6, { paidAmount: 90000, overrideAmount: 90000, overrideReason: '前台改价测试' });
record('3a-改价权限', '前台直接传改价参数返回 403/40300',
  'HTTP403 code=40300',
  `http=${fo.status} code=${fo.body?.code} msg=${fo.body?.message}`,
  fo.status === 403 && fo.body?.code === 40300);

// 3b. 重试计数递增
const s7 = await createSlot();
const ro = Number((await cashierOrder(manager, s7, {}, `retest-retry-order-${Date.now()}`)).body.data.orderId);
const rf = await q(
  `INSERT INTO refund_record (order_id,refund_no,amount,reason,status,fail_reason,retry_count,
     requested_by,request_source,requested_at) VALUES (?,?,120000,'重试计数复测','FAILED','渠道超时',2,1,'SHOP',?)`,
  [ro, `RT${Date.now()}`, fmt(Date.now() - 3600000)]);
const retry = await api('POST', `/store/refunds/${rf.insertId}/retry`, manager, {});
const rfDb = await q('SELECT status, retry_count AS retryCount FROM refund_record WHERE id=?', [rf.insertId]);
record('3b-重试计数', 'FAILED 重试后 retry_count 递增',
  'retryCount 2→3',
  `http=${retry.status} status=${rfDb[0]?.status} retryCount=${rfDb[0]?.retryCount}`,
  retry.status === 201 && Number(rfDb[0]?.retryCount) === 3);

// 3c. 撤回后不可再申请
const s8 = await createSlot();
const o8 = await playerOrder(player, s8);
const req8 = await api('POST', `/orders/${o8}/refund-request`, player, { reasonCode: 'NO_TIME' });
const wd8 = await api('POST', `/orders/${o8}/refund-request/cancel`, player);
const again8 = await api('POST', `/orders/${o8}/refund-request`, player, { reasonCode: 'NO_TIME' });
const d8 = await api('GET', `/orders/${o8}`, player);
record('3c-撤回后不可再申请', '撤回后再次申请被 422 拒绝，按钮能力关闭',
  'req=201 withdraw=201 again=422 canRequestRefund=false',
  `req=${req8.status} wd=${wd8.status} again=${again8.status}/${again8.body?.code} msg=${again8.body?.message} can=${d8.body.data?.order?.canRequestRefund}`,
  req8.status === 201 && wd8.status === 201 && again8.status === 422 &&
    d8.body.data?.order?.canRequestRefund === false);

// 3d. N-19 / N-20 通知
const s9 = await createSlot();
const o9 = await playerOrder(player, s9);
await api('POST', `/orders/${o9}/refund-request`, player, { reasonCode: 'NO_TIME' });
const q9 = await api('GET', '/store/refunds?shopId=1&queue=REQUESTED&pageSize=100', manager);
const row9 = (q9.body.data.list ?? []).find((x) => String(x.orderId) === String(o9));
const reject9 = await api('POST', `/store/refunds/${row9.refundId}/reject`, manager, { reason: '复测驳回原因说明' });
const notif = await q(
  `SELECT scene_code, COUNT(*) AS cnt FROM notification_record WHERE order_id=? GROUP BY scene_code`, [o9]);
const n19 = notif.find((x) => x.scene_code === 'N-19');
const n20 = notif.find((x) => x.scene_code === 'N-20');
record('3d-通知编码', '申请发 N-19、驳回发 N-20',
  'N-19≥1 N-20≥1',
  `reject=${reject9.status} N-19=${n19?.cnt ?? 0} N-20=${n20?.cnt ?? 0} all=${notif.map((x) => x.scene_code).join('/')}`,
  reject9.status === 201 && Number(n19?.cnt) >= 1 && Number(n20?.cnt) >= 1);

// 3e. 线下登记路径与角色
const s10 = await createSlot();
const o10 = await playerOrder(player, s10);
await api('POST', `/orders/${o10}/refund-request`, player, { reasonCode: 'NO_TIME' });
const q10 = await api('GET', '/store/refunds?shopId=1&queue=REQUESTED&pageSize=100', manager);
const row10 = (q10.body.data.list ?? []).find((x) => String(x.orderId) === String(o10));
await api('POST', `/store/refunds/${row10.refundId}/approve`, manager, {});
const offlineFront = await api('POST', `/store/refunds/${row10.refundId}/offline-settle`, front,
  { amount: row10.amount, payMethod: 'CASH', note: '前台登记' });
const oldManual = await api('POST', `/store/refunds/${row10.refundId}/manual`, manager,
  { amount: row10.amount, payMethod: 'CASH' });
const offlineFinance = await api('POST', `/store/refunds/${row10.refundId}/offline-settle`, finance,
  { amount: row10.amount, payMethod: 'CASH', note: '财务登记', voucherNo: 'V-RT-001' });
const o10db = await q('SELECT status, refunded_amount AS refunded FROM booking_order WHERE id=?', [o10]);
const s10db = await q('SELECT sold_seats AS sold FROM slot WHERE id=?', [s10]);
record('3e-线下登记路径/角色', '/offline-settle 店长/财务可用、前台 403、旧 /manual 404',
  'front=403 finance=201 manual=404 order REFUNDED sold=0',
  `front=${offlineFront.status} finance=${offlineFinance.status}/${offlineFinance.body?.code} manual=${oldManual.status} order=${o10db[0]?.status} sold=${s10db[0]?.sold}`,
  offlineFront.status === 403 && offlineFinance.status === 201 &&
    oldManual.status === 404 && o10db[0]?.status === 'REFUNDED' && Number(s10db[0]?.sold) === 0);

fs.mkdirSync('/workspace/storyhouse-booking-jhgcq65s/acceptance-b25-block1-retest', { recursive: true });
fs.writeFileSync('/workspace/storyhouse-booking-jhgcq65s/acceptance-b25-block1-retest/retest-results.json',
  JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2));
const failed = results.filter((r) => !r.pass);
console.log(`\n共 ${results.length} 项，PASS ${results.length - failed.length}，FAIL ${failed.length}`);
if (failed.length) console.log('FAIL:', failed.map((f) => f.id).join(', '));
await owner.end();
await app.end();
