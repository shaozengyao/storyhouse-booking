/**
 * B3-2c 独立验收脚本（只读调用 API，不改代码）
 * 覆盖：
 *  1) 审计「操作人」按 ID / 手机号 / 姓名检索，分页 total 一致，列表与导出 CSV 口径一致
 *  2) 创建导出省略 from/to：默认「昨天单日」，CSV 实际只含昨天
 *  3) 导出记录列表 requestedByName 与 CSV 头部「操作人」一致
 *  4) 参数校验回归（非法日期、from>to 仍报错）
 *
 * 用法：node verify-b32c.mjs   （API 默认 http://127.0.0.1:3100/api）
 */
const API = process.env.B32C_API ?? 'http://127.0.0.1:3100/api';

const results = [];
let failed = 0;
function check(name, ok, detail) {
  const pass = Boolean(ok);
  if (!pass) failed += 1;
  results.push({ name, ok: pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${detail === undefined ? '' : JSON.stringify(detail)}`);
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function localDate(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
  return now.toISOString().slice(0, 10);
}
const yesterday = localDate(-1);
const today = localDate(0);

async function api(method, path, token, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

async function login(phone) {
  const res = await api('POST', '/auth/login', null, { phone, code: '123456' });
  if (res.status !== 200 || res.body?.code !== 0) {
    throw new Error(`login ${phone} failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { token: res.body.data.accessToken, userId: String(res.body.data.user.userId), name: res.body.data.user.name };
}

async function waitTask(token, id) {
  const deadline = Date.now() + 15000;
  for (;;) {
    const res = await api('GET', `/store/exports/${id}`, token);
    const task = res.body?.data;
    if (task && ['SUCCESS', 'FAILED', 'PARTIAL', 'EXPIRED'].includes(task.status)) return task;
    if (Date.now() > deadline) throw new Error(`export ${id} timeout: ${JSON.stringify(task)}`);
    await sleep(150);
  }
}

function parseCsv(content) {
  const lines = content.replace(/^\uFEFF/, '').split(/\r\n/);
  const meta = {};
  let headerIndex = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] === '') {
      headerIndex = i + 1;
      break;
    }
    const comma = lines[i].indexOf(',');
    meta[lines[i].slice(0, comma)] = lines[i].slice(comma + 1);
  }
  const header = headerIndex >= 0 ? lines[headerIndex].split(',') : [];
  const rows = [];
  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    if (lines[i] === '') continue;
    rows.push(lines[i].split(','));
  }
  return { meta, header, rows };
}

