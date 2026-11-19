const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, f);
const { interpolateSmile, collectExpirySmiles, buildVolatilitySurface, screenLiveIvInput, coordFromStrike, strikeFromCoord } = require('../app/lib/volatilitySurface.ts');
const row = (strike, dte, iv, side = 'call', oi = 20) => ({ strike, dte, expiry: `2026-09-${String(dte + 5).padStart(2, '0')}`, iv, option_type: side, oi });
const snapshot = { spot: 100, by_expiry: { 7: { strikes: [row(80, 1, .3), row(100, 1, .2), row(120, 1, .25), row(85, 5, .35), row(105, 5, .22), row(125, 5, .27)] }, 30: { strikes: [row(90, 20, .4), row(110, 20, .24), row(130, 20, .3)] } } };
const options = { side: 'all', minOI: 10, rangePct: 30, quality: 'smooth' };

test('ragged strikes form a finite, bounded grid using actual expiries, not buckets', () => {
  const grid = buildVolatilitySurface(snapshot, options);
  assert.equal(grid.reason, undefined);
  assert.equal(grid.smiles.length, 3);
  assert.equal(grid.y[0], 1); assert.equal(grid.y.at(-1), 20);
  assert.equal(grid.x[0], 90); assert.equal(grid.x.at(-1), 120);
  assert.equal(grid.z.length, 48); assert.equal(grid.z[0].length, 96);
  assert.ok(grid.z.flat().every(v => Number.isFinite(v) && v >= 20 && v <= 40));
});
test('cubic interpolation preserves observations, positivity, and local extrema', () => {
  const f = interpolateSmile([0, 1, 3, 4], [20, 40, 10, 30]);
  assert.deepEqual([0, 1, 3, 4].map(f), [20, 40, 10, 30]);
  for (let i = 0; i <= 400; i++) {
    const x = i / 100, value = f(x);
    const bounds = x <= 1 ? [20, 40] : x <= 3 ? [10, 40] : [10, 30];
    assert.ok(value >= bounds[0] && value <= bounds[1]);
  }
  assert.equal(f(-.01), null); assert.equal(f(4.01), null);
  assert.equal(interpolateSmile([1, 1], [20, 30])(1), null);
  assert.equal(interpolateSmile([1, 3], [20, 40])(2), 30);
});
test('OI weighting and contract deduplication retain actual expiry identity', () => {
  const s = { spot: 100, by_expiry: { 7: { strikes: [row(100, 5, .2), row(100, 5, .4, 'put', 60)] }, 14: { strikes: [row(100, 5, .2)] } } };
  const smiles = collectExpirySmiles(s, 'all', 10);
  assert.equal(smiles.length, 1); assert.equal(smiles[0].points[0].iv, 35); assert.equal(smiles[0].points[0].oi, 80);
});
test('OTM selection uses puts below spot and calls above; bad IV is excluded', () => {
  const s = { spot: 100, by_expiry: { 7: { strikes: [row(90, 5, .2, 'put'), row(90, 5, .8), row(110, 5, .3), row(110, 5, .9, 'put'), row(120, 5, NaN), row(130, 5, 0)] } } };
  assert.deepEqual(collectExpirySmiles(s, 'otm', 10)[0].points.map(p => p.iv), [20, 30]);
});
test('insufficient data or disjoint strike support returns an explanation, not fake values', () => {
  assert.ok(buildVolatilitySurface({ spot: 100 }, options).reason);
  const s = { spot: 100, by_expiry: { 7: { strikes: [row(80, 1, .2), row(90, 1, .3), row(110, 5, .4), row(120, 5, .3)] } } };
  assert.ok(buildVolatilitySurface(s, options).reason);
  assert.equal(buildVolatilitySurface(s, options).z.length, 0);
});
test('fast mode caps GPU vertices regardless of input size', () => {
  const grid = buildVolatilitySurface(snapshot, { ...options, quality: 'fast' });
  assert.equal(grid.z.flat().length, 48 * 24);
});

