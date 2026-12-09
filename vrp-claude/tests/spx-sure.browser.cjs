const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

const base = process.env.SURE_TEST_URL || 'http://127.0.0.1:3005';
const artifactDir = 'C:\\Users\\Akbar Alviansyah\\.gemini\\antigravity\\brain\\6c3dddb8-838d-457c-9f76-d273039e1a76';

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(`${base}/?view=sure&ticker=SPX`, { waitUntil: 'domcontentloaded', timeout: 30000 });

  // Wait for 3-Module Hero Card and Recent Regime Tape to appear (up to 60s on first run)
  await page.getByText('Module 1 · Causal Regime').waitFor({ timeout: 60000 });
  await page.getByText('Recent 20-Day Regime & Allocation Tape').waitFor({ timeout: 20000 });

  // Small settle delay for Recharts SVG rendering
  await page.waitForTimeout(800);

  // Check zero non-empty alert error banners (excluding Next.js empty route announcer)
  const alertTexts = (await page.locator('[role="alert"]').allInnerTexts()).map((s) => s.trim()).filter(Boolean);
  assert.equal(alertTexts.length, 0, `Expected no alert error banners, got: ${alertTexts.join(' | ')}`);

  // Capture Tab 1: Live Regime & Charts (Desktop)
  await page.screenshot({ path: path.join(artifactDir, 'sure-dashboard-desktop.png'), fullPage: true });

  // Click Tab 2: Walk-Forward Backtest
  await page.getByRole('tab', { name: /Walk-Forward Backtest/i }).click();
  await page.getByText(/Strategy Scorecard/i).waitFor({ timeout: 10000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(artifactDir, 'sure-dashboard-backtest.png'), fullPage: true });

  // Click Tab 3: 12-State Q-Policy
  await page.getByRole('tab', { name: /12-State Q-Policy/i }).click();
  await page.getByText('ACTIVE TODAY', { exact: true }).waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(artifactDir, 'sure-dashboard-policy.png'), fullPage: true });

  // Click Tab 4: Forensics & Guardrails
  await page.getByRole('tab', { name: /Forensics & Guardrails/i }).click();
  await page.getByText(/Execution & Cost Guardrails/i).waitFor({ timeout: 10000 });

  // Return to Live tab and test Mobile viewport (390x844)
  await page.getByRole('tab', { name: /Live Regime & Charts/i }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(artifactDir, 'sure-dashboard-mobile.png'), fullPage: true });

  // Test Terminal Bar command navigation: switch to GEX then back to SPX SURE
  await page.setViewportSize({ width: 1440, height: 900 });
  const cmdInput = page.getByLabel('Terminal command');
  await cmdInput.click();
  await cmdInput.fill('SPY GEX');
  await cmdInput.press('Enter');
  await page.waitForURL(/view=gex/, { timeout: 10000 });

  await cmdInput.click();
  await cmdInput.fill('SPX SURE');
  await cmdInput.press('Enter');
  await page.waitForURL(/view=sure&ticker=SPX/, { timeout: 10000 });
  await page.getByText('Module 1 · Causal Regime').waitFor({ timeout: 30000 });

  assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join(' | ')}`);
  console.log('SPX SURE browser verification PASSED with 0 page errors!');
  await browser.close();
})();
