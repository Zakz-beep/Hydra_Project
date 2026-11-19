const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');

require.extensions['.ts'] = (m, f) =>
  m._compile(
    ts.transpileModule(fs.readFileSync(f, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    f
  );

const {
  calcEMA,
  calcRSI,
  calcKeltner,
  calcVWAP,
  calcSMA,
  calcBollinger,
  calcORB,
  calcRthVWAP,
  calcGlobalVWAP,
  calcRVZScore,
  calcGexLevels,
  getNewYorkTime,
  BUILTIN_INDICATORS,
  findIndicatorDef,
  calculateBuiltInStudy,
} = require('../app/lib/chart-studio/builtInIndicators.ts');

const sampleBars = [
  { time: 1000, open: 100, high: 105, low: 98, close: 102, volume: 1000 },
  { time: 2000, open: 102, high: 108, low: 101, close: 106, volume: 1500 },
  { time: 3000, open: 106, high: 107, low: 103, close: 104, volume: 800 },
  { time: 4000, open: 104, high: 110, low: 104, close: 109, volume: 2000 },
  { time: 5000, open: 109, high: 112, low: 108, close: 111, volume: 1200 },
];

test('calcEMA computes accurate exponential moving average', () => {
  const ema = calcEMA(sampleBars, 3);
  assert.equal(ema.length, 5);
  assert.equal(ema[0].value, 102);
  // k = 2 / (3 + 1) = 0.5
  // bar 1: 106 * 0.5 + 102 * 0.5 = 104
  assert.equal(ema[1].value, 104);
});

test('calcRSI computes Wilder smoothed oscillator', () => {
  // Generate 20 bars
  const bars = Array.from({ length: 20 }, (_, i) => ({
    time: (i + 1) * 1000,
    open: 100 + i,
    high: 105 + i,
    low: 95 + i,
    close: 100 + (i % 2 === 0 ? i * 2 : -i),
    volume: 1000,
  }));
  const rsi = calcRSI(bars, 14);
  assert.ok(rsi.length > 0);
  assert.ok(rsi[0].value >= 0 && rsi[0].value <= 100);
});

test('calcKeltner computes upper, middle, and lower bands', () => {
  const kc = calcKeltner(sampleBars, 3, 2.0, 3);
  assert.equal(kc.middle.length, 5);
  assert.equal(kc.upper.length, 5);
  assert.equal(kc.lower.length, 5);

  for (let i = 0; i < 5; i++) {
    assert.ok(kc.upper[i].value >= kc.middle[i].value, 'Upper >= Middle');
    assert.ok(kc.middle[i].value >= kc.lower[i].value, 'Middle >= Lower');
  }
});

test('calcVWAP and calcSMA compute correctly', () => {
  const vwap = calcVWAP(sampleBars);
  assert.equal(vwap.length, 5);
  assert.ok(vwap[0].value > 0);

  const sma = calcSMA(sampleBars, 3);
  assert.equal(sma.length, 3);
  // (102 + 106 + 104) / 3 = 104
  assert.equal(sma[0].value, 104);
});

test('findIndicatorDef recognizes EMA, RSI, and Keltner', () => {
  const emaDef = findIndicatorDef({ id: '1', name: 'EMA 20', code: 'built_in:ema', params: {}, enabled: true, auto: false });
  assert.equal(emaDef.id, 'ema');

  const rsiDef = findIndicatorDef({ id: '2', name: 'RSI Indicator', code: 'built_in:rsi', params: {}, enabled: true, auto: false });
  assert.equal(rsiDef.id, 'rsi');

  const kcDef = findIndicatorDef({ id: '3', name: 'Keltner Channel', code: 'built_in:keltner', params: {}, enabled: true, auto: false });
  assert.equal(kcDef.id, 'keltner');
});

test('calculateBuiltInStudy returns standard StudyResult with plots and inputs', () => {
  const study = {
    id: 'kc-1',
    name: 'Keltner Channel',
    code: 'built_in:keltner',
    params: { length: 20, multiplier: 2.0 },
    enabled: true,
    auto: false,
  };
  const result = calculateBuiltInStudy(study, sampleBars, 'test:context');
  assert.equal(result.plots.length, 3);
  assert.equal(result.plots[0].id, 'kc_upper');
  assert.equal(result.plots[1].id, 'kc_middle');
  assert.equal(result.plots[2].id, 'kc_lower');
  assert.ok(result.inputs.length >= 2);
  assert.equal(result.context, 'test:context');
});

test('calcRthVWAP and calcGlobalVWAP compute vwap basis and standard deviation bands', () => {
  // 1731597000 is approx Fri Nov 14 2024 15:30:00 UTC (10:30 AM New York / RTH)
  const baseTime = 1731597000;
  const bars = [
    { time: baseTime, open: 140, high: 145, low: 139, close: 142, volume: 5000 },
    { time: baseTime + 900, open: 142, high: 148, low: 141, close: 146, volume: 6000 },
    { time: baseTime + 1800, open: 146, high: 147, low: 143, close: 144, volume: 4000 },
  ];

  const rth = calcRthVWAP(bars, 1.0, 2.0);
  assert.equal(rth.vwap.length, 3);
  assert.equal(rth.upper1.length, 3);
  assert.equal(rth.lower1.length, 3);
  assert.equal(rth.upper2.length, 3);
  assert.equal(rth.lower2.length, 3);
  assert.ok(rth.upper1[1].value >= rth.vwap[1].value);
  assert.ok(rth.lower1[1].value <= rth.vwap[1].value);

  const global = calcGlobalVWAP(bars, 1.0, 2.0);
  assert.equal(global.vwap.length, 3);
  assert.ok(global.upper2[1].value >= global.upper1[1].value);
});

test('calcRVZScore calculates rolling realized volatility and Z-score oscillator', () => {
  const bars = Array.from({ length: 40 }, (_, i) => ({
    time: 10000 + i * 900,
    open: 100 + i * 0.5,
    high: 105 + i * 0.5,
    low: 95 + i * 0.5,
    close: 100 + (i % 2 === 0 ? 2 : -2) + i * 0.5,
    volume: 1000,
  }));

  const res = calcRVZScore(bars, 10, 20);
  assert.equal(res.zscore.length, 40);
  assert.equal(res.rv.length, 40);
  assert.ok(Number.isFinite(res.currentZ));
  assert.ok(Number.isFinite(res.currentRV));
  assert.ok(res.currentRV > 0);
});

test('calcGexLevels extracts ticker from context and resolves Hyperliquid perps to Alpaca equity', () => {
  const bars = [
    { time: 1000, open: 140, high: 146, low: 139, close: 145, volume: 10000 },
  ];

  // Test with Hyperliquid NVDA perpetual ticker context
  const resPerp = calcGexLevels(bars, { expiry_scope: 0 }, 'hyperliquid:NVDAUSDT:15m:live:greeks:');
  assert.equal(resPerp.ticker, 'NVDA');
  assert.ok(resPerp.callWall > 0);
  assert.ok(resPerp.putWall > 0);
  assert.ok(resPerp.gammaFlip > 0);
  assert.ok(resPerp.keyGamma > 0);
  assert.ok(resPerp.callWall >= resPerp.putWall, 'Call Wall >= Put Wall');

  // Test with 0DTE scope
  const res0Dte = calcGexLevels(bars, { expiry_scope: 1 }, 'alpaca:TSLA:5m:live:greeks:');
  assert.equal(res0Dte.ticker, 'TSLA');
  assert.equal(res0Dte.scope, '0dte');
});

test('findIndicatorDef recognizes all new built-in indicators', () => {
  const rth = findIndicatorDef({ id: '1', name: 'RTH VWAP', code: 'built_in:vwap_rth', params: {}, enabled: true, auto: false });
  assert.equal(rth.id, 'vwap_rth');

  const global = findIndicatorDef({ id: '2', name: 'Global VWAP', code: 'built_in:vwap_global', params: {}, enabled: true, auto: false });
  assert.equal(global.id, 'vwap_global');

  const dual = findIndicatorDef({ id: '3', name: 'Dual VWAP', code: 'built_in:vwap_dual', params: {}, enabled: true, auto: false });
  assert.equal(dual.id, 'vwap_dual');

  const rv = findIndicatorDef({ id: '4', name: 'RV Z-Score', code: 'built_in:rv_zscore', params: {}, enabled: true, auto: false });
  assert.equal(rv.id, 'rv_zscore');

  const gex = findIndicatorDef({ id: '5', name: 'GEX Levels', code: 'built_in:gex_levels', params: {}, enabled: true, auto: false });
  assert.equal(gex.id, 'gex_levels');
});

test('calculateBuiltInStudy computes plots for new indicators', () => {
  const bars = [
    { time: 1000, open: 140, high: 146, low: 139, close: 145, volume: 10000 },
    { time: 2000, open: 145, high: 149, low: 144, close: 148, volume: 12000 },
  ];

  const gexResult = calculateBuiltInStudy(
    { id: 'gex-1', name: 'GEX Levels', code: 'built_in:gex_levels', params: {}, enabled: true, auto: false },
    bars,
    'hyperliquid:NVDAUSDT:15m:live'
  );
  assert.ok(gexResult.plots.some(p => p.id === 'call_wall'));
  assert.ok(gexResult.plots.some(p => p.id === 'put_wall'));
  assert.ok(gexResult.plots.some(p => p.id === 'gamma_flip'));
  assert.ok(gexResult.plots.some(p => p.id === 'key_gamma'));
  assert.ok(gexResult.summary?.ticker.includes('NVDA'));

  const rvResult = calculateBuiltInStudy(
    { id: 'rv-1', name: 'RV Z-Score', code: 'built_in:rv_zscore', params: { length: 2, baseline: 5 }, enabled: true, auto: false },
    bars,
    'test:context'
  );
  assert.ok(rvResult.plots.some(p => p.id === 'rv_zscore' && p.pane === 'rv_zscore'));
  assert.ok(rvResult.plots.some(p => p.id === 'upper_spike'));
});
