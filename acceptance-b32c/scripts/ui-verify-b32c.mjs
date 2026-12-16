/**
 * B3-2c UI 验收（CDP，Chrome 9222）：375/320 下导出中心、审计查询保持当前路由不跳转，
 * 顶部提示改为「桌面端专页」文案；对照普通页面（订单）仍按原逻辑提示并切现场模式。
 * 另在 1440 下确认导出列表「操作人」显示姓名。
 */
import fs from 'node:fs';
import path from 'node:path';

const API = 'http://127.0.0.1:3100/api';
const WEB = 'http://127.0.0.1:5173';
const CDP = 'http://127.0.0.1:9222';
const OUT = '/workspace/storyhouse-booking-zoxteq5p/acceptance-b32c/evidence';
fs.mkdirSync(OUT, { recursive: true });

const DESKTOP_NOTICE = '当前页面仅支持桌面端，请使用宽度 ≥768px 的电脑浏览器打开';
const SWITCH_NOTICE = '手机宽度仅支持现场模式，正在为你切换';

const login = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ phone: '13800000000', code: '123456' }),
}).then((r) => r.json());
const token = login?.data?.accessToken;
if (!token) throw new Error('login failed ' + JSON.stringify(login));

const target = await (await fetch(`${CDP}/json/new?about%3Ablank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});
let seq = 0;
const pending = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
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
    await sleep(250);
  }
  return false;
}
async function shot(name, width, height) {
  const metrics = await send('Page.getLayoutMetrics');
  const content = metrics.cssContentSize || metrics.contentSize;
  const res = await send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height: Math.min(Math.max(content.height, height), 3000), scale: 1 },
  });
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
  return file;
}
async function goto(url, width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await sleep(400);
}

const checks = [];
function check(name, ok, detail) {
  const pass = Boolean(ok);
  checks.push({ name, ok: pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${JSON.stringify(detail ?? {})}`);
}

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: `${WEB}/login` });
await sleep(1800);
await evaluate(`localStorage.setItem('storyhouse_access_token', ${JSON.stringify(token)}); 'ok'`);

// ---------------- 1440 导出中心：操作人显示姓名 ----------------
await goto(`${WEB}/exports`, 1440, 900);
const deskLoaded = await waitFor(`document.body?.innerText.includes('导出中心')`, 20000);
await sleep(1500);
const desk = await evaluate(`({
  text: document.body.innerText,
  path: location.pathname,
  hasSwitch: document.body.innerText.includes(${JSON.stringify(SWITCH_NOTICE)}),
  hasDesk: document.body.innerText.includes(${JSON.stringify(DESKTOP_NOTICE)}),
  hasName: document.body.innerText.includes('演示店长'),
  hasHashOperator: /操作人[\\s\\S]{0,40}#\\d+/.test(document.body.innerText),
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth
})`);
check('1440 导出中心加载', deskLoaded && desk.path === '/exports', { path: desk.path });
check('1440 导出中心不显示窄屏提示', !desk.hasSwitch && !desk.hasDesk, { hasSwitch: desk.hasSwitch, hasDesk: desk.hasDesk });
check('1440 导出列表操作人为姓名（非 #ID）', desk.hasName && !desk.hasHashOperator, {
  hasName: desk.hasName,
  hasHashOperator: desk.hasHashOperator,
});
check('1440 无横向溢出', desk.scrollWidth <= desk.innerWidth + 1, { scrollWidth: desk.scrollWidth, innerWidth: desk.innerWidth });
await shot('exports-1440.png', 1440, 900);

// ---------------- 375 / 320 导出中心：不跳转 + 桌面端文案 ----------------
for (const width of [375, 320]) {
  const height = width === 375 ? 812 : 700;
  await goto(`${WEB}/exports`, width, height);
  const loaded = await waitFor(`document.body?.innerText.includes(${JSON.stringify(DESKTOP_NOTICE)})`, 12000);
  await sleep(2600); // 越过原有 1.5s 自动切现场模式的窗口
  const m = await evaluate(`({
    path: location.pathname,
    text: document.body.innerText,
    hasDesk: document.body.innerText.includes(${JSON.stringify(DESKTOP_NOTICE)}),
    hasSwitch: document.body.innerText.includes(${JSON.stringify(SWITCH_NOTICE)}),
    pageHint: document.body.innerText.includes('导出中心需在桌面端使用'),
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  })`);
  check(`${width} 导出中心停留不跳转（2.6s 后仍在 /exports）`, loaded && m.path === '/exports', { path: m.path });
  check(`${width} 顶部提示为桌面端文案`, m.hasDesk && !m.hasSwitch, { hasDesk: m.hasDesk, hasSwitch: m.hasSwitch });
  check(`${width} 页面级桌面端提示存在`, m.pageHint, { pageHint: m.pageHint });
  check(`${width} 导出中心无横向溢出`, m.scrollWidth <= m.innerWidth + 1, { scrollWidth: m.scrollWidth, innerWidth: m.innerWidth });
  await shot(`exports-${width}.png`, width, height);
}

// ---------------- 375 / 320 审计查询：不跳转 + 桌面端文案 ----------------
for (const width of [375, 320]) {
  const height = width === 375 ? 812 : 700;
  await goto(`${WEB}/audit-logs`, width, height);
  const loaded = await waitFor(`document.body?.innerText.includes(${JSON.stringify(DESKTOP_NOTICE)})`, 12000);
  await sleep(2600);
  const m = await evaluate(`({
    path: location.pathname,
    hasDesk: document.body.innerText.includes(${JSON.stringify(DESKTOP_NOTICE)}),
    hasSwitch: document.body.innerText.includes(${JSON.stringify(SWITCH_NOTICE)}),
    pageHint: document.body.innerText.includes('审计查询需在桌面端使用'),
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  })`);
  check(`${width} 审计查询停留不跳转（2.6s 后仍在 /audit-logs）`, loaded && m.path === '/audit-logs', { path: m.path });
  check(`${width} 审计查询顶部提示为桌面端文案`, m.hasDesk && !m.hasSwitch, { hasDesk: m.hasDesk, hasSwitch: m.hasSwitch });
  check(`${width} 审计查询页面级桌面端提示存在`, m.pageHint, { pageHint: m.pageHint });
  check(`${width} 审计查询无横向溢出`, m.scrollWidth <= m.innerWidth + 1, { scrollWidth: m.scrollWidth, innerWidth: m.innerWidth });
  await shot(`audit-${width}.png`, width, height);
}

// ---------------- 回归：普通页面 375 仍提示切换并跳现场模式 ----------------
await goto(`${WEB}/orders`, 375, 812);
const ordersLoaded = await waitFor(`document.body?.innerText.includes('订单')`, 12000);
const hasSwitchNotice = await waitFor(`document.body?.innerText.includes(${JSON.stringify(SWITCH_NOTICE)})`, 3000);
const redirected = await waitFor(`location.pathname === '/field'`, 8000);
await sleep(600);
const after = await evaluate(`({ path: location.pathname, text: document.body.innerText.slice(0, 120) })`);
check('375 普通页面（订单）仍显示「正在为你切换」', ordersLoaded && hasSwitchNotice, { hasSwitchNotice });
check('375 普通页面 1.5s 后仍自动切到 /field（原有行为未被破坏）', redirected && after.path === '/field', { path: after.path });
await shot('orders-375-field.png', 375, 812);

const summary = { api: API, web: WEB, checks: checks.length, failed: checks.filter((c) => !c.ok).length, checksList: checks };
console.log('SUMMARY ' + JSON.stringify(summary));
ws.close();
if (checks.some((c) => !c.ok)) process.exit(1);
