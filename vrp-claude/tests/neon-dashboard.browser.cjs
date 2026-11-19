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
    await page.goto(`${base}/?view=gex`, { waitUntil: 'domcontentloaded' });

    // Click on "Neon DB History" tab
    const neonTab = page.getByRole('tab', { name: /Neon DB History/i });
    await neonTab.waitFor({ timeout: 10000 });
    await neonTab.click();

    // Verify main header
    await page.getByText('Options Historical Analytics').waitFor({ timeout: 10000 });
    await page.getByText(/Neon PostgreSQL Realtime Engine/i).waitFor({ timeout: 5000 });
    await page.getByText('Pilih Rentang Tanggal:').waitFor({ timeout: 5000 });

    // Verify Date Picker controls
    await page.getByRole('button', { name: 'Hari Ini' }).click();
    await page.getByRole('button', { name: '7 Hari' }).click();
    await page.getByRole('button', { name: 'All Time' }).click();

    // Verify Sub-Tabs
    await page.getByRole('tab', { name: /1\. Tembok GEX/i }).waitFor({ timeout: 5000 });
    await page.getByRole('tab', { name: /2\. 3D Term Structure/i }).waitFor({ timeout: 5000 });
    await page.getByRole('tab', { name: /3\. Options Inventory/i }).waitFor({ timeout: 5000 });
    await page.getByRole('tab', { name: /4\. Strike Chain/i }).waitFor({ timeout: 5000 });
    await page.getByRole('tab', { name: /5\. GEX Evolution/i }).waitFor({ timeout: 5000 });
    await page.getByRole('tab', { name: /6\. Compare/i }).waitFor({ timeout: 5000 });

    // Verify Tab 1: Tembok GEX
    await page.getByRole('tab', { name: /1\. Tembok GEX/i }).click();
    await page.getByText('Tembok Put (Put Wall)', { exact: true }).waitFor({ timeout: 5000 });
    await page.getByText('Tembok Call (Call Wall)', { exact: true }).waitFor({ timeout: 5000 });
    await page.getByText('Batas Gamma Flip', { exact: true }).waitFor({ timeout: 5000 });

    // Verify Tab 2: 3D Term Structure
    await page.getByRole('tab', { name: /2\. 3D Term Structure/i }).click();
    await page.getByText(/3D Options Term Structure & Volatility/i).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: /Net GEX Surface/i }).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: /IV Smile Surface/i }).waitFor({ timeout: 5000 });

    // Switch to Strike Chain Sub-tab
    await page.getByRole('tab', { name: /4\. Strike Chain/i }).click();
    await page.getByPlaceholder('Cari Strike (e.g. 595)…').waitFor({ timeout: 5000 });

    // Switch to GEX Time Evolution
    await page.getByRole('tab', { name: /5\. GEX Evolution/i }).click();

    // Switch back to Tembok GEX for screenshot
    await page.getByRole('tab', { name: /1\. Tembok GEX/i }).click();

    // Check desktop overflow & take screenshot
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'desktop 1440px horizontal overflow check',
    );
    await page.screenshot({ path: path.join(runtimeDir, 'neon-gexwall-desktop.png'), fullPage: true });

    // Switch to 3D Term Structure tab and screenshot
    await page.getByRole('tab', { name: /2\. 3D Term Structure/i }).click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(runtimeDir, 'neon-surface3d-desktop.png'), fullPage: true });

    // Check mobile 320px overflow & take screenshot
    await page.setViewportSize({ width: 320, height: 844 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'mobile 320px horizontal overflow check',
    );
    await page.screenshot({ path: path.join(runtimeDir, 'neon-gexwall-mobile.png'), fullPage: true });

    assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('neon-dashboard.browser.cjs OK');
  } finally {
    await browser.close();
  }
})();
