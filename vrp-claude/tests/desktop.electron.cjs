const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { _electron: electron } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '../..');
  const output = path.join(root, '.ua', 'desktop');
  fs.mkdirSync(output, { recursive: true });
  const app = await electron.launch({
    executablePath: path.join(root, 'desktop/node_modules/electron/dist/electron.exe'),
    args: [path.join(root, 'desktop'), '--test-profile'], timeout: 120000,
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
    await app.evaluate(({ BrowserWindow }, output) => {
      globalThis.vrpTestDownloads = [];
      BrowserWindow.getAllWindows()[0].webContents.session.on('will-download', (event, item) => {
        const filename = item.getFilename();
        if (!['SPY-chart.png', 'chart-workspace.json'].includes(filename)) { event.preventDefault(); return; }
        item.setSavePath(`${output}\\${filename}`);
        item.once('done', (_event, state) => globalThis.vrpTestDownloads.push({ filename, state }));
      });
    }, output);
    const screenshot = async name => {
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
      fs.writeFileSync(path.join(output, name), Buffer.from(png, 'base64'));
    };
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.getByRole('heading', { name: 'Supercharts', exact: true }).waitFor();
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.getByRole('button', { name: 'Minimize window' }).waitFor();
    assert.deepEqual(await page.evaluate(() => ({
      header: getComputedStyle(document.querySelector('header')).position,
      main: getComputedStyle(document.querySelector('main')).overflow,
      tabs: getComputedStyle(document.querySelector('nav')).scrollbarWidth,
      shell: getComputedStyle(document.querySelector('header').parentElement).display,
    })), { header: 'relative', main: 'auto', tabs: 'none', shell: 'flex' }, 'Final desktop renderer styles');
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    assert.equal(await page.evaluate(() => typeof window.process), 'undefined');
    assert.deepEqual(await page.evaluate(() => Object.keys(window.vrpDesktop).sort()), ['close', 'minimize', 'platform', 'toggleMaximize']);
    const preferences = await app.evaluate(({ BrowserWindow }) => {
      const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
      return [prefs.contextIsolation, prefs.nodeIntegration, prefs.sandbox];
    });
    assert.deepEqual(preferences, [true, false, true]);
    assert.equal(await page.getByRole('navigation', { name: 'Research tools' }).getByRole('button').count(), 5);
    await screenshot('opening.png');

    await page.getByRole('button', { name: 'Maximize or restore window' }).click();
    await page.waitForTimeout(300);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()), true);
    await page.getByRole('button', { name: 'Maximize or restore window' }).click();
    await page.waitForTimeout(300);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()), false);
    await page.getByRole('button', { name: 'Minimize window' }).click();
    await page.waitForTimeout(300);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()), true);
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].restore(); });

    await page.route('**/api/**', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Backend unavailable during UI verification', detail: 'Backend unavailable during UI verification' }) }));
    for (const name of ['Chart', 'The Greeks', 'Correlations', 'Beta', 'Dispersion']) {
      await page.getByRole('button', { name: new RegExp(`^${name} `) }).click();
      if (name === 'Chart') await page.locator('.cs-desktop').waitFor();
      else await page.locator('main h1').filter({ hasText: new RegExp(`^${name}$`) }).waitFor();
      await page.waitForTimeout(1200);
      assert.equal(page.url(), 'http://127.0.0.1:3000/desktop');
      await page.getByRole('button', { name: 'Open new workspace', exact: true }).click();
    }
    assert.equal(await page.getByRole('navigation', { name: 'Desktop workspaces' }).getByRole('button').count(), 11);
    await page.getByRole('navigation', { name: 'Desktop workspaces' }).getByRole('button', { name: 'The Greeks', exact: true }).click();
    await page.locator('main h1').filter({ hasText: /^The Greeks$/ }).waitFor();
    await page.getByRole('button', { name: 'Open new workspace' }).click();
    await page.getByRole('heading', { name: 'Supercharts', exact: true }).waitFor();
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.querySelector('main h1').getBoundingClientRect().top >= document.querySelector('header').getBoundingClientRect().bottom), true, 'Home title must not hide under the tab bar');
    await page.getByRole('navigation', { name: 'Desktop workspaces' }).getByRole('button', { name: 'Beta', exact: true }).click();
    await page.getByRole('button', { name: 'Close Beta', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Close Beta', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Open new workspace' }).click();

    const bars = Array.from({ length: 600 }, (_, i) => {
      const open = 333 + Math.sin(i / 13) * 2 + Math.sin(i / 3) * .3;
      const close = open + Math.sin(i * 2) * .35;
      return { time: 1700000000 + i * 900, open, high: Math.max(open, close) + .2, low: Math.min(open, close) - .2, close, volume: 1000 + i % 100 * 15 };
    });
    await page.route('**/api/chart-studio/bars?**', route => {
      const url = new URL(route.request().url());
      return route.fulfill({ json: { instrument: { provider: url.searchParams.get('provider'), symbol: url.searchParams.get('symbol'), name: url.searchParams.get('symbol') }, interval: url.searchParams.get('interval'), bars, currency: 'USD', timezone: 'UTC', note: 'Deterministic Electron UI test fixture', asOf: Date.now() } });
    });
    await page.route('**/api/chart-studio/search?**', route => { const url = new URL(route.request().url()); return route.fulfill({ json: [{ provider: 'yahoo', symbol: url.searchParams.get('q') || 'SPY', name: url.searchParams.get('q') || 'SPY' }] }); });
    await page.getByRole('button', { name: 'Create new layout', exact: true }).click();
    await page.getByRole('textbox', { name: 'Layout name' }).fill('  ');
    await page.getByRole('button', { name: 'Create layout', exact: true }).click();
    await page.getByText('Enter a layout name.').waitFor();
    await page.getByRole('textbox', { name: 'Layout name' }).fill('Desktop chart');
    await page.getByRole('button', { name: 'Create layout', exact: true }).click();
    await page.getByRole('textbox', { name: 'Workspace name' }).waitFor();
    await page.getByText('600 bars', { exact: true }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Workspace name' }).inputValue(), 'Desktop chart');
    const saved = async () => page.evaluate(() => {
      const key = Object.keys(localStorage).find(key => key.startsWith('vrp.supercharts.workspace.') && JSON.parse(localStorage.getItem(key)).name === 'Desktop chart');
      return key ? JSON.parse(localStorage.getItem(key)) : null;
    });
    await page.getByRole('button', { name: 'Save layout', exact: true }).click();
    assert.equal((await saved()).appearance.background, '#f2f3f5');
    assert.equal(await page.locator('.cs-desktop-toolbar').count(), 1);
    assert.equal(await page.locator('.cs-desktop-toolbar').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(19, 23, 34)', 'Native toolbar stays dark with a light canvas');
    assert.equal(await page.locator('.cs-inspector').count(), 0);
    assert.equal(await page.locator('.cs-chart-stage').evaluate(e => e.getBoundingClientRect().height > innerHeight * .65), true, 'Chart fills the workspace');
    await page.getByRole('button', { name: 'Line tools', exact: true }).click();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.cs-tool-menu').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Line tools', exact: true }).evaluate(e => e === document.activeElement), true);
    for (const [menu, name] of [['Line tools', 'Trendline'], ['Line tools', 'Ray'], ['Line tools', 'Horizontal line'], ['Line tools', 'Vertical line'], ['Shapes and Fibonacci', 'Rectangle / zone'], ['Shapes and Fibonacci', 'Fibonacci retracement'], ['Shapes and Fibonacci', 'Freehand brush'], ['Annotations and positions', 'Text note'], ['Annotations and positions', 'Measure'], ['Annotations and positions', 'Long position'], ['Annotations and positions', 'Short position']]) {
      await page.getByRole('button', { name: menu, exact: true }).click();
      await page.locator('.cs-tool-menu').getByRole('button', { name, exact: true }).click();
      await page.getByRole('button', { name: 'Select / move', exact: true }).click();
    }
    const draw = async (name, a, b) => {
      await page.getByRole('toolbar', { name: 'Quick drawing tools' }).getByRole('button', { name, exact: true }).click();
      const box = await page.locator('.cs-chart-stage').boundingBox();
      await page.mouse.move(box.x + box.width * a[0], box.y + box.height * a[1]);
      await page.mouse.down();
      for (let step = 1; step <= 10; step++) {
        await page.mouse.move(box.x + box.width * (a[0] + (b[0] - a[0]) * step / 10), box.y + box.height * (a[1] + (b[1] - a[1]) * step / 10));
        await page.waitForTimeout(20);
      }
      await page.mouse.up();
    };
    await draw('Rectangle / zone', [.2, .35], [.7, .40]);
    await draw('Long position', [.38, .62], [.76, .3]);
    await page.getByRole('button', { name: 'Save layout', exact: true }).click();
    assert.deepEqual((await saved()).drawings['yahoo:SPY'].map(d => d.type), ['rectangle', 'long']);
    fs.writeFileSync(path.join(output, 'drawings.json'), JSON.stringify((await saved()).drawings, null, 2));
    const long = (await saved()).drawings['yahoo:SPY'][1];
    assert.ok(long.points[1].time - long.points[0].time > 30000, 'Long position retains the dragged horizontal extent');
    await page.getByRole('button', { name: 'Eraser', exact: true }).click();
    await page.getByRole('button', { name: 'Select / move', exact: true }).click();
    await page.getByRole('button', { name: 'Hide all drawings', exact: true }).click();
    await page.getByRole('button', { name: 'Save layout', exact: true }).click();
    assert.ok((await saved()).drawings['yahoo:SPY'].every(d => d.hidden));
    await page.getByRole('button', { name: 'Hide all drawings', exact: true }).click();
    await page.getByRole('button', { name: 'Lock all drawings', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Remove unlocked drawings', exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: 'Lock all drawings', exact: true }).click();
    await page.getByRole('button', { name: 'Remove unlocked drawings', exact: true }).click();
    await page.getByRole('button', { name: 'Undo drawing', exact: true }).click();
    await page.getByRole('button', { name: 'Redo drawing', exact: true }).click();
    await page.getByRole('button', { name: 'Undo drawing', exact: true }).click();
    await page.getByRole('button', { name: 'Save layout', exact: true }).click();
    assert.equal((await saved()).drawings['yahoo:SPY'].length, 2);
    await page.getByRole('button', { name: 'Deselect drawing', exact: true }).click().catch(() => {});
    await screenshot('chart.png');
    for (const panel of ['Watchlist', 'Indicator list', 'Object tree', 'Data provenance']) {
      await page.getByRole('navigation', { name: 'Chart panels' }).getByRole('button', { name: panel, exact: true }).click();
      await page.locator('.cs-inspector').waitFor();
      if (panel === 'Data provenance') await page.getByText('Deterministic Electron UI test fixture', { exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'Data provenance', exact: true }).click();
    await page.getByRole('button', { name: 'Show 1D range', exact: true }).click();
    await page.getByRole('button', { name: 'Save layout', exact: true }).click();
    const view = (await saved()).viewport;
    assert.ok(view.to - view.from <= 86400 + 900 && view.from >= bars[0].time, 'Range uses actual loaded bars');
    for (const symbol of ['AAPL', 'SPY']) {
      await page.locator('.cs-desktop-controls .cs-symbol-button').click();
      await page.getByRole('textbox', { name: 'Search instruments', exact: true }).fill(symbol);
      await page.locator('.cs-search-results').getByRole('button').filter({ hasText: symbol }).first().click();
      await page.getByRole('button', { name: `Search symbols: ${symbol}`, exact: true }).waitFor();
      await page.getByText('600 bars', { exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'Show 1Y range', exact: true }).click();
    await page.getByText('Range limited to loaded history.').waitFor();
    for (const range of ['5D', '1M', '3M', '6M']) await page.getByRole('button', { name: `Show ${range} range`, exact: true }).click();
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await page.getByRole('button', { name: 'auto', exact: true }).click();
    await page.getByRole('button', { name: 'Fit chart to data', exact: true }).click();
    await page.getByRole('button', { name: 'Toggle bar replay', exact: true }).click();
    await page.getByRole('slider', { name: 'Replay position' }).waitFor();
    await page.getByRole('button', { name: 'Play replay', exact: true }).click();
    await page.getByRole('button', { name: 'Pause replay', exact: true }).click();
    await page.getByRole('button', { name: 'Next replay candle', exact: true }).click();
    await page.locator('.cs-replay').getByRole('button', { name: 'Exit', exact: true }).click();
    await page.getByRole('combobox', { name: 'Chart type', exact: true }).selectOption('line');
    await page.getByRole('combobox', { name: 'Chart type', exact: true }).selectOption('candles');
    await page.getByRole('button', { name: 'Add indicators', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search indicators', exact: true }).fill('RSI');
    await page.locator('.cs-indicator-library').getByRole('button', { name: 'RSI', exact: true }).click();
    await page.locator('.cs-python').waitFor();
    await page.getByRole('button', { name: 'Collapse Python editor', exact: true }).click();
    await page.getByRole('button', { name: 'Chart settings', exact: true }).click();
    await page.getByRole('button', { name: 'Canvas', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Symbol watermark', exact: true }).uncheck();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    const more = async name => { await page.locator('.cs-more summary').click(); await page.locator('.cs-more-menu').getByRole('button', { name, exact: true }).click(); };
    await more('Switch canvas theme');
    assert.equal(await page.locator('.cs-desktop').evaluate(e => getComputedStyle(e).getPropertyValue('--cs-canvas').trim()), '#131722');
    assert.equal(await page.locator('.cs-desktop-toolbar').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(19, 23, 34)');
    await screenshot('chart-dark.png');
    await page.getByRole('button', { name: 'Chart settings', exact: true }).click();
    await page.getByRole('button', { name: 'Reset defaults', exact: true }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    for (const name of ['Python Studio', 'Order flow', 'Volume profile', 'Footprint', 'Options Map', 'The Greeks input']) { await more(name); await more(name); }
    for (const name of ['Snap to OHLC', 'Stay in drawing mode', 'Toggle logarithmic scale']) {
      const button = page.getByRole('button', { name, exact: true });
      await button.click(); assert.equal(await button.getAttribute('aria-pressed'), 'true'); await button.click();
    }
    for (const interval of ['1m', '5m', '15m', '1h', '4h', '1d', '15m']) { await page.getByRole('button', { name: `Timeframe ${interval}`, exact: true }).click(); await page.getByText('600 bars', { exact: true }).waitFor(); }
    for (const type of ['bars', 'area', 'candles']) await page.getByRole('combobox', { name: 'Chart type', exact: true }).selectOption(type);
    await more('Refresh market data');
    await page.getByText('600 bars', { exact: true }).waitFor();
    await page.locator('.cs-more summary').click(); await page.keyboard.press('Escape'); assert.equal(await page.locator('.cs-more').evaluate(e => e.open), false);
    await page.getByRole('button', { name: 'Add indicators', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search indicators', exact: true }).fill('unmatched');
    await page.getByText('No matching indicators.').waitFor();
    await page.getByRole('searchbox', { name: 'Search indicators', exact: true }).fill('Options activity');
    await page.route('**/chart-studio/indicators/options_activity_levels.py', route => route.fulfill({ status: 503 }));
    await page.locator('.cs-indicator-library').getByRole('button', { name: 'Options activity · Levels', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Template unavailable.' }).waitFor();
    await page.keyboard.press('Escape');
    await page.unroute('**/chart-studio/indicators/options_activity_levels.py');
    await page.getByRole('button', { name: 'Add indicators', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search indicators', exact: true }).fill('Options activity');
    await page.locator('.cs-indicator-library').getByRole('button', { name: 'Options activity · Levels', exact: true }).click();
    await page.locator('.cs-python').waitFor();
    await page.getByRole('button', { name: 'Save layout', exact: true }).click();
    assert.ok((await saved()).studies.at(-1).code.includes('def calculate(ctx)'), 'File-based indicators load the actual template');
    await page.getByRole('button', { name: 'Collapse Python editor', exact: true }).click();
    await page.getByRole('button', { name: 'Delete indicator Options activity · Levels', exact: true }).click();
    await more('The Greeks input');
    await page.getByRole('button', { name: 'Export chart image', exact: true }).click();
    await more('Export workspace backup');
    const downloads = await app.evaluate(async () => {
      const until = Date.now() + 10000;
      while (globalThis.vrpTestDownloads.length < 2 && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 50));
      return globalThis.vrpTestDownloads;
    });
    assert.deepEqual(downloads.map(d => d.state), ['completed', 'completed']);
    assert.ok(fs.statSync(path.join(output, 'SPY-chart.png')).size > 1000);
    const backup = JSON.parse(fs.readFileSync(path.join(output, 'chart-workspace.json')));
    assert.equal(backup.name, 'Desktop chart');
    const chooser = page.waitForEvent('filechooser');
    await more('Import workspace backup');
    await (await chooser).setFiles({ name: 'chart-workspace.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await page.getByText('Workspace imported. Previous workspace backed up locally.').waitFor();
    await more('Fullscreen chart');
    await page.waitForFunction(() => Boolean(document.fullscreenElement));
    await more('Fullscreen chart');
    await page.waitForFunction(() => !document.fullscreenElement);
    for (const [width, height, zoom, name] of [[800, 600, 1, 'chart-small.png'], [1366, 720, 2, 'chart-zoom-200.png']]) {
      await app.evaluate(({ BrowserWindow }, [width, height, zoom]) => { const window = BrowserWindow.getAllWindows()[0]; window.setSize(width, height); window.webContents.setZoomFactor(zoom); }, [width, height, zoom]);
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true, 'Chart stays contained at small size and native zoom');
      assert.equal(await page.locator('.cs-chart-stage').evaluate(e => e.getBoundingClientRect().height > 70), true);
      await screenshot(name);
    }
    await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.webContents.setZoomFactor(1); window.setSize(1366, 720); });
    await page.getByRole('button', { name: 'Open new workspace', exact: true }).click();
    await page.getByRole('link', { name: /^Desktop chart/ }).waitFor();
    await page.getByRole('searchbox', { name: 'Search layouts' }).fill('not-found');
    await page.getByText('0 layouts found').waitFor();
    await page.getByRole('button', { name: 'Clear search' }).click();
    await page.getByRole('link', { name: /^Desktop chart/ }).click();
    await page.getByText('600 bars', { exact: true }).waitFor();
    assert.equal((await saved()).studies[0].name, 'RSI');
    assert.equal((await saved()).drawings['yahoo:SPY'].length, 2);
    assert.equal(page.url(), 'http://127.0.0.1:3000/desktop');
    await page.getByRole('button', { name: 'Close Desktop chart' }).click();
    await page.getByRole('heading', { name: 'Supercharts', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Create new layout', exact: true }).click();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Create new layout', exact: true }).evaluate(button => button === document.activeElement), true);

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2));
    await page.locator('main').evaluate(element => element.scrollTo(0, 0));
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('main').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    assert.equal(await page.getByRole('button', { name: 'Close window', exact: true }).evaluate(button => { const rect = button.getBoundingClientRect(); return rect.right <= innerWidth && rect.bottom <= innerHeight; }), true);
    await screenshot('zoom-200.png');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 600));
    await page.locator('main').evaluate(element => element.scrollTo(0, 0));
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('main').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await screenshot('small-window.png');
    assert.deepEqual(errors, [], 'Renderer errors');
    const forbidden = await page.evaluate(async () => {
      const popup = window.open('https://example.com');
      return popup === null;
    });
    assert.equal(forbidden, true);
    const closed = page.waitForEvent('close', { timeout: 10000 });
    await page.getByRole('button', { name: 'Close window', exact: true }).click().catch(error => { if (!page.isClosed()) throw error; });
    await closed;
    console.log('PASS: real Electron shell, five workspaces, chart layouts, keyboard, 200% zoom, native window controls, sandbox, denied popups, no renderer errors.');
  } finally { await app.close().catch(() => {}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
