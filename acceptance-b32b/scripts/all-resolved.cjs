const mysql = require('mysql2/promise');

const API = 'http://127.0.0.1:3000/api';
const DATE = '2026-10-07';
const MARK = `AR32B${String(Date.now()).slice(-8)}`;

(async () => {
  const conn = await mysql.createConnection({ host: '127.0.0.1', port: 3307, user: 'root', password: 'RootB32b!', database: 'storyhouse_fresh', timezone: '+08:00' });
  const q = async (sql, params = []) => (await conn.execute(sql, params))[0];
  const one = async (sql, params = []) => (await q(sql, params))[0] ?? null;

  // cleanup prior run for shop 1 / DATE
  await q(`DELETE d FROM payment_reconcile_diff d JOIN payment_reconcile r ON r.id=d.reconcile_id WHERE r.shop_id=1 AND r.reconcile_date=?`, [DATE]);
  await q(`DELETE FROM payment_reconcile WHERE shop_id=1 AND reconcile_date=?`, [DATE]);
  const stale = await q(`SELECT id FROM booking_order WHERE order_no LIKE 'AR32B%'`);
  if (stale.length) {
    const ids = stale.map((r) => r.id).join(',');
    await q(`DELETE FROM refund_item WHERE order_id IN (${ids})`);
    await q(`DELETE FROM refund_record WHERE order_id IN (${ids})`);
    await q(`DELETE FROM payment_record WHERE order_id IN (${ids})`);
    await q(`DELETE FROM order_addon WHERE order_id IN (${ids})`);
    await q(`DELETE FROM booking_order WHERE id IN (${ids})`);
  }
  await q(`DELETE FROM slot WHERE note LIKE 'AR32B%' AND start_at>=? AND start_at<?`, [`${DATE} 00:00:00`, `2026-10-08 00:00:00`]);

  const theme = await one(`SELECT id FROM theme WHERE shop_id=1 ORDER BY id LIMIT 1`);
  const room = await one(`SELECT id FROM room WHERE shop_id=1 ORDER BY id LIMIT 1`);
  const slot = await q(`INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, sale_mode, min_players, max_players, package_price, seat_price, status, note)
    VALUES (1, ?, ?, ?, ?, 120, 'GROUP', 4, 8, 128800, 16800, 'PUBLISHED', ?)`, [theme.id, room.id, `${DATE} 14:00:00`, `${DATE} 16:00:00`, `${MARK}-slot`]);
  const order = await q(`INSERT INTO booking_order (order_no, shop_id, slot_id, mode, seats, contact_name, contact_phone, total_amount, deposit_amount, paid_amount, refunded_amount, status, channel, paid_at, created_at, remark)
    VALUES (?, 1, ?, 'GROUP', 2, '全结案测试', '13800138101', 30000, 0, 10000, 500, 'CONFIRMED', 'OFFLINE', ?, ?, ?)`, [`${MARK}O`, slot.insertId, `${DATE} 10:00:00`, `${DATE} 09:50:00`, MARK]);
  await q(`INSERT INTO payment_record (order_id, out_trade_no, pay_type, provider, amount, status, paid_at) VALUES (?, ?, 'FULL', 'CASH', 10000, 'SUCCESS', ?)`, [order.insertId, `${MARK}P1`, `${DATE} 10:00:00`]);
  for (const [i, amount] of [[1, 300], [2, 200]]) {
    await q(`INSERT INTO refund_record (order_id, refund_no, amount, reason, status, requested_at, finished_at, shop_id, created_at)
      VALUES (?, ?, ?, '归属错误', 'SUCCESS', ?, ?, 999999, ?)`, [order.insertId, `${MARK}R${i}`, amount, `${DATE} 1${i}:00:00`, `${DATE} 1${i}:05:00`, `${DATE} 1${i}:00:00`]);
  }

  const login = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '13800000000', code: '123456' }) })).json();
  const token = login.data.accessToken;
  const call = async (method, path, body) => {
    const res = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };

  const run = await call('POST', '/store/finance/reconcile-runs', { shopId: '1', date: DATE });
  const r = run.body.data.results[0];
  console.log('RUN', JSON.stringify({ status: r.status, countDelta: r.countDelta, netDelta: r.netDelta, openDiffCount: r.openDiffCount }));
  const list = await call('GET', `/store/finance/reconcile-runs/diffs?reconcileId=${r.id}&status=OPEN`);
  const diffs = list.body.data.list;
  console.log('OPEN_DIFFS', JSON.stringify(diffs.map((d) => ({ id: d.id, bizKey: d.bizKey, diffType: d.diffType, deltaFen: d.deltaFen }))));
  if (diffs.length !== 2) throw new Error(`expected 2 diffs, got ${diffs.length}`);

  const first = await call('POST', `/store/finance/reconcile-runs/diffs/${diffs[0].id}/resolve`, { resolution: 'IGNORE', reason: '第一条忽略测试' });
  console.log('AFTER_FIRST', JSON.stringify({ diffStatus: first.body.data.diff.status, runStatus: first.body.data.run.status, open: first.body.data.run.openDiffCount, resolved: first.body.data.run.resolvedDiffCount }));
  const second = await call('POST', `/store/finance/reconcile-runs/diffs/${diffs[1].id}/resolve`, { resolution: 'SUSPEND', reason: '第二条挂账测试' });
  console.log('AFTER_SECOND', JSON.stringify({ diffStatus: second.body.data.diff.status, runStatus: second.body.data.run.status, open: second.body.data.run.openDiffCount, resolved: second.body.data.run.resolvedDiffCount }));
  const db = await one(`SELECT status FROM payment_reconcile WHERE id=?`, [r.id]);
  console.log('DB_STATUS', db.status);

  const ok = first.body.data.diff.status === 'IGNORED'
    && first.body.data.run.status === 'DIFF' && first.body.data.run.openDiffCount === 1
    && second.body.data.diff.status === 'RESOLVED'
    && second.body.data.run.status === 'RESOLVED' && second.body.data.run.openDiffCount === 0
    && db.status === 'RESOLVED';
  console.log(ok ? 'ALL_RESOLVED_PASS' : 'ALL_RESOLVED_FAIL');
  await conn.end();
  if (!ok) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
