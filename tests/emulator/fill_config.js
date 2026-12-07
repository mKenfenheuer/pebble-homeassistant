// Fills the watchapp settings page that pebble emu-app-config opens.
const { chromium } = require('playwright');
(async () => {
  const url = process.argv[2];
  const shot = process.env.CONFIG_SHOT;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 700 }, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.waitForSelector('#url');
  await page.fill('#url', process.env.HA_URL || 'http://127.0.0.1:8123');
  await page.fill('#token', process.env.HA_TOKEN || 'test-token');
  // START_LABEL picks the "Beim Start öffnen" entry by its visible text ("" = default list).
  if (process.env.START_LABEL !== undefined) {
    const value = await page.$eval('#start', (el, label) => {
      const o = [...el.options].find((x) => x.textContent === label);
      return o ? o.value : '';
    }, process.env.START_LABEL);
    await page.selectOption('#start', value);
  }
  if (shot) await page.screenshot({ path: shot, fullPage: true });
  await Promise.all([page.waitForURL(/close|return|\?config/, { timeout: 10000 }).catch(() => {}), page.click('#save')]);
  await page.waitForTimeout(1500);
  console.log('final url', page.url());
  await browser.close();
})();
