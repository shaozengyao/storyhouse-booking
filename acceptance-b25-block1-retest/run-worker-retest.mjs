/** 修复版 AC-17 自动退款 worker 复测：成功后回写订单/名额，且重跑不重复扣减 */
import mysql from 'mysql2/promise';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:3000/api';
const db = await mysql.createConnection({
  host: '127.0.0.1', port: 3306, user: 'storyhouse', password: 'storyhouse', database: 'storyhouse', timezone: '+08:00',
});
const pad = (v) => String(v).padStart(2, '0');
const fmt = (ms) => {
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};
const q = async (sql, p = []) => (await db.query(sql, p))[0];
const api = async (method, path, token, body) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const login = async (phone, type = 'STAFF') => (await api('POST', '/auth/login', null, { phone, code: '123456', accountType: type })).body.data.accessToken;
const manager = await login('13800000000');
const player = await login('13900000001', 'PLAYER');

const start = Date.now() + 12 * 3600000;
const slot = await q(
  `INSERT INTO slot (shop_id,theme_id,room_id,start_at,end_at,duration_min,buffer_min,sale_mode,min_players,
     max_players,package_price,seat_price,deposit_type,deposit_value,status,mini_visible,group_deadline,sold_seats,note)
   VALUES (1,1,2,?,?,90,15,'PACKAGE',8,8,120000,12000,'RATE',0.3,'PUBLISHED',1,?,0,'__retest_worker__')`,
  [fmt(start), fmt(start + 90 * 60000), fmt(start - 120 * 60000)],
);
const slotId = Number(slot.insertId);
const created = await api('POST', '/orders', player, {
  slotId: String(slotId), mode: 'PACKAGE', seats: 8, contactName: 'worker复测', contactPhone: '13800000008', rulesAccepted: true,
});
const orderId = Number(created.body.data.orderId);
await api('POST', '/payments/prepay', player, { orderId: String(orderId) });
await api('POST', '/payments/mock/settle', player, { orderId: String(orderId) });
await api('POST', `/orders/${orderId}/refund-request`, player, { reasonCode: 'NO_TIME' });
const list = await api('GET', '/store/refunds?shopId=1&queue=REQUESTED&pageSize=100', manager);
const row = (list.body.data.list ?? []).find((x) => String(x.orderId) === String(orderId));
const meta = list.body.data.meta;
await api('POST', `/store/refunds/${row.refundId}/approve`, manager, { note: '自动退款复测' });

let first = null;
for (let i = 0; i < 12; i += 1) {
  await new Promise((r) => setTimeout(r, 5000));
  first = (await q(
    `SELECT r.status AS refundStatus, o.status AS orderStatus, o.refunded_amount AS refunded,
            o.paid_amount AS paid, s.sold_seats AS sold
       FROM refund_record r JOIN booking_order o ON o.id=r.order_id JOIN slot s ON s.id=o.slot_id
      WHERE r.id=?`, [row.refundId]))[0];
  if (first?.refundStatus === 'SUCCESS') break;
}
await new Promise((r) => setTimeout(r, 35000));
const second = (await q(
  `SELECT r.status AS refundStatus, o.status AS orderStatus, o.refunded_amount AS refunded,
          o.paid_amount AS paid, s.sold_seats AS sold
     FROM refund_record r JOIN booking_order o ON o.id=r.order_id JOIN slot s ON s.id=o.slot_id
    WHERE r.id=?`, [row.refundId]))[0];
const notif = await q(
  "SELECT scene_code, COUNT(*) AS cnt FROM notification_record WHERE order_id=? GROUP BY scene_code", [orderId]);

const result = {
  meta, orderId, refundId: row.refundId, first, second, notifications: notif,
  pass1: meta?.modeText === '自动退款已开启' && first?.refundStatus === 'SUCCESS' &&
    first?.orderStatus === 'REFUNDED' && Number(first?.refunded) === Number(first?.paid) && Number(first?.sold) === 0,
  pass2: second?.refundStatus === 'SUCCESS' && Number(second?.refunded) === Number(first?.refunded) &&
    Number(second?.sold) === 0 && second?.orderStatus === 'REFUNDED',
  pass3: (notif.find((x) => x.scene_code === 'N-20')?.cnt ?? 0) >= 1,
};
result.pass = result.pass1 && result.pass2 && result.pass3;
console.log(JSON.stringify(result, null, 2));
fs.writeFileSync('/workspace/storyhouse-booking-jhgcq65s/acceptance-b25-block1-retest/worker-results.json', JSON.stringify(result, null, 2));
await db.end();
