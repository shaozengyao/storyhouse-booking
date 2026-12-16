/** 修复版 UI 复测：S1 六 tab、320/375、1440/1280 无横向滚动 */
import fs from 'node:fs';
import path from 'node:path';

const OUT = '/workspace/storyhouse-booking-jhgcq65s/acceptance-b25-block1-retest/screenshots';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, name, expected, actual, pass) => {
  results.push({ id, name, expected, actual, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} | ${actual}`);
};

const targets = await (await fetch('http://127.0.0.1:9222/json')).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});
let id = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  }
});
const send = (method, params = {}) => {
  id += 1;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
};
await send('Page.enable');
await send('Runtime.enable');
const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', {
  width, height, deviceScaleFactor: 1, mobile: width < 500,
});
async function nav(url, wait = 3200) {
  await send('Page.navigate', { url });
  await sleep(500);
  if (url.includes('#')) await send('Page.reload', { ignoreCache: true });
  await sleep(wait);
}
const evalJs = async (expression) => (await send('Runtime.evaluate', {
  expression, awaitPromise: true, returnByValue: true,
})).result?.value;
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'));
};
const measure = `(() => {
  const d = document.documentElement, b = document.body;
  return { iw: innerWidth, overflow: Math.max(d.scrollWidth, b.scrollWidth) - innerWidth,
           text: (b.innerText || '').slice(0, 5000) };
})()`;
const token = async (phone, type = 'STAFF') => {
  const r = await fetch('http://127.0.0.1:3000/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, code: '123456', accountType: type }),
  });
  return (await r.json()).data.accessToken;
};
const manager = await token('13800000000');
const player = await token('13900000001', 'PLAYER');

// 店长端 1440/1280
async function storeCheck(tag, width) {
  await viewport(width, width === 1440 ? 900 : 800);
  await nav('http://127.0.0.1:5173/login', 2200);
  await evalJs(`localStorage.setItem('storyhouse_access_token', ${JSON.stringify(manager)}); true`);
  await nav('http://127.0.0.1:5173/dashboard', 3200);
  const dash = await evalJs(measure);
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('button,.el-button')].find((el) => el.offsetParent && el.innerText.includes('收银台'));
    if (btn) btn.click(); return Boolean(btn);
  })()`);
  await sleep(1500);
  const drawer = await evalJs(`(() => {
    const el = document.querySelector('.el-drawer'); if (!el) return null;
    const body = el.querySelector('.el-drawer__body');
    return { width: el.getBoundingClientRect().width,
             overflow: Math.max(el.scrollWidth, body?.scrollWidth ?? 0) - (body?.clientWidth ?? 0),
             text: el.innerText };
  })()`);
  await shot(`${tag}-cashier`);
  const pages = {};
  for (const pathName of ['refunds', 'reconciliation']) {
    await nav(`http://127.0.0.1:5173/${pathName}`, 2800);
    pages[pathName] = await evalJs(measure);
  }
  record(`UI-${tag}`, `${width}px 收银台/退款队列/对账无横向滚动`,
    'dash=0 drawer=560 refunds=0 recon=0',
    `dash=${dash.overflow} drawer=${drawer?.width}/${drawer?.overflow} refunds=${pages.refunds.overflow} recon=${pages.reconciliation?.overflow}`,
    dash.overflow <= 0 && Math.round(drawer?.width ?? 0) === 560 && drawer?.overflow <= 8 &&
      pages.refunds.overflow <= 0 && pages.reconciliation.overflow <= 0);
  await shot(`${tag}-reconciliation`);
}
await storeCheck('store-1440', 1440);
await storeCheck('store-1280', 1280);

// 玩家端 375 六 tab
await viewport(375, 812);
await nav('http://127.0.0.1:5174/', 2200);
await evalJs(`localStorage.setItem('sh_mini_token', ${JSON.stringify(player)}); true`);
await nav('http://127.0.0.1:5174/#/pages/orders/index', 3500);
const ordersPage = await evalJs(measure);
const tabs = ['全部', '待支付', '待成局', '待到场', '进行中', '已完成', '已取消'];
record('UI-375-tabs', 'S1 六筛选 tab（含全部共 7 个）保留',
  '7 个标签全部可见且无横向滚动',
  `overflow=${ordersPage.overflow} tabs=${tabs.filter((t) => ordersPage.text.includes(t)).join('/')}`,
  ordersPage.overflow <= 0 && tabs.every((t) => ordersPage.text.includes(t)));
await shot('mini-375-orders-tabs');
// 点击“已取消”筛选项，确认筛选交互未丢失
const clickCancel = await evalJs(`(() => {
  const el = [...document.querySelectorAll('uni-view,view,div,span')]
    .find((n) => n.offsetParent && n.innerText && n.innerText.trim() === '已取消');
  if (el) { el.click(); return true; } return false;
})()`);
await sleep(800);
const cancelled = await evalJs(measure);
record('UI-375-tab-click', '点击“已取消”tab 可切换且无报错',
  '点击成功且文本含“已取消”',
  `clicked=${clickCancel} overflow=${cancelled.overflow} hasText=${cancelled.text.includes('已取消')}`,
  clickCancel && cancelled.overflow <= 0 && cancelled.text.includes('已取消'));

// 320/375 详情与改签
async function miniCheck(tag, width, url, must, shotName, forbid = []) {
  await viewport(width, width === 320 ? 640 : 812);
  await nav(url, 3500);
  const m = await evalJs(measure);
  record(tag, `${width}px ${must.join('/')} 可见且无横向滚动`,
    `overflow<=0 且含 ${must.join('/')}${forbid.length ? `，不含 ${forbid.join('/')}` : ''}`,
    `overflow=${m.overflow} found=${must.filter((x) => m.text.includes(x)).join('/')} text=${m.text.replace(/\s+/g, ' ').slice(0, 150)}`,
    m.overflow <= 0 && must.every((x) => m.text.includes(x)) && !forbid.some((x) => m.text.includes(x)));
  await shot(shotName);
}
await miniCheck('UI-320-detail', 320, 'http://127.0.0.1:5174/#/pages/order-detail/index?orderId=13',
  ['改签', '申请取消', '联系门店'], 'mini-320-detail');
await miniCheck('UI-375-detail', 375, 'http://127.0.0.1:5174/#/pages/order-detail/index?orderId=13',
  ['改签', '申请取消', '联系门店'], 'mini-375-detail');
await miniCheck('UI-375-refund-status', 375, 'http://127.0.0.1:5174/#/pages/order-detail/index?orderId=14',
  ['申请已提交，等待门店确认', '撤回申请'], 'mini-375-refund-status');
await miniCheck('UI-320-reschedule', 320, 'http://127.0.0.1:5174/#/pages/reschedule/index?orderId=13',
  ['改签', '退 ¥200'], 'mini-320-reschedule', ['没有可改签']);
await miniCheck('UI-375-reschedule', 375, 'http://127.0.0.1:5174/#/pages/reschedule/index?orderId=13',
  ['改签', '退 ¥200'], 'mini-375-reschedule', ['没有可改签']);

fs.writeFileSync('/workspace/storyhouse-booking-jhgcq65s/acceptance-b25-block1-retest/ui-results.json',
  JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2));
const failed = results.filter((r) => !r.pass);
console.log(`\n共 ${results.length} 项，PASS ${results.length - failed.length}，FAIL ${failed.length}`);
if (failed.length) console.log('FAIL:', failed.map((f) => f.id).join(', '));
ws.close();
