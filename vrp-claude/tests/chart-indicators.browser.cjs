const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const base = process.env.SUPERCHARTS_TEST_URL || 'http://127.0.0.1:3102';
const runtimeDir = path.resolve(__dirname, '../../.ua/runtime');

(async () => {
  fs.mkdirSync(runtimeDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  try {
    await page.goto(`${base}/terminal`, { waitUntil: 'domcontentloaded' });

    // Wait for the chart canvas to load
    await page.waitForSelector('.cs-chart-canvas canvas', { timeout: 30000 });
    console.log('Chart canvas loaded');

    // Verify Python Studio is completely REMOVED from the UI
    const openPythonBtn = await page.$('text="Open Python Studio"');
    assert.equal(openPythonBtn, null, 'Open Python Studio button must NOT exist');

    const pythonCodeBtn = await page.$('.cs-top-bar button:has-text("Python")');
    assert.equal(pythonCodeBtn, null, 'Python button in top bar must NOT exist');

    // Verify compact single top bar exists
    const topBar = page.locator('.cs-top-bar');
    await topBar.waitFor({ timeout: 5000 });
    const topBarBox = await topBar.boundingBox();
    assert.ok(topBarBox && topBarBox.height <= 44, `Top bar height should be compact (<=44px), got ${topBarBox?.height}`);

    // Verify floating HUD exists on chart
    const floatingHud = page.locator('.cs-chart-floating-hud');
    await floatingHud.waitFor({ timeout: 5000 });

    // Click on "Indicators" button on the toolbar
    const indicatorsBtn = page.getByRole('button', { name: /Indicators/i }).first();
    await indicatorsBtn.waitFor({ timeout: 5000 });
    await indicatorsBtn.click();

    // Verify Indicator Library dialog opened
    const dialog = page.locator('.cs-indicator-library');
    await dialog.getByText('Built-In Indicators').waitFor({ timeout: 5000 });

    // Verify presence of indicators inside the dialog
    await dialog.getByText('Keltner Channel (KC)').waitFor({ timeout: 5000 });
    await dialog.getByText('RSI (Relative Strength Index)').waitFor({ timeout: 5000 });
    await dialog.getByText('EMA (Exponential Moving Average)').waitFor({ timeout: 5000 });
    await dialog.getByText('RTH VWAP (Regular Trading Hours US Cash)').waitFor({ timeout: 5000 });
    await dialog.getByText('Global VWAP (24H Continuous Session)').waitFor({ timeout: 5000 });
    await dialog.getByText('RV Z-Score (Realized Volatility Z-Score)').waitFor({ timeout: 5000 });
    await dialog.getByText('GEX Key Levels (Alpaca Options Gamma Exposure)').waitFor({ timeout: 5000 });

    // Click on "RTH VWAP" to add it
    await dialog.getByText('RTH VWAP (Regular Trading Hours US Cash)').click();
    console.log('Added RTH VWAP');

    // Reopen Indicators dialog and add RV Z-Score
    await indicatorsBtn.click();
    await dialog.getByText('RV Z-Score (Realized Volatility Z-Score)').click();
    console.log('Added RV Z-Score');

    // Reopen Indicators dialog and add GEX Key Levels
    await indicatorsBtn.click();
    await dialog.getByText('GEX Key Levels (Alpaca Options Gamma Exposure)').click();
    console.log('Added GEX Key Levels');

    // Verify Study Legend shows the indicators
    await page.waitForTimeout(1000);
    const legendText = await page.locator('.cs-study-legend').innerText();
    console.log('Study Legend:', legendText);
    assert.ok(legendText.includes('RTH VWAP'), 'Legend should include RTH VWAP');
    assert.ok(legendText.includes('RV Z-Score'), 'Legend should include RV Z-Score');
    assert.ok(legendText.includes('GEX Key Levels'), 'Legend should include GEX Key Levels');

    // Verify multiple panes exist (Price pane + RSI oscillator pane)
    const canvases = await page.locator('.cs-chart-canvas canvas').count();
    assert.ok(canvases >= 3, `Expected at least 3 canvases for multi-pane chart, got ${canvases}`);

    // Check desktop overflow & take screenshot
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'desktop 1440px horizontal overflow check'
    );
    await page.screenshot({ path: path.join(runtimeDir, 'tradingview-indicators-desktop.png'), fullPage: true });

    // Check mobile 320px overflow & take screenshot
    await page.setViewportSize({ width: 320, height: 844 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'mobile 320px horizontal overflow check'
    );
    await page.screenshot({ path: path.join(runtimeDir, 'tradingview-indicators-mobile.png'), fullPage: true });

    assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('chart-indicators.browser.cjs OK');
  } finally {
    await browser.close();
  }
})();
