const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const base = process.env.SUPERCHARTS_TEST_URL || 'http://127.0.0.1:3000';
const runtimeDir = path.resolve(__dirname, '../../.ua/runtime');

function parseIntervalMs(interval) {
  if (interval === '1h') return 60 * 60_000;
  if (interval === '4h') return 4 * 60 * 60_000;
  if (interval === '1d') return 24 * 60 * 60_000;
  return 15 * 60_000;
}

function makeCandles(basePrice, trendSlope, count = 160, interval = '15m', oscAmp = 0) {
  const intervalMs = parseIntervalMs(interval);
  const now = Math.floor(Date.now() / intervalMs) * intervalMs;
  const start = now - count * intervalMs;
  return Array.from({ length: count }, (_, i) => {
    const osc = oscAmp > 0 ? Math.sin(i * 1.1) * oscAmp : 0;
    const close = Number(Math.max(1, basePrice + i * trendSlope + osc).toFixed(4));
    return {
      t: start + i * intervalMs,
      T: start + (i + 1) * intervalMs - 1,
      s: 'MOCK',
      i: interval,
      o: String(Number((close - trendSlope * 0.4).toFixed(4))),
      h: String(Number((close + Math.abs(trendSlope) * 0.8 + oscAmp + 0.2).toFixed(4))),
      l: String(Number((close - Math.abs(trendSlope) * 0.8 - oscAmp - 0.2).toFixed(4))),
      c: String(close),
      v: String(125000 + i * 1000),
      n: 420 + i,
    };
  });
}

