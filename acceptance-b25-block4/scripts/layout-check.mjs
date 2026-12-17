import WebSocket from '/workspace/storyhouse-booking-xpkw4s13/node_modules/ws/index.js';
import { spawn } from 'node:child_process';
const PORT = 9431;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const API = 'http://127.0.0.1:3000/api';
const STORE = 'http://127.0.0.1:5173';
async function login(phone) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, code: '123456' }) });
  return (await r.json()).data.accessToken;
}
const chrome = spawn('/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/chrome-shot5', 'about:blank'], { stdio: 'ignore' });
let wsUrl = '';
for (let i = 0; i < 40; i += 1) { try { const j = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); wsUrl = j.webSocketDebuggerUrl; if (wsUrl) break; } catch {} await sleep(250); }
const ws = new WebSocket(wsUrl, { maxPayload: 64 * 1024 * 1024 });
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
let id = 0; const pending = new Map();
ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); });
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const S = (m, p) => send(m, p, sessionId);
await S('Page.enable'); await S('Runtime.enable');
await S('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const o = window.matchMedia.bind(window); window.matchMedia = (q) => (typeof q === 'string' && q.includes('max-width: 767px')) ? { matches: false, media: q, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} } : o(q); })();` });
const ev = async (e) => (await S('Runtime.evaluate', { expression: e, returnByValue: true }))?.result?.value;
const goto = async (u) => { await S('Page.navigate', { url: u }); await sleep(2800); };
const manager = await login('13800000000');
const ops = await login('13800000005');
for (const [w, h] of [[320, 700], [375, 812], [1280, 900]]) {
  await S('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  await S('Page.navigate', { url: `${STORE}/login` }); await sleep(1500);
  await ev(`localStorage.setItem('storyhouse_access_token', ${JSON.stringify(manager)}); localStorage.setItem('storyhouse_active_shop','1'); 1;`);
  for (const [name, url, token] of [
    ['settings', `${STORE}/settings`, manager],
    ['ops-reviews', `${STORE}/ops/reviews`, ops],
    ['ops-detail', `${STORE}/ops/reviews/24`, ops],
  ]) {
    await ev(`localStorage.setItem('storyhouse_access_token', ${JSON.stringify(token)}); 1;`);
    await goto(url);
    const r = await ev(`(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, iw: window.innerWidth, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 }))()`);
    console.log('LAYOUT', w, name, JSON.stringify(r));
  }
}
ws.close(); chrome.kill('SIGKILL'); process.exit(0);
