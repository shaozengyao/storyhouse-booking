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
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto('http://127.0.0.1:4174/', { waitUntil: 'networkidle2', timeout: 30000 });
    await new Promise((r) => setTimeout(r, 1200));
    const result = await page.evaluate(() => {
      const de = document.documentElement;
      const body = document.body;
      return {
        innerWidth: window.innerWidth,
        docScrollWidth: de.scrollWidth,
        bodyScrollWidth: body.scrollWidth,
        horizontalOverflow: de.scrollWidth > window.innerWidth,
        bodyText: (body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160),
        title: document.title,
        rootChildren: document.querySelector('#app')?.children.length ?? 0,
      };
    });
    const file = `${OUT}/store-1440.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(JSON.stringify({ viewport: '1440x900', screenshot: file, ...result }, null, 2));
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
