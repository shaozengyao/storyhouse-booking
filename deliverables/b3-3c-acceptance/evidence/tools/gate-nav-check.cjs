const puppeteer = require('puppeteer-core');
const fs = require('node:fs');

const CHROME = '/opt/google/chrome/chrome';
const OUT = '/workspace/b33c-verify/shots';

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 375, height: 812, deviceScaleFactor: 1 });
    const requests = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/')) requests.push(`${req.method()} ${req.url().replace('http://127.0.0.1:4175', '')}`);
    });
    await page.goto('http://127.0.0.1:4175/#/pages/home/index', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForFunction(
      () => location.hash.includes('/pages/upgrade/index'),
      { timeout: 15000 },
    );
    await new Promise((r) => setTimeout(r, 800));
    const result = await page.evaluate(() => ({
      hash: location.hash,
      bodyText: (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 220),
      versionItems: Array.from(document.querySelectorAll('.upgrade__version-value')).map((el) =>
        (el.textContent || '').trim(),
      ),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    const file = `${OUT}/gate-nav-375.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(JSON.stringify({ requests, screenshot: file, ...result }, null, 2));
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