test('live IV screening excludes wide and lagged quotes without changing the source universe', () => {
  const now = '2026-09-23T20:00:00Z';
  const live = { ticker: 'SPY', timestamp: now, spot: 100, data_source: 'live', provenance: { provider: 'alpaca', quote_newest: now }, by_expiry: { 7: { strikes: [
    { ...row(95, 5, .3, 'put'), quote_bid: 1, quote_ask: 1.1, quote_timestamp: now },
    { ...row(90, 5, .4, 'put'), quote_bid: 1, quote_ask: 1.5, quote_timestamp: now },
    { ...row(105, 5, .2), quote_bid: 1, quote_ask: 1.1, quote_timestamp: '2026-09-23T19:00:00Z' },
    { ...row(110, 5, .2), quote_timestamp: now },
  ] } } };
  const screened = screenLiveIvInput(live, 'screened');
  assert.deepEqual([screened.total, screened.kept, screened.wideSpread, screened.oldQuote, screened.missingQuote, screened.isolatedSpike], [4, 1, 1, 1, 1, 0]);
  assert.deepEqual(screened.input.by_expiry[7].strikes.map(s => s.strike), [95]);
  assert.equal(live.by_expiry[7].strikes.length, 4);
  assert.equal(screenLiveIvInput(live, 'raw').kept, 4);
});

test('old live captures without quote metadata are marked unavailable rather than certified clean', () => {
  const legacy = { ticker: 'SPY', timestamp: '2026-09-23', spot: 100, data_source: 'live', provenance: { provider: 'alpaca', quote_newest: '2026-09-23T20:00:00Z' }, by_expiry: { 7: { strikes: [row(95, 5, .3)] } } };
  const result = screenLiveIvInput(legacy, 'screened');
  assert.equal(result.available, false);
  assert.equal(result.input, legacy);
});

test('isolated IV spike is screened but a broad skew slope is retained', () => {
  const stamp = '2026-09-23T20:00:00Z';
  const prices = [.20, .24, .70, .28, .32];
  const points = prices.map((iv, i) => ({ ...row(95 + i, 5, iv, 'put'), quote_bid: 1, quote_ask: 1.1, quote_timestamp: stamp }));
  const data = { ticker: 'SPY', timestamp: stamp, spot: 100, data_source: 'live', provenance: { provider: 'alpaca', quote_newest: stamp }, by_expiry: { 7: { strikes: points } } };
  const report = screenLiveIvInput(data, 'screened');
  assert.equal(report.isolatedSpike, 1);
  assert.deepEqual(report.input.by_expiry[7].strikes.map(s => s.iv), [.20, .24, .28, .32]);
});