(async () => {
  fs.mkdirSync(runtimeDir, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  const initialXyzCtxs = [
    { markPx: '142.50', midPx: '142.48', oraclePx: '142.45', prevDayPx: '138.00', dayNtlVlm: '95000000', openInterest: '320000', funding: '0.000125' },
    { markPx: '258.00', midPx: '258.05', oraclePx: '258.10', prevDayPx: '266.00', dayNtlVlm: '62000000', openInterest: '140000', funding: '-0.000040' },
    { markPx: '3120.00', midPx: '3119.50', oraclePx: '3119.00', prevDayPx: '3100.00', dayNtlVlm: '48000000', openInterest: '12000', funding: '0.000010' },
    { markPx: '1.00', midPx: '1.00', oraclePx: '1.00', prevDayPx: '1.00', dayNtlVlm: '0', openInterest: '0', funding: '0' },
    { markPx: '21400.00', midPx: '21398.00', oraclePx: '21401.00', prevDayPx: '21150.00', dayNtlVlm: '180000000', openInterest: '45000', funding: '0.000050' },
    { markPx: '6040.00', midPx: '6039.50', oraclePx: '6040.20', prevDayPx: '6000.00', dayNtlVlm: '150000000', openInterest: '38000', funding: '0.000040' },
  ];
  const initialParaCtxs = [
    { markPx: '142.40', midPx: '142.40', oraclePx: '142.40', prevDayPx: '138.00', dayNtlVlm: '1200000', openInterest: '1000', funding: '0.000080' },
  ];
  const initialIoCtxs = [
    { markPx: '410.00', midPx: '410.20', oraclePx: '410.10', prevDayPx: '392.00', dayNtlVlm: '14000000', openInterest: '28000', funding: '0.000150' },
  ];

  await page.route('https://api.hyperliquid.xyz/info', async (route) => {
    const body = route.request().postDataJSON();
    if (body?.type === 'allPerpMetas') {
      return route.fulfill({
        json: [
          { collateralToken: 0, universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] },
          {
            collateralToken: 0,
            universe: [
              { name: 'xyz:NVDA', szDecimals: 3, maxLeverage: 20 },
              { name: 'xyz:TSLA', szDecimals: 3, maxLeverage: 20 },
              { name: 'xyz:GOLD', szDecimals: 3, maxLeverage: 20 },
              { name: 'xyz:DEAD', szDecimals: 2, maxLeverage: 5, isDelisted: true },
              { name: 'xyz:XYZ100', szDecimals: 2, maxLeverage: 20 },
              { name: 'xyz:SP500', szDecimals: 2, maxLeverage: 20 },
            ],
          },
          {
            collateralToken: 0,
            universe: [{ name: 'para:NVDA', szDecimals: 3, maxLeverage: 20 }],
          },
          {
            collateralToken: 0,
            universe: [{ name: 'io:OAI', szDecimals: 2, maxLeverage: 10 }],
          },
        ],
      });
    }
    if (body?.type === 'perpDexs') {
      return route.fulfill({ json: [null, { name: 'xyz' }, { name: 'para' }, { name: 'io' }] });
    }
    if (body?.type === 'spotMeta') {
      return route.fulfill({ json: { tokens: [{ index: 0, name: 'USDC' }] } });
    }
    if (body?.type === 'metaAndAssetCtxs') {
      if (body.dex === 'xyz') {
        return route.fulfill({ json: [{ universe: [{ name: 'xyz:NVDA' }, { name: 'xyz:TSLA' }, { name: 'xyz:GOLD' }, { name: 'xyz:DEAD' }, { name: 'xyz:XYZ100' }, { name: 'xyz:SP500' }] }, initialXyzCtxs] });
      }
      if (body.dex === 'para') {
        return route.fulfill({ json: [{ universe: [{ name: 'para:NVDA' }] }, initialParaCtxs] });
      }
      if (body.dex === 'io') {
        return route.fulfill({ json: [{ universe: [{ name: 'io:OAI' }] }, initialIoCtxs] });
      }
    }
    if (body?.type === 'candleSnapshot') {
      const coin = body?.req?.coin;
      const interval = body?.req?.interval || '15m';
      if (coin === 'xyz:NVDA') return route.fulfill({ json: makeCandles(118, 0.15, 160, interval, 0.25) });
      if (coin === 'xyz:TSLA') return route.fulfill({ json: makeCandles(282, -0.15, 160, interval, 0.2) });
      if (coin === 'io:OAI') return route.fulfill({ json: makeCandles(385, 0.15, 160, interval, 0.35) });
      if (coin === 'xyz:XYZ100') return route.fulfill({ json: makeCandles(21000, 2.5, 160, interval, 45) });
      if (coin === 'xyz:SP500') return route.fulfill({ json: makeCandles(5950, 0.55, 160, interval, 10) });
      return route.fulfill({ json: makeCandles(100, 0.1, 160, interval, 0.2) });
    }
    return route.fulfill({ status: 400, json: { error: 'unhandled mock info request' } });
  });

  let wsSocket = null;
  let subscribedAllDexs = false;
  await page.routeWebSocket('wss://api.hyperliquid.xyz/ws', (ws) => {
    wsSocket = ws;
    ws.onMessage((msg) => {
      try {
        const parsed = JSON.parse(String(msg));
        if (parsed?.method === 'subscribe' && parsed?.subscription?.type === 'allDexsAssetCtxs') {
          subscribedAllDexs = true;
          ws.send(JSON.stringify({ channel: 'subscriptionResponse', data: parsed }));
          ws.send(
            JSON.stringify({
              channel: 'allDexsAssetCtxs',
              data: {
                ctxs: [
                  ['', [{ markPx: '100000' }]],
                  [
                    'xyz',
                    [
                      { ...initialXyzCtxs[0], markPx: '145.20', midPx: '145.18' },
                      initialXyzCtxs[1],
                      initialXyzCtxs[2],
                      initialXyzCtxs[3],
                      initialXyzCtxs[4],
                      initialXyzCtxs[5],
                    ],
                  ],
                  ['para', initialParaCtxs],
                  ['io', initialIoCtxs],
                ],
              },
            }),
          );
        }
        if (parsed?.method === 'ping') {
          ws.send(JSON.stringify({ channel: 'pong' }));
        }
      } catch {
        // ignore malformed frames in test mock
      }
    });
  });

  try {
    await page.goto(`${base}/?view=gp`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /HIP-3 Stock Scanner/i }).click();

    await page.getByRole('status').filter({ hasText: 'WS: Live' }).waitFor({ timeout: 10000 });
    assert.equal(subscribedAllDexs, true, 'must subscribe to allDexsAssetCtxs');
    assert.ok(wsSocket, 'WS connection should be active');

    // Wait for EMA warmup across the 5 deduped non-macro contracts (NVDA, TSLA, XYZ100, SP500, io:OAI)
    await page.getByText('EMA Ready: 5 / 5').waitFor({ timeout: 10000 });

    // Confirm live WS price update for xyz:NVDA ($145.20) is displayed along with EMA & VWAP signals
    const nvdaRow = page.locator('tbody tr', { hasText: 'NVDA' }).first();
    await nvdaRow.getByText('$145.20').waitFor({ timeout: 5000 });
    await nvdaRow.getByText('BULL STACK').waitFor({ timeout: 5000 });
    await nvdaRow.getByText('> BOTH VWAP').waitFor({ timeout: 5000 });
    await nvdaRow.getByText('ORB > HIGH').waitFor({ timeout: 5000 });
    await page.getByText('Global & RTH VWAP', { exact: true }).first().waitFor({ timeout: 5000 });
    await page.getByText('ORB 30m Open', { exact: true }).waitFor({ timeout: 5000 });
    const moversPanel = page.getByLabel('Top Gainers and Top Losers');
    await moversPanel.getByText('4 Up').waitFor({ timeout: 5000 });
    await moversPanel.getByText('1 Down').waitFor({ timeout: 5000 });

    // Confirm macro GOLD is excluded until +FX/Cmdty is toggled on
    assert.equal(await page.locator('tbody tr', { hasText: 'GOLD' }).count(), 0);
    // Confirm cross-DEX duplicate para:NVDA is deduped by Best venue toggle
    assert.equal(await page.locator('tbody tr', { hasText: 'NVDA' }).count(), 1);

    // Push another live WS tick for NVDA -> $147.80 and verify DOM updates cleanly
    wsSocket.send(
      JSON.stringify({
        channel: 'allDexsAssetCtxs',
        data: {
          ctxs: [
            ['xyz', [{ ...initialXyzCtxs[0], markPx: '147.80', midPx: '147.78' }, initialXyzCtxs[1], initialXyzCtxs[2], initialXyzCtxs[3], initialXyzCtxs[4], initialXyzCtxs[5]]],
            ['para', initialParaCtxs],
            ['io', initialIoCtxs],
          ],
        },
      }),
    );
    await nvdaRow.getByText('$147.80').waitFor({ timeout: 5000 });

    // Change Fast EMA length and verify heading/text updates
    await page.getByLabel('Fast EMA period').fill('12');
    await page.getByText('EMA (12 / 21 / 50)').waitFor({ timeout: 5000 });

    // Capture full desktop screenshot before filtering
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'desktop 1440px horizontal overflow check',
    );
    await page.screenshot({ path: path.join(runtimeDir, 'hl-scanner-desktop.png'), fullPage: true });

    // Top Gainers & Top Losers quick filters
    await page.getByRole('button', { name: 'Filter Gainers' }).click();
    assert.equal(await page.locator('tbody tr', { hasText: 'NVDA' }).count(), 1);
    assert.equal(await page.locator('tbody tr', { hasText: 'TSLA' }).count(), 0);

    await page.getByRole('button', { name: 'Filter Losers' }).click();
    assert.equal(await page.locator('tbody tr', { hasText: 'TSLA' }).count(), 1);
    assert.equal(await page.locator('tbody tr', { hasText: 'NVDA' }).count(), 0);

    // Preset filter: Bull Stack should keep NVDA + OAI (exclude bearish TSLA)
    await page.getByRole('button', { name: 'Bull Stack (Px > Fast > Slow)' }).click();
    assert.equal(await page.locator('tbody tr', { hasText: 'TSLA' }).count(), 0);
    assert.equal(await page.locator('tbody tr', { hasText: 'NVDA' }).count(), 1);

    // Preset filter: Above Global & RTH VWAP keeps bullish NVDA + OAI and excludes TSLA (< BOTH VWAP)
    await page.getByRole('button', { name: 'Above Global & RTH VWAP' }).click();
    assert.equal(await page.locator('tbody tr', { hasText: 'TSLA' }).count(), 0);
    assert.equal(await page.locator('tbody tr', { hasText: 'NVDA' }).count(), 1);

    // ORB window switch (30m -> 15m) & ORB Breakout (> High) preset
    await page.getByLabel('ORB opening range window').selectOption('15');
    await page.getByText('ORB 15m Open', { exact: true }).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: 'ORB Breakout (> High)' }).click();
    assert.equal(await page.locator('tbody tr', { hasText: 'TSLA' }).count(), 0);
    assert.equal(await page.locator('tbody tr', { hasText: 'NVDA' }).count(), 1);

    // Mobile 320px zero-overflow check + screenshot
    await page.setViewportSize({ width: 320, height: 844 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'mobile 320px horizontal overflow check',
    );
    await page.screenshot({ path: path.join(runtimeDir, 'hl-scanner-mobile.png'), fullPage: true });

    // Switch back to Desktop 1440px and verify Tab 3: RS & Beta Benchmark vs xyz:XYZ100 & xyz:SP500
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('tab', { name: /RS & Beta Benchmark/i }).click();
    await page.getByRole('status').filter({ hasText: 'WS: Live' }).waitFor({ timeout: 10000 });
    await page.getByText('Aligned: 3 / 3').waitFor({ timeout: 10000 });
    await page.getByText('xyz:XYZ100 · Nasdaq-100').waitFor({ timeout: 5000 });
    await page.getByText('xyz:SP500 · S&P 500').waitFor({ timeout: 5000 });
    await page.getByText(/\$21[.,]400/).waitFor({ timeout: 5000 });
    await page.getByText(/\$6[.,]040/).waitFor({ timeout: 5000 });
    await page.getByRole('columnheader', { name: /β vs NDX/i }).waitFor({ timeout: 5000 });
    await page.getByRole('columnheader', { name: /β vs SPX/i }).waitFor({ timeout: 5000 });
    await page.getByText('RS LEADER').first().waitFor({ timeout: 5000 });

    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'benchmark desktop 1440px horizontal overflow check',
    );
    await page.screenshot({ path: path.join(runtimeDir, 'hl-benchmark-desktop.png'), fullPage: true });

    // Switch benchmark focus to SP500 and apply RS Leaders preset
    await page.getByRole('button', { name: 'SP500 (S&P 500)' }).click();
    await page.getByText('RS Rank (SP500)').waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: 'RS Leaders' }).click();
    assert.equal(await page.locator('tbody tr', { hasText: 'NVDA' }).count(), 1);
    assert.equal(await page.locator('tbody tr', { hasText: 'TSLA' }).count(), 0);
    await page.getByRole('button', { name: 'All Stocks' }).click();

    // Benchmark mobile 320px zero-overflow check + screenshot
    await page.setViewportSize({ width: 320, height: 844 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      true,
      'benchmark mobile 320px horizontal overflow check',
    );
    await page.screenshot({ path: path.join(runtimeDir, 'hl-benchmark-mobile.png'), fullPage: true });

    assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('hl-scanner.browser.cjs OK');
  } finally {
    await browser.close();
  }
})();

