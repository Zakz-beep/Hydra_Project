const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (request.url().includes('/api/insider/')) requests.push(request.url()); });
    const row = { id: '0000007536-26-000137:nd:0', accession: '0000007536-26-000137', form_type: '4',
      ticker: 'AAPL', issuer_cik: '0000320193', issuer_name: 'Apple Inc.', insider_cik: '0000000001', insider_name: 'Example Officer',
      director: 0, officer: 1, ten_pct: 0, filed_at: '2026-09-20', transacted_at: '2026-09-18', code: 'P', direction: 'A',
      ownership: 'direct', derivative: 0, shares: '1000', price: '20', notional: '20000', eligible: true, exclusions: [],
      source_url: 'https://www.sec.gov/Archives/edgar/data/320193/test-index.htm' };
    const freshness = { manifestAt: '2026-09-20T00:00:00Z', lastIngestedAt: '2026-09-20T00:00:00Z', activatedAt: '2026-09-20T00:00:00Z', ingestAgeHours: 144, stale: true };
    await page.route('**/api/insider/**', route => {
      const url = new URL(route.request().url());
      const name = url.pathname.split('/api/insider/')[1];
      const base = { dataRevision: 'rev1', freshness };
      const rows = url.searchParams.get('ticker') === 'MSFT' && url.searchParams.get('scope') !== 'all' ? [] : [row];
      let body;
      if (name === 'status') body = { ...base, rows: 1, quarantined: 0, captures: 1, hasData: true, latestJob: null,
        coverage: { firstFiledAt: '2026-09-20', lastFiledAt: '2026-09-20', firstTransactedAt: '2026-09-18', lastTransactedAt: '2026-09-18', files: ['snapshot.json.gz'], archiveYears: [] } };
      else if (name === 'transactions') body = { ...base, rows, total: rows.length, limit: 50, offset: 0 };
      else if (name.startsWith('transactions/')) body = { ...base, record: row, payload: {}, revisions: [{ row_hash: 'hash', retrieved_at: '2026-09-20' }] };
      else if (name === 'summary') body = { ...base, total: rows.length, purchases: rows.length, sales: 0,
        uniqueBuyers: rows.length, uniqueSellers: 0, purchaseValue: rows.length ? '20000' : null, saleValue: null,
        netValue: rows.length ? '20000' : null, valueCoverage: { valued: rows.length, total: rows.length }, filingLag: { count: rows.length, averageDays: rows.length ? 2 : null },
        timeline: rows.length ? [{ date: '2026-09-20', purchases: 1, sales: 0 }] : [] };
      else if (name === 'issuers') body = { ...base, rankingBasis: 'reported purchase value', issuers: rows.length ? [{ issuerCik: row.issuer_cik, ticker: row.ticker, issuerName: row.issuer_name, purchases: 1, purchaseValue: '20000', uniqueBuyers: 1 }] : [] };
      else return route.fulfill({ status: 404, json: { detail: 'No fixture path' } });
      return route.fulfill({ status: 200, json: body });
    });
    const port = process.env.INSIDER_TEST_PORT || '3002';
    await page.goto(`http://127.0.0.1:${port}/?view=insider&ticker=AAPL`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Insider Activity' }).waitFor();
    await page.getByText('Example Officer').first().waitFor();
    assert.ok(requests.some(url => url.includes('ticker=AAPL')));
    assert.ok(await page.getByText('Source stale / unknown').isVisible());
    const trigger = page.getByRole('button', { name: 'Example Officer' });
    await trigger.click();
    await page.getByRole('dialog', { name: 'Insider filing detail' }).waitFor();
    assert.equal(await page.getByRole('link', { name: /original SEC filing/ }).getAttribute('href'), row.source_url);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await Promise.all([
      page.waitForRequest(request => request.url().includes('/api/insider/transactions?') && request.url().includes('scope=all')),
      page.getByLabel('Scope').selectOption('all'),
    ]);
    const command = page.getByRole('combobox', { name: 'Terminal command' });
    await command.fill('INS MSFT'); await command.press('Enter');
    await page.waitForURL('**view=insider&ticker=MSFT**');
    await page.getByText('No rows in the selected range and local cache.').waitFor();
    assert.ok(requests.some(url => url.includes('ticker=MSFT')));
    await page.goBack();
    await page.waitForURL('**view=insider&ticker=AAPL**');
    await page.getByText('Example Officer').first().waitFor();
    await page.reload();
    await page.getByText('Example Officer').first().waitFor();
    const output = path.resolve(__dirname, '../../.ua/insider-browser');
    fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, null, { timeout: 3000 });
      await page.screenshot({ path: path.join(output, `${width}.png`), fullPage: true });
      const layout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth,
        offenders: [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 2)
          .slice(-12).map(el => ({ tag: el.tagName, className: typeof el.className === 'string' ? el.className.slice(0, 70) : '', right: Math.round(el.getBoundingClientRect().right) })),
        tableAncestors: (() => { let el = document.querySelector('table'); const out = []; while (el && out.length < 8) { const box = el.getBoundingClientRect(); out.push({ tag: el.tagName, cls: typeof el.className === 'string' ? el.className.slice(0, 60) : '', width: Math.round(box.width), scroll: el.scrollWidth, client: el.clientWidth, overflow: getComputedStyle(el).overflowX }); el = el.parentElement; } return out; })() }));
      assert.equal(layout.document <= layout.viewport + 1, true, `overflow at ${width}px: ${JSON.stringify(layout)}`);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: INS ticker commands, filters, stale source, detail, Back/Forward, reload, and mobile widths');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
