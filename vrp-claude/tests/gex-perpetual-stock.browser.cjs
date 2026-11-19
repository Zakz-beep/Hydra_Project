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

    // Select NVDA via SymbolPicker
    const symbolBtn = page.locator('.cs-symbol-button');
    await symbolBtn.waitFor({ timeout: 5000 });
    await symbolBtn.click();

    const searchInput = page.locator('.cs-search-field input[aria-label="Search instruments"]');
    await searchInput.waitFor({ timeout: 5000 });
    await searchInput.fill('NVDA');
    await page.waitForTimeout(500);

    const nvdaResult = page.locator('.cs-search-results button:has-text("NVDA")').first();
    await nvdaResult.waitFor({ timeout: 5000 });
    await nvdaResult.click();
    console.log('Selected NVDA');
    await page.waitForTimeout(1000);

    // Open Indicators Library
    const indicatorsBtn = page.getByRole('button', { name: /Indicators/i }).first();
    await indicatorsBtn.waitFor({ timeout: 5000 });
    await indicatorsBtn.click();

    const dialog = page.locator('.cs-indicator-library');
    await dialog.getByText('GEX Key Levels (Alpaca Options Gamma Exposure)').waitFor({ timeout: 5000 });
    await dialog.getByText('GEX Key Levels (Alpaca Options Gamma Exposure)').click();
    console.log('Added GEX Key Levels to NVDAUSDT chart');

    // Open Options Map panel to inspect perpetual to equity mapping
    const optionsMapBtn = page.locator('button[title="Toggle Options Map"], button:has-text("Options Map")').first();
    await optionsMapBtn.waitFor({ timeout: 5000 });
    await optionsMapBtn.click();
    console.log('Opened Options Map panel');

    await page.waitForSelector('.om-panel', { timeout: 5000 });
    const panelText = await page.locator('.om-panel').innerText();
    console.log('OM Panel text:', panelText);

    // Verify Expiry dropdown selector exists and has options
    const expirySelect = page.locator('select[aria-label="Options Map expiry"]');
    await expirySelect.waitFor({ timeout: 5000 });
    const expiryOptions = await expirySelect.locator('option').allInnerTexts();
    console.log('Available Expiries in selector:', expiryOptions);
    assert.ok(expiryOptions.some(o => o.includes('All eligible') || o.includes('0dte') || o.includes('0DTE')));

    // Test selecting 0DTE expiry
    await expirySelect.selectOption({ value: '0dte' });
    console.log('Selected 0dte scope');

    // Verify Study Legend shows NVDA GEX levels
    await page.waitForTimeout(1000);
    const legendText = await page.locator('.cs-study-legend').innerText();
    console.log('Study Legend with GEX:', legendText);
    assert.ok(legendText.includes('GEX Key Levels'), 'Legend should include GEX Key Levels');
    assert.ok(legendText.includes('Call Wall') && legendText.includes('Put Wall'), 'Legend should have Call and Put walls');

    // Take screenshots of perpetual stock NVDAUSDT with GEX levels & Options Map
    await page.screenshot({ path: path.join(runtimeDir, 'gex-perpetual-nvda-desktop.png'), fullPage: true });

    // Mobile check
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(500);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'mobile 375px horizontal overflow check'
    );
    await page.screenshot({ path: path.join(runtimeDir, 'gex-perpetual-nvda-mobile.png'), fullPage: true });

    assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('gex-perpetual-stock.browser.cjs OK');
  } finally {
    await browser.close();
  }
})();
