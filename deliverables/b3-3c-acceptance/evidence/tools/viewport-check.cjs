const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');

const CHROME = '/opt/google/chrome/chrome';
const BASE = 'http://127.0.0.1:4173';
const OUT = '/workspace/b33c-verify/shots';

async function measureUpgrade(browser, width, height) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.goto(`${BASE}/#/pages/upgrade/index?platform=mini&current=1.2.9&min=1.3.0`, {
    waitUntil: 'networkidle2',
    timeout: 30000,
  });
  await page.waitForSelector('.upgrade__btn', { timeout: 15000 });
  await new Promise((r) => setTimeout(r, 600));
  const result = await page.evaluate(() => {
    const de = document.documentElement;
    const body = document.body;
    const buttons = Array.from(document.querySelectorAll('.upgrade__btn')).map((el) => {
      const rect = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        text: (el.textContent || '').trim(),
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
        minHeight: cs.minHeight,
        fontSize: cs.fontSize,
        visible: rect.width > 0 && rect.height > 0,
      };
    });
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: de.scrollWidth,
      bodyScrollWidth: body.scrollWidth,
      horizontalOverflow: de.scrollWidth > window.innerWidth,
      bodyText: (body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      buttons,
      versionItems: Array.from(document.querySelectorAll('.upgrade__version-value')).map((el) =>
        (el.textContent || '').trim(),
      ),
    };
  });
  const file = path.join(OUT, `upgrade-${width}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await page.close();
  return { viewport: `${width}x${height}`, screenshot: file, ...result };
}

async function checkRequestOrder(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 375, height: 812, deviceScaleFactor: 1 });
  const requests = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('/api/')) {
      requests.push({ url, method: req.method() });
    }
  });
  await page.goto(`${BASE}/#/pages/home/index`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await new Promise((r) => setTimeout(r, 3000));
  await page.close();
  return requests.slice(0, 12);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  try {
    const results = [];
    results.push(await measureUpgrade(browser, 320, 760));
    results.push(await measureUpgrade(browser, 375, 812));
    const order = await checkRequestOrder(browser);
    console.log(JSON.stringify({ results, requestOrder: order }, null, 2));
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
