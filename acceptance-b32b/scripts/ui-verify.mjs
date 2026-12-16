import fs from 'node:fs';
import path from 'node:path';

const API = 'http://127.0.0.1:3000/api';
const CDP = 'http://127.0.0.1:9222';
const OUT = '/workspace/storyhouse-booking-zoxteq5p/acceptance-b32b/evidence';
fs.mkdirSync(OUT, { recursive: true });

const login = await fetch(`${API}/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ phone: '13800000000', code: '123456' }),
});
const loginBody = await login.json();
const token = loginBody?.data?.accessToken;
if (!token) throw new Error('login failed ' + JSON.stringify(loginBody));

const target = await (await fetch(`${CDP}/json/new?about%3Ablank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let seq = 0;
const pending = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
  }
};
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return res.result?.value;
}
async function waitFor(expr, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(expr)) return true;
    await sleep(300);
  }
  return false;
}
async function shot(name, width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(700);
  const metrics = await send('Page.getLayoutMetrics');
  const content = metrics.cssContentSize || metrics.contentSize;
  const res = await send('Page.captureScreenshot', {
    format: 'png', captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height: Math.min(Math.max(content.height, height), 4000), scale: 1 },
  });
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
  return { file, contentSize: content };
}

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:5173/login' });
await sleep(1500);
await evaluate(`localStorage.setItem('storyhouse_access_token', ${JSON.stringify(token)}); 'ok'`);
await send('Page.navigate', { url: 'http://127.0.0.1:5173/reconciliation' });
const loaded = await waitFor(`document.body && document.body.innerText.includes('日终批次')`, 20000);
await sleep(1200);

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${JSON.stringify(detail)}`);
}

const desktopShot = await shot('reconcile-1440.png', 1440, 900);
const desktopText = await evaluate(`document.body.innerText`);
const desktopMetrics = await evaluate(`({scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, hasHint: document.body.innerText.includes('对账请使用桌面端')})`);
check('1440 page loaded', loaded && desktopText.includes('日终批次'), { loaded });
check('1440 no desktop-only hint', !desktopMetrics.hasHint, desktopMetrics);
check('1440 shows 线上通道未接入', desktopText.includes('线上通道未接入'), desktopMetrics);
check('1440 shows 押金仅展示', desktopText.includes('押金仅展示'), desktopMetrics);
check('1440 shows 差异队列 + 单独重跑 note', desktopText.includes('差异队列') && desktopText.includes('失败门店可单独重跑'), desktopMetrics);
check('1440 no horizontal overflow', desktopMetrics.scrollWidth <= desktopMetrics.innerWidth + 1, desktopMetrics);

await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:5173/reconciliation' });
await waitFor(`document.body && document.body.innerText.includes('对账请使用桌面端')`, 8000);
const m375 = await evaluate(`({w: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, text: document.body.innerText, hasRunButton: document.body.innerText.includes('执行日终'), hasTable: document.body.innerText.includes('触发/操作人')})`);
check('375 shows 对账请使用桌面端', m375.text.includes('对账请使用桌面端'), { w: m375.w });
check('375 hides 日终批次表/执行日终', !m375.hasRunButton && !m375.hasTable, { hasRunButton: m375.hasRunButton, hasTable: m375.hasTable });
check('375 no horizontal overflow', m375.scrollWidth <= m375.w + 1, { scrollWidth: m375.scrollWidth, w: m375.w });
await shot('reconcile-375.png', 375, 812);

await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:5173/reconciliation' });
const hint320 = await waitFor(`document.body && document.body.innerText.includes('对账请使用桌面端')`, 1200);
const m320 = await evaluate(`({w: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, text: document.body.innerText, hasRunButton: document.body.innerText.includes('执行日终'), hasTable: document.body.innerText.includes('触发/操作人')})`);
check('320 shows 对账请使用桌面端', hint320 && m320.text.includes('对账请使用桌面端'), { w: m320.w, hint320 });
check('320 hides 日终批次表/执行日终', !m320.hasRunButton && !m320.hasTable, { hasRunButton: m320.hasRunButton, hasTable: m320.hasTable });
check('320 no horizontal overflow', m320.scrollWidth <= m320.w + 1, { scrollWidth: m320.scrollWidth, w: m320.w });
await shot('reconcile-320.png', 320, 700);
await sleep(2200);
const switched = await evaluate(`document.body.innerText.includes('手机模式') || document.body.innerText.includes('现场 ·')`);
console.log(`INFO | 320 auto-switch to field mode after 1.5s = ${switched}`);

const summary = { url: 'http://127.0.0.1:5173/reconciliation', checks, shots: [desktopShot.file, path.join(OUT, 'reconcile-375.png'), path.join(OUT, 'reconcile-320.png')] };
console.log('SUMMARY ' + JSON.stringify(summary));
ws.close();
if (checks.some((c) => !c.ok)) process.exit(1);
