const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const output = path.resolve(__dirname, '../../.ua/alpaca-chart'); fs.mkdirSync(output, { recursive: true });
(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); const errors = []; const requests = [];
  page.setDefaultTimeout(30000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/chart-studio/bars?*', route => {
    const u = new URL(route.request().url()); requests.push(u);
    const step = ({ '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 })[u.searchParams.get('interval')];
    const end = Math.floor(Date.now() / 1000 / step) * step;
    const bars = Array.from({ length: 100 }, (_, i) => ({ time: end - (99 - i) * step, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1000 + i, vwap: 100.5 + i, trades: 20 }));
    return route.fulfill({ json: { bars, currency: 'USD', timezone: 'America/New_York', asOf: Date.now(), note: `Fixture · ${u.searchParams.get('feed') || u.searchParams.get('provider')}`, stock: { quote: { bid: 199, ask: 200, bidSize: 2, askSize: 3, time: Date.now() / 1000 - 20 }, trade: { price: 199.5, size: 12, time: Date.now() / 1000 - 25 } } } });
  });
  await page.route('**/api/chart-studio/stream?*', route => route.fulfill({ contentType: 'text/event-stream', body: 'data: {"type":"status","status":"Connected"}\n\n' }));
  await page.route('**/api/chart-studio/search?*', route => {
    const u = new URL(route.request().url()); const provider = u.searchParams.get('provider');
    return route.fulfill({ json: [{ provider, symbol: 'NVDA', name: 'NVIDIA Corporation', feed: u.searchParams.get('feed'), venue: 'NASDAQ', overnightTradable: true, overnightHalted: false }] });
  });
  const selectAlpaca = async feed => {
    await page.locator('.cs-symbol-button').click();
    await page.getByRole('button', { name: 'Alpaca · US stocks & ETFs', exact: true }).click();
    await page.getByLabel('Alpaca feed', { exact: true }).selectOption(feed);
    await page.getByRole('textbox', { name: 'Search instruments' }).fill('NVDA');
    await page.locator('.cs-search-results button').filter({ hasText: 'NVDA' }).click();
    console.log('Selected', feed, await page.locator('.cs-chart-header h1').innerText());
    await page.waitForFunction(feed => document.querySelector('.cs-chart-header h1')?.textContent.includes('Alpaca · ' + feed.toUpperCase()), feed);
    await page.waitForFunction(() => !document.querySelector('.cs-chart-empty'));
  };
  try {
    await page.goto('http://127.0.0.1:3000/terminal', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cs-symbol-button', { timeout: 60000 });
    await selectAlpaca('overnight');
    assert.ok(requests.some(u => u.searchParams.get('provider') === 'alpaca' && u.searchParams.get('feed') === 'overnight'));
    await page.getByRole('button', { name: 'Data', exact: true }).click();
    await page.getByText('Quote age', { exact: true }).waitFor();
    assert.match(await page.locator('[aria-label="Alpaca market data"]').innerText(), /Indicative quote/);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('vrp.chart-studio.v1')));
    assert.equal(saved.instrument.feed, 'overnight');
    console.log('Reloading'); await page.reload(); await page.waitForFunction(() => document.querySelector('.cs-chart-header h1')?.textContent.includes('Alpaca · OVERNIGHT'));
    console.log('Toggle replay'); await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await page.getByText('Current quotes and trades are hidden during replay.').waitFor();
    assert.equal(await page.getByText('Quote age', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await selectAlpaca('iex');
    await page.getByRole('button', { name: 'Data', exact: true }).click();
    await page.getByLabel('Compare dataset', { exact: true }).selectOption('alpaca:NVDA:overnight');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.screenshot({ path: path.join(output, 'desktop.png') });
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height: 900 }); await page.locator('.cs-symbol-button').click();
      await page.screenshot({ path: path.join(output, `picker-${width}.png`) });
      const box = await page.locator('.cs-dialog').boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
      await page.getByRole('button', { name: 'Close symbol search' }).click();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('http://127.0.0.1:3000/?view=gp&ticker=SPY');
    await page.waitForSelector('.cs-symbol-button', { timeout: 60000 });
    await selectAlpaca('overnight');
    await page.waitForTimeout(1500);
    assert.match(await page.locator('.cs-chart-header h1').innerText(), /NVDA.*Alpaca · OVERNIGHT/s);
    await page.reload(); await page.waitForFunction(() => document.querySelector('.cs-chart-header h1')?.textContent.includes('Alpaca · OVERNIGHT'));
    assert.deepEqual(errors, []);
    console.log('PASS Alpaca feed selection, quote provenance, persistence, replay redaction, compare identity, mobile picker and GP navigation');
  } catch(e) { console.log((await page.locator('body').innerText()).slice(0,5000)); await page.screenshot({path:path.join(output,'failure.png')}); throw e; } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