test('SVI model calibrates per-expiry slices, builds total-variance surface, and maps moneyness coordinates', () => {
  const spot = 100;
  const expiries = [7, 14, 30];
  const ks = [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15];
  const by_expiry = Object.fromEntries(expiries.map((dte, idx) => {
    const t = dte / 365;
    const baseVar = (0.20 + idx * 0.02) ** 2 * t;
    const strikes = ks.map(k => {
      const strike = Number((spot * Math.exp(k)).toFixed(2));
      const iv = Math.sqrt((baseVar + 0.015 * t * (-0.6 * k + Math.hypot(k, 0.1))) / t);
      return row(strike, dte, iv, k < 0 ? 'put' : 'call', 150);
    });
    return [dte, { strikes }];
  }));
  const chain = { spot, by_expiry };

  const gridMon = buildVolatilitySurface(chain, { side: 'all', minOI: 10, rangePct: 15, quality: 'smooth', model: 'svi', axisMode: 'moneyness' });
  assert.equal(gridMon.reason, undefined);
  assert.equal(gridMon.modelUsed, 'svi');
  assert.equal(gridMon.axisMode, 'moneyness');
  assert.ok(gridMon.svi && gridMon.svi.calibratedCount === 3);
  assert.ok(gridMon.svi.avgRmsePp < 0.15, `expected tight SVI fit RMSE < 0.15 pp, got ${gridMon.svi.avgRmsePp}`);
  assert.equal(gridMon.svi.calendarFree, true);
  assert.ok(gridMon.x[0] >= 85 && gridMon.x.at(-1) <= 115);
  assert.equal(gridMon.xStrikes.length, gridMon.x.length);
  // k = +0.15 (~116.18) lies outside ±15% of spot (115), leaving 6 strikes x 3 expiries = 18 observed points inside range
  assert.ok(gridMon.observedPoints && gridMon.observedPoints.length === 18);
  assert.ok(gridMon.observedPoints.every(p => p.strike >= 85 && p.strike <= 115));
  assert.ok(gridMon.z.flat().every(v => Number.isFinite(v) && v > 0));

  const gridLog = buildVolatilitySurface(chain, { side: 'all', minOI: 10, rangePct: 15, quality: 'fast', model: 'svi', axisMode: 'log_moneyness' });
  assert.equal(gridLog.axisMode, 'log_moneyness');
  assert.equal(gridLog.z.length, 24);
  assert.equal(gridLog.z[0].length, 48);
  assert.ok(gridLog.x[0] < 0 && gridLog.x.at(-1) > 0);

  for (const mode of ['strike', 'moneyness', 'log_moneyness']) {
    const coord = coordFromStrike(110, 100, mode);
    const back = strikeFromCoord(coord, 100, mode);
    assert.ok(Math.abs(back - 110) < 1e-6);
  }
});

test('SSVI and eSSVI surface models calibrate full term structure and support side-by-side comparison', () => {
  const spot = 100;
  const expiries = [7, 14, 30];
  const ks = [-0.14, -0.1, -0.05, 0, 0.05, 0.1, 0.14];
  const by_expiry = Object.fromEntries(expiries.map((dte, idx) => {
    const t = dte / 365;
    const baseVar = (0.19 + idx * 0.025) ** 2 * t;
    const rho = -0.75 + idx * 0.15;
    const psi = 0.028 + idx * 0.022;
    const strikes = ks.map(k => {
      const strike = Number((spot * Math.exp(k)).toFixed(2));
      const x = (psi / baseVar) * k + rho;
      const w = 0.5 * baseVar * (1 + rho * (psi / baseVar) * k + Math.hypot(x, Math.sqrt(1 - rho * rho)));
      const iv = Math.sqrt(w / t);
      return row(strike, dte, iv, k < 0 ? 'put' : 'call', 150);
    });
    return [dte, { strikes }];
  }));
  const chain = { spot, by_expiry };

  const gridSsvi = buildVolatilitySurface(chain, { side: 'all', minOI: 10, rangePct: 15, quality: 'fast', model: 'ssvi', axisMode: 'moneyness' });
  assert.equal(gridSsvi.reason, undefined);
  assert.equal(gridSsvi.modelUsed, 'ssvi');
  assert.ok(gridSsvi.svi && gridSsvi.svi.branch === 'ssvi');
  assert.ok(gridSsvi.svi.ssviGlobal);
  assert.equal(gridSsvi.svi.calendarFree, true);
  assert.ok(gridSsvi.z.flat().every(v => Number.isFinite(v) && v > 0));

  const gridEssvi = buildVolatilitySurface(chain, { side: 'all', minOI: 10, rangePct: 15, quality: 'fast', model: 'essvi', axisMode: 'log_moneyness' });
  assert.equal(gridEssvi.reason, undefined);
  assert.equal(gridEssvi.modelUsed, 'essvi');
  assert.ok(gridEssvi.svi && gridEssvi.svi.branch === 'essvi');
  assert.equal(gridEssvi.svi.calendarFree, true);
  assert.ok((gridEssvi.svi.avgRmsePp ?? 99) <= (gridSsvi.svi.avgRmsePp ?? 99) + 0.05);
  assert.ok(gridEssvi.z.flat().every(v => Number.isFinite(v) && v > 0));
});