async function downloadCsv(token, taskId) {
  const res = await fetch(`${API}/store/exports/${taskId}/download`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const text = await res.text();
  return { status: res.status, text };
}

// ---------------------------------------------------------------- 登录
const manager = await login('13800000000');
check('登录 13800000000 成功（店长）', Boolean(manager.token), { userId: manager.userId, name: manager.name });

// ------------------------------------------------- 1) 审计操作人检索
const audit = async (query) => api('GET', `/store/audit-logs?${query}`, manager.token);
const idsOf = (rows) => rows.map((r) => String(r.id)).sort();

const byId = await audit('actor=1&objectType=B32C_TEST&pageSize=20');
check('审计 actor=1（按 ID）HTTP 200', byId.status === 200, { status: byId.status });
eq('审计 actor=1 total=5', byId.body?.data?.total, 5);
eq('审计 actor=1 返回对象 9001~9005', idsOf(byId.body.data.list.map((r) => ({ id: r.objectId }))), ['9001', '9002', '9003', '9004', '9005'].sort());

const byPhone = await audit('actor=13800000000&objectType=B32C_TEST&pageSize=20');
eq('审计 actor=手机号 13800000000 total=5（不再被当作 actor_id）', byPhone.body?.data?.total, 5);
eq('审计 手机号 与 ID 查询返回同一批记录', idsOf(byPhone.body.data.list), idsOf(byId.body.data.list));

const byName = await audit(`actor=${encodeURIComponent('演示店长')}&objectType=B32C_TEST&pageSize=20`);
eq('审计 actor=姓名 演示店长 total=5', byName.body?.data?.total, 5);
eq('审计 姓名 与 ID 查询返回同一批记录', idsOf(byName.body.data.list), idsOf(byId.body.data.list));

const byPartial = await audit(`actor=${encodeURIComponent('店长')}&objectType=B32C_TEST&pageSize=20`);
check('审计 actor=姓名片段「店长」可模糊命中（>=5）', Number(byPartial.body?.data?.total) >= 5, { total: byPartial.body?.data?.total });

const byFrontPhone = await audit('actor=13800000002&objectType=B32C_TEST&pageSize=20');
eq('审计 actor=前台手机号 13800000002 total=2', byFrontPhone.body?.data?.total, 2);
eq('审计 前台手机号 命中对象 9201/9202', byFrontPhone.body.data.list.map((r) => String(r.objectId)).sort(), ['9201', '9202'].sort());

const byUnknownNumber = await audit('actor=99999999999&objectType=B32C_TEST&pageSize=20');
eq('审计 actor=不存在的纯数字 total=0', byUnknownNumber.body?.data?.total, 0);

const byPhoneOtherType = await audit('actor=13800000000&objectType=B32C_OTHER&pageSize=20');
eq('审计 手机号 + objectType 组合过滤 total=1', byPhoneOtherType.body?.data?.total, 1);
eq('审计 组合过滤命中 9101', byPhoneOtherType.body.data.list.map((r) => String(r.objectId)), ['9101']);

const full = byPhone.body.data.list.map((r) => String(r.id));
const page1 = await audit('actor=13800000000&objectType=B32C_TEST&pageSize=2&page=1');
const page2 = await audit('actor=13800000000&objectType=B32C_TEST&pageSize=2&page=2');
const page3 = await audit('actor=13800000000&objectType=B32C_TEST&pageSize=2&page=3');
eq('分页 每页 total 都是 5', [page1.body.data.total, page2.body.data.total, page3.body.data.total], [5, 5, 5]);
const pagedIds = [...page1.body.data.list, ...page2.body.data.list, ...page3.body.data.list].map((r) => String(r.id));
eq('分页 3 页合并 = 全量 5 条且无重复', [pagedIds.length, new Set(pagedIds).size, JSON.stringify(pagedIds)], [5, 5, JSON.stringify(full)]);
const page4 = await audit('actor=13800000000&objectType=B32C_TEST&pageSize=2&page=4');
eq('分页 第 4 页为空但 total 仍为 5', [page4.body.data.list.length, page4.body.data.total], [0, 5]);

const scoped = await audit('shopId=1&actor=13800000000&objectType=B32C_TEST&pageSize=20');
eq('审计 显式 shopId=1 时 total 仍为 5', scoped.body?.data?.total, 5);

const crossShop = await audit('shopId=2&actor=13800000000&objectType=B32C_TEST&pageSize=20');
check('审计 跨店 shopId=2 被拒绝（403）', crossShop.status === 403, { status: crossShop.status, body: crossShop.body?.code });

const badObjectId = await audit('objectId=abc');
check('审计 objectId 非数字仍返回 422（回归）', badObjectId.status === 422, { status: badObjectId.status });

const auditCsvRes = await fetch(`${API}/store/audit-logs/export?actor=13800000000&objectType=B32C_TEST`, {
  headers: { authorization: `Bearer ${manager.token}` },
});
const auditCsv = await auditCsvRes.text();
const auditCsvLines = auditCsv.replace(/^\uFEFF/, '').split(/\r\n/).filter((l) => l !== '');
const auditHeaderIdx = auditCsvLines.findIndex((line) => line.startsWith('时间,门店,操作人'));
const auditCsvMeta = {};
for (const line of auditCsvLines.slice(0, auditHeaderIdx)) {
  const comma = line.indexOf(',');
  auditCsvMeta[line.slice(0, comma)] = line.slice(comma + 1);
}
const auditDataRows = auditCsvLines.slice(auditHeaderIdx + 1);
eq('审计 CSV 头部行数 = total = 5', auditCsvMeta['行数'], '5');
eq('审计 CSV 数据行数 = 5', auditDataRows.length, 5);
check('审计 CSV 每行操作人列都是姓名', auditDataRows.every((line) => line.split(',')[2] === manager.name), {
  actors: auditDataRows.map((line) => line.split(',')[2]),
});

// ------------------------------------------------- 2) 导出省略 from/to
const createDefault = await api('POST', '/store/exports', manager.token, { exportType: 'ORDER' });
check('POST /store/exports 省略 from/to 不再 422', createDefault.status === 201, {
  status: createDefault.status,
  message: createDefault.body?.message,
});
const defaultTaskId = createDefault.body?.data?.id;
const defaultTask = await waitTask(manager.token, defaultTaskId);
eq('省略 from/to 的默认区间 = 昨天单日', [defaultTask.filter?.from, defaultTask.filter?.to], [yesterday, yesterday]);
eq('默认区间导出状态 SUCCESS', defaultTask.status, 'SUCCESS');
eq('默认区间导出行数 = 1（昨天那一单）', Number(defaultTask.rowCount), 1);
eq('详情 filter 同为昨天单日', [defaultTask.filter?.from, defaultTask.filter?.to], [yesterday, yesterday]);

const csvDefault = await downloadCsv(manager.token, defaultTaskId);
const parsedDefault = parseCsv(csvDefault.text);
check('CSV 可下载（HTTP 200）', csvDefault.status === 200, { status: csvDefault.status });
eq('CSV 头部时间范围 = 昨天 至 昨天', parsedDefault.meta['时间范围'], `${yesterday} 至 ${yesterday}（Asia/Shanghai）`);
eq('CSV 头部行数 = 1', parsedDefault.meta['行数'], '1');
eq('CSV 数据行数 = 1', parsedDefault.rows.length, 1);
const startAtIdx = parsedDefault.header.indexOf('开场时间');
check('CSV 数据行确实落在昨天（下单/开场时间含昨天日期）', parsedDefault.rows.length === 1 && parsedDefault.rows[0].some((v) => v.startsWith(yesterday)), {
  header: parsedDefault.header,
  startAt: startAtIdx >= 0 ? parsedDefault.rows[0][startAtIdx] : null,
});

// 对照：显式导出今天，应只含今天那单
const createToday = await api('POST', '/store/exports', manager.token, { exportType: 'ORDER', from: today, to: today });
const todayTask = await waitTask(manager.token, createToday.body?.data?.id);
eq('显式 from/to=今天 的导出区间正确', [todayTask.filter?.from, todayTask.filter?.to], [today, today]);
eq('今天单日导出行数 = 1（今天那一单）', Number(todayTask.rowCount), 1);
const csvToday = parseCsv((await downloadCsv(manager.token, todayTask.id)).text);
check('今天导出 CSV 数据行落在今天', csvToday.rows.length === 1 && csvToday.rows[0].some((v) => v.startsWith(today)), {
  row: csvToday.rows[0]?.slice(0, 6),
});

// 只传 from：to 应默认等于 from（单日）
const onlyFrom = await api('POST', '/store/exports', manager.token, { exportType: 'ORDER', from: yesterday });
const onlyFromTask = await waitTask(manager.token, onlyFrom.body?.data?.id);
eq('只传 from 时 to 默认等于 from（单日）', [onlyFromTask.filter?.from, onlyFromTask.filter?.to], [yesterday, yesterday]);

// 只传 to：from 默认昨天（固定口径）
const onlyTo = await api('POST', '/store/exports', manager.token, { exportType: 'ORDER', to: today });
const onlyToTask = await waitTask(manager.token, onlyTo.body?.data?.id);
eq('只传 to=今天 时 from 默认昨天', [onlyToTask.filter?.from, onlyToTask.filter?.to], [yesterday, today]);

// 参数校验回归
const badDate = await api('POST', '/store/exports', manager.token, { exportType: 'ORDER', from: '2026/12/16' });
check('from 非法格式仍返回 400（回归）', badDate.status === 400, { status: badDate.status, message: badDate.body?.message });
const reversed = await api('POST', '/store/exports', manager.token, { exportType: 'ORDER', from: today, to: yesterday });
// 与 B3-2a 既有口径一致：区间颠倒返回 422（UnprocessableEntity）
check('from > to 仍被拒绝（422，回归）', reversed.status === 422, { status: reversed.status, message: reversed.body?.message });

// ------------------------------------------------- 3) 操作人姓名一致性
const listRes = await api('GET', '/store/exports?pageSize=50', manager.token);
check('导出记录列表 HTTP 200', listRes.status === 200, { status: listRes.status });
const listRows = listRes.body?.data?.list ?? listRes.body?.data?.items ?? [];
const listed = listRows.find((row) => String(row.id) === String(defaultTaskId));
check('列表返回 requestedByName 字段', Boolean(listed && 'requestedByName' in listed), { keys: listed ? Object.keys(listed).slice(0, 12) : null });
eq('列表操作人姓名 = CSV 头部操作人', [listed?.requestedByName, parsedDefault.meta['操作人']], [manager.name, manager.name]);
check('列表不再展示 #id 形式', !String(listed?.requestedByName ?? '').startsWith('#'), { requestedByName: listed?.requestedByName });

// ---------------------------------------------------------------- 汇总
const summary = {
  api: API,
  yesterday,
  today,
  checks: results.length,
  failed,
  results,
};
console.log('SUMMARY ' + JSON.stringify(summary));
if (failed > 0) process.exit(1);
