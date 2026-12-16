import WebSocket from '/workspace/storyhouse-booking-xpkw4s13/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.argv[2];
const STORE = 'http://127.0.0.1:5173';
const API = 'http://127.0.0.1:3000/api';
const PORT = 9421;
fs.mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(phone) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, code: '123456' }),
  });
  return (await res.json()).data.accessToken;
}

const chrome = spawn('/opt/google/chrome/chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/chrome-shot4', 'about:blank',
], { stdio: 'ignore' });

let wsUrl = '';
for (let i = 0; i < 40; i += 1) {
  try {
    const j = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    wsUrl = j.webSocketDebuggerUrl;
    if (wsUrl) break;
  } catch { /* retry */ }
  await sleep(250);
}
const ws = new WebSocket(wsUrl, { maxPayload: 256 * 1024 * 1024 });
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
let msgId = 0;
const pending = new Map();
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  }
});
const send = (method, params = {}, sessionId) => {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
};
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const S = (m, p) => send(m, p, sessionId);
await S('Page.enable');
await S('Runtime.enable');
// 绕过 ≤767px 自动跳转现场模式（该跳转由 matchMedia('(max-width: 767px)') 触发）
await S('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    const orig = window.matchMedia.bind(window);
    window.matchMedia = (q) => {
      if (typeof q === 'string' && q.includes('max-width: 767px')) {
        return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
      }
      return orig(q);
    };
  })();`,
});
const setViewport = (width, height) => S('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
const goto = async (url, w = 2800) => { await S('Page.navigate', { url }); await sleep(w); };
const evaluate = async (expr) => (await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }))?.result?.value;
const shot = async (name) => {
  const { data } = await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), Buffer.from(data, 'base64'));
  console.log('SHOT', name);
};
const clickByText = (text) => `
(() => {
  const nodes = [...document.querySelectorAll('button, .el-tabs__item')];
  const hit = nodes.find((n) => n.textContent.trim().includes(${JSON.stringify(text)}) && !n.disabled);
  if (!hit) return 'NOT_FOUND';
  hit.click();
  return 'CLICKED:' + hit.textContent.trim().slice(0, 16);
})()`;

const manager = await login('13800000000');
const ops = await login('13800000005');

await setViewport(1280, 900);
await goto(`${STORE}/login`, 1600);
await evaluate(`localStorage.setItem('storyhouse_access_token', ${JSON.stringify(manager)}); localStorage.setItem('storyhouse_active_shop','1'); 'ok';`);

for (const [w, h] of [[375, 812], [320, 700]]) {
  await setViewport(w, h);
  await goto(`${STORE}/settings`, 3000);
  await shot(`settings-themes-${w}`);
  console.log('TABrooms', w, await evaluate(clickByText('场地')));
  await sleep(1200);
  console.log('BTNroom', w, await evaluate(clickByText('新建场地')));
  await sleep(1400);
  await shot(`room-form-${w}`);
  await evaluate(`(() => { document.querySelectorAll('.el-drawer__close-btn').forEach((x) => x.click()); return 1; })()`);
  await sleep(700);
  console.log('TABthemes', w, await evaluate(clickByText('主题')));
  await sleep(1000);
  console.log('BTNtheme', w, await evaluate(clickByText('新建主题')));
  await sleep(1400);
  await shot(`theme-form-${w}`);
  await evaluate(`(() => { document.querySelectorAll('.el-drawer__close-btn').forEach((x) => x.click()); return 1; })()`);
  await sleep(700);
  console.log('PRECHECK', w, await evaluate(clickByText('合规预检')));
  await sleep(1800);
  await shot(`precheck-panel-${w}`);
  const dialogOpen = await evaluate(`document.querySelectorAll('.el-dialog').length`);
  console.log('dialog count', w, dialogOpen);
  await evaluate(`(() => { document.querySelectorAll('.el-dialog__headerbtn').forEach((x) => x.click()); return 1; })()`);
  await sleep(600);
  console.log('SUBMIT', w, await evaluate(clickByText('提交审核')));
  await sleep(1500);
  await shot(`submit-dialog-${w}`);
  await evaluate(`(() => { document.querySelectorAll('.el-dialog__headerbtn').forEach((x) => x.click()); return 1; })()`);
  await sleep(400);
  // 主题行「待复审」标记（编辑已上架主题后）
  const badgeText = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.el-table__row, .theme-row, tr')];
    const hit = rows.find((r) => r.textContent.includes('AC4二次审010655'));
    return hit ? hit.textContent.replace(/\\s+/g, ' ').trim().slice(0, 160) : 'ROW_NOT_FOUND';
  })()`);
  console.log('待复审行文本', w, badgeText);
}

await evaluate(`localStorage.setItem('storyhouse_access_token', ${JSON.stringify(ops)}); 'ok';`);
for (const [w, h] of [[1280, 900], [375, 812], [320, 700]]) {
  await setViewport(w, h);
  await goto(`${STORE}/ops/reviews`, 2800);
  const rowText = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.el-table__row')];
    return rows.length ? rows.map((r) => r.textContent.replace(/\\s+/g,' ').trim().slice(0, 120)) : [document.body.textContent.replace(/\\s+/g,' ').slice(0, 300)];
  })()`);
  console.log('OPS列表文本', w, JSON.stringify(rowText).slice(0, 700));
  await shot(`ops-list-${w}`);
  await goto(`${STORE}/ops/reviews/24`, 2600);
  const diffText = await evaluate(`(() => {
    const t = document.body.textContent.replace(/\\s+/g, ' ');
    return { hasChanged: t.includes('已变更'), hasAI: /AI|风险|命中/.test(t), snippet: t.slice(0, 200) };
  })()`);
  console.log('OPS详情24', w, JSON.stringify(diffText));
  await shot(`ops-detail-diff-${w}`);
}

ws.close();
chrome.kill('SIGKILL');
console.log('DONE');
process.exit(0);
