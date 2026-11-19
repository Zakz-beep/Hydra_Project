const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

require.extensions[".ts"] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename,
  );

const {
  buildHip3Universe,
  classifyHip3BaseSymbol,
  dedupeContractsByLiquidity,
} = require("../app/lib/hyperliquid/scannerUniverse.ts");

const {
  computeEmaSeries,
  updateLiveEma,
  buildEmaSeedState,
  rollEmaSeedIfBoundaryCrossed,
  evaluateEmaSnapshot,
  buildScannerRow,
  computeTopMovers,
  matchesScannerRule,
} = require("../app/lib/hyperliquid/scannerEma.ts");

const {
  getNyTimeParts,
  buildVwapSeedState,
  rollVwapSeedOnTick,
  evaluateVwapSnapshot,
} = require("../app/lib/hyperliquid/scannerVwap.ts");

const {
  buildOrbSeedState,
  rollOrbSeedOnTick,
  evaluateOrbSnapshot,
} = require("../app/lib/hyperliquid/scannerOrb.ts");

const {
  findBenchmarkRows,
  computePairBenchmarkStats,
  buildBenchmarkRows,
  matchesBenchmarkPreset,
} = require("../app/lib/hyperliquid/scannerBenchmark.ts");

test("buildHip3Universe excludes native & delisted contracts and classifies HIP-3 equity categories", () => {
  const metas = [
    { collateralToken: 0, universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] },
    {
      collateralToken: 0,
      universe: [
        { name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20, initialVlm: 1e9 },
        { name: "xyz:DELISTED", szDecimals: 2, maxLeverage: 10, isDelisted: true },
        { name: "xyz:SOXL", szDecimals: 2, maxLeverage: 10 },
        { name: "xyz:GOLD", szDecimals: 3, maxLeverage: 20 },
        { name: "xyz:SKHX", szDecimals: 2, maxLeverage: 10 },
      ],
    },
    {
      collateralToken: 1,
      universe: [
        { name: "io:NVDA", szDecimals: 3, maxLeverage: 10 },
        { name: "io:OAI", szDecimals: 2, maxLeverage: 5, onlyIsolated: true },
      ],
    },
  ];
  const dexs = [null, { name: "xyz" }, { name: "io" }];
  const spot = { tokens: [{ index: 0, name: "USDC" }, { index: 1, name: "USDH" }] };
  const ctxsByDex = new Map([
    [
      "xyz",
      [
        { markPx: "180", dayNtlVlm: "1200000000" },
        { markPx: "10", dayNtlVlm: "0" },
        { markPx: "35", dayNtlVlm: "400000000" },
        { markPx: "2700", dayNtlVlm: "200000000" },
        { markPx: "150", dayNtlVlm: "350000000" },
      ],
    ],
    [
      "io",
      [
        { markPx: "180.1", dayNtlVlm: "25000000" },
        { markPx: "210", dayNtlVlm: "40000000" },
      ],
    ],
  ]);

  const univ = buildHip3Universe(metas, dexs, spot, ctxsByDex);
  assert.equal(univ.totalHip3Active, 6);
  assert.equal(univ.totalDelistedSkipped, 1);
  assert.equal(univ.bySymbol.has("BTC"), false);
  assert.equal(univ.bySymbol.has("xyz:DELISTED"), false);
  assert.equal(univ.byDexAndIndex.get("xyz:0").symbol, "xyz:NVDA");
  assert.equal(univ.byDexAndIndex.get("io:1").collateral, "USDH");
  assert.equal(univ.byDexAndIndex.get("io:1").onlyIsolated, true);

  assert.equal(classifyHip3BaseSymbol("NVDA"), "us_stock");
  assert.equal(classifyHip3BaseSymbol("SKHX"), "global_stock");
  assert.equal(classifyHip3BaseSymbol("SOXL"), "etf_index");
  assert.equal(classifyHip3BaseSymbol("OAI"), "pre_ipo");
  assert.equal(classifyHip3BaseSymbol("GOLD"), "macro_non_stock");

  const deduped = dedupeContractsByLiquidity(univ.contracts);
  const nvda = deduped.filter((c) => c.baseSymbol === "NVDA");
  assert.equal(nvda.length, 1);
  assert.equal(nvda[0].symbol, "xyz:NVDA"); // $1.2B > $25M
});

test("EMA computation, O(1) live WS tick updates, candle boundary roll, and cross detection", () => {
  // Exact SMA-seeded EMA verification: period = 3 -> alpha = 0.5
  const ema3 = computeEmaSeries([10, 12, 14, 16], 3);
  assert.equal(ema3.finalEma, 14);
  assert.equal(ema3.prevEma, 12);

  const liveUp = updateLiveEma(14, 18, 3); // 0.5*18 + 0.5*14 = 16
  assert.equal(liveUp, 16);

  // Build seed from closed candles + simulate live breakout triggering bull_stack & golden_cross
  const intervalMs = 15 * 60_000;
  const nowMs = 100 * intervalMs + 30_000;
  // Slightly declining/flat series so prevClosedFast <= prevClosedSlow before live breakout
  const candles = Array.from({ length: 40 }, (_, i) => ({
    t: (60 + i) * intervalMs,
    c: 100 - i * 0.25,
  }));
  const cfg = { fastPeriod: 5, slowPeriod: 12, trendPeriod: 30 };
  const seed = buildEmaSeedState(candles, cfg, "15m", nowMs);
  assert.ok(seed.prevClosedFast < seed.prevClosedSlow);

  // Sharp live WebSocket surge above both EMAs causes fastEMA to overtake slowEMA -> golden_cross + bull_stack
  const snap = evaluateEmaSnapshot(118, seed, cfg);
  assert.equal(snap.regime, "bull_stack");
  assert.equal(snap.crossSignal, "golden_cross");
  assert.ok(snap.distFastPct > 0 && snap.distSlowPct > 0);

  // Boundary roll moves into next bucket seamlessly
  const rolled = rollEmaSeedIfBoundaryCrossed(seed, 118, cfg, "15m", nowMs + intervalMs);
  assert.equal(rolled.activeBucketStartMs, seed.activeBucketStartMs + intervalMs);
  assert.equal(rolled.barsCount, seed.barsCount + 1);
});

test("buildScannerRow and matchesScannerRule compute live metrics and evaluate presets", () => {
  const metas = [
    { collateralToken: 0, universe: [{ name: "xyz:TSLA", szDecimals: 2, maxLeverage: 20 }] },
  ];
  const dexs = [{ name: "xyz" }];
  const spot = { tokens: [{ index: 0, name: "USDC" }] };
  const univ = buildHip3Universe([ { collateralToken: 0, universe: [] }, ...metas ], [null, ...dexs], spot);
  const meta = univ.bySymbol.get("xyz:TSLA");
  assert.ok(meta);

  const cfg = { fastPeriod: 9, slowPeriod: 21, trendPeriod: 50 };
  const intervalMs = 3600_000;
  const nowMs = 200 * intervalMs + 5000;
  const candles = Array.from({ length: 60 }, (_, i) => ({
    t: (140 + i) * intervalMs,
    c: 200 + i * 0.5,
  }));
  const seed = buildEmaSeedState(candles, cfg, "1h", nowMs);

  const row = buildScannerRow(
    meta,
    {
      markPx: "242",
      oraclePx: "241.5",
      prevDayPx: "230",
      midPx: "242.05",
      funding: "0.0000125",
      openInterest: "100000",
      dayNtlVlm: "48400000",
      impactPxs: ["241.9", "242.1"],
    },
    seed,
    cfg,
    0.4,
    1.1,
    241.5,
    nowMs,
  );

  assert.equal(row.tickDirection, "up");
  assert.ok(Math.abs(row.change24hPct - ((242 - 230) / 230) * 100) < 1e-6);
  assert.ok(Math.abs(row.fundingAprPct - 0.0000125 * 24 * 365 * 100) < 1e-6);
  assert.ok(Math.abs(row.oiUsd - 24200000) < 1e-6);
  assert.ok(Math.abs(row.turnoverRatio - 2.0) < 1e-6);
  assert.ok(row.spreadBps > 8 && row.spreadBps < 9);
  assert.equal(row.ema.regime, "bull_stack");

  assert.equal(
    matchesScannerRule(row, {
      preset: "bull_stack",
      minVolumeUsd: 10_000_000,
      minAbsChange24hPct: 3,
      maxSpreadBps: 20,
      query: "tsla",
    }),
    true,
  );
  assert.equal(
    matchesScannerRule(row, {
      preset: "bear_stack",
      minVolumeUsd: 0,
      minAbsChange24hPct: 0,
      maxSpreadBps: null,
      query: "",
    }),
    false,
  );
});

test("Global VWAP (UTC 00:00) and US RTH Session VWAP (09:30-16:00 ET) handle live ticks, after-hours freeze, UTC reset, and presets", () => {
  // Choose a regular US trading Wednesday in November (EST = UTC-5: 09:30 ET = 14:30 UTC, 16:00 ET = 21:00 UTC)
  // 2026-11-11 is Wednesday.
  const preMarketBar = Date.parse("2026-11-11T12:00:00Z"); // 07:00 ET (Global UTC day, outside RTH)
  const rthBar1 = Date.parse("2026-11-11T14:30:00Z"); // 09:30 ET (RTH open)
  const rthBar2 = Date.parse("2026-11-11T15:30:00Z"); // 10:30 ET (inside RTH)
  const nowDuringRth = Date.parse("2026-11-11T16:15:00Z"); // 11:15 ET (inside active RTH)

  const nyRth = getNyTimeParts(rthBar1);
  assert.equal(nyRth.dateKey, "2026-11-11");
  assert.equal(nyRth.minuteOfDay, 9 * 60 + 30);

  const candles = [
    { t: preMarketBar, h: 100, l: 100, c: 100, v: 100 }, // Global only (PV=10,000, V=100)
    { t: rthBar1, h: 110, l: 110, c: 110, v: 100 }, // Global + RTH (PV=11,000, V=100)
    { t: rthBar2, h: 120, l: 120, c: 120, v: 200 }, // Global + RTH (PV=24,000, V=200)
  ];

  // Expected closed Global VWAP = (10000 + 11000 + 24000) / (100 + 100 + 200) = 45000 / 400 = 112.5
  // Expected closed RTH VWAP    = (11000 + 24000) / (100 + 200) = 35000 / 300 = 116.6666667
  const seed = buildVwapSeedState(candles, 900, 1_000_000, nowDuringRth);
  assert.equal(seed.rthSessionState, "live_rth");
  const snap0 = evaluateVwapSnapshot(120, seed);
  assert.ok(Math.abs(snap0.globalVwap - 112.5) < 1e-6);
  assert.ok(Math.abs(snap0.rthVwap - 35000 / 300) < 1e-6);
  assert.equal(snap0.vwapBias, "above_both");

  // Incoming WS tick during live RTH adds delta volume from dayNtlVlm at live price $130
  const seedTick = rollVwapSeedOnTick(seed, 130, 1_013_000, nowDuringRth + 10_000);
  const snapTick = evaluateVwapSnapshot(130, seedTick);
  assert.ok(snapTick.globalVwap > 112.5);
  assert.ok(snapTick.rthVwap > 35000 / 300);

  // Move to After-Hours (17:00 ET = 22:00 UTC) -> RTH VWAP freezes at prev_rth without drifting on AH ticks
  const afterHours = Date.parse("2026-11-11T22:00:00Z");
  const seedAh = rollVwapSeedOnTick(seedTick, 150, 1_030_000, afterHours);
  assert.equal(seedAh.rthSessionState, "prev_rth");
  const snapAh = evaluateVwapSnapshot(150, seedAh);
  const rthFrozen = snapAh.rthVwap;
  const seedAh2 = rollVwapSeedOnTick(seedAh, 180, 1_060_000, afterHours + 60_000);
  const snapAh2 = evaluateVwapSnapshot(180, seedAh2);
  assert.equal(snapAh2.rthVwap, rthFrozen);
  assert.ok(snapAh2.globalVwap > snapAh.globalVwap);

  // Move past 00:00 UTC -> Global VWAP resets cleanly while RTH keeps prev_rth
  const nextUtcDay = Date.parse("2026-11-12T00:05:00Z");
  const seedNextDay = rollVwapSeedOnTick(seedAh2, 140, 1_074_000, nextUtcDay);
  assert.equal(seedNextDay.globalVolClosed, 0);
  assert.equal(seedNextDay.rthSessionState, "prev_rth");

  // Verify VWAP preset rules via buildScannerRow
  const univ = buildHip3Universe(
    [{ collateralToken: 0, universe: [] }, { collateralToken: 0, universe: [{ name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20 }] }],
    [null, { name: "xyz" }],
    { tokens: [{ index: 0, name: "USDC" }] },
  );
  const meta = univ.bySymbol.get("xyz:NVDA");
  const row = buildScannerRow(
    meta,
    { markPx: "125", oraclePx: "125", prevDayPx: "120", dayNtlVlm: "1000000" },
    null,
    { fastPeriod: 9, slowPeriod: 21, trendPeriod: 50 },
    null,
    null,
    null,
    nowDuringRth,
    seed,
  );
  assert.equal(
    matchesScannerRule(row, { preset: "above_all_vwap", minVolumeUsd: 0, minAbsChange24hPct: 0, maxSpreadBps: null, query: "" }),
    true,
  );
  assert.equal(
    matchesScannerRule(row, { preset: "below_all_vwap", minVolumeUsd: 0, minAbsChange24hPct: 0, maxSpreadBps: null, query: "" }),
    false,
  );
});

test("ORB (Opening Range Low, High, Midpoint) handles forming, locking, breakouts, prev_session, and presets", () => {
  // 2026-11-11 EST (-5h): 09:30 ET = 14:30 UTC, 09:45 ET = 14:45 UTC, 10:00 ET = 15:00 UTC
  const bar0930 = Date.parse("2026-11-11T14:30:00Z");
  const bar0945 = Date.parse("2026-11-11T14:45:00Z");
  const bar1000 = Date.parse("2026-11-11T15:00:00Z");

  // During 30m ORB formation (09:50 ET = 14:50 UTC)
  const formingNow = Date.parse("2026-11-11T14:50:00Z");
  const candlesForming = [
    { t: bar0930, h: 104, l: 100, c: 103, v: 500 },
    { t: bar0945, h: 105, l: 101, c: 104, v: 300 },
  ];
  const seedForming = buildOrbSeedState(candlesForming, 900, 30, formingNow);
  assert.equal(seedForming.status, "forming");
  assert.equal(seedForming.orHigh, 105);
  assert.equal(seedForming.orLow, 100);

  // Live tick spikes to 108 while still forming -> ORH expands, Midpoint updates to (108 + 100) / 2 = 104
  const expanded = rollOrbSeedOnTick(seedForming, 108, formingNow + 60_000);
  assert.equal(expanded.orHigh, 108);
  assert.equal(expanded.orLow, 100);
  const snapForming = evaluateOrbSnapshot(106, expanded);
  assert.equal(snapForming.orMid, 104);
  assert.equal(snapForming.signal, "upper_half");

  // Past 10:00 ET -> ORB locks cleanly and price > 108 triggers breakout_high
  const lockedNow = bar1000 + 60_000;
  const locked = rollOrbSeedOnTick(expanded, 110, lockedNow);
  assert.equal(locked.status, "locked");
  assert.equal(locked.orHigh, 108); // post-ORB tick does not expand ORH
  assert.equal(locked.orLow, 100);
  const snapBreakHigh = evaluateOrbSnapshot(110, locked);
  assert.equal(snapBreakHigh.signal, "breakout_high");
  assert.equal(snapBreakHigh.orMid, 104);
  assert.ok(Math.abs(snapBreakHigh.orRangePct - 8.0) < 1e-6);

  // Breakdown below ORL
  const snapBreakLow = evaluateOrbSnapshot(98, locked);
  assert.equal(snapBreakLow.signal, "breakdown_low");

  // Next day pre-market (07:00 ET = 12:00 UTC on 2026-11-12) holds previous session ORB
  const nextPreMarket = Date.parse("2026-11-12T12:00:00Z");
  const prevSeed = buildOrbSeedState(
    [
      { t: bar0930, h: 210, l: 200, c: 206, v: 400 },
      { t: bar0945, h: 212, l: 202, c: 208, v: 400 },
    ],
    900,
    30,
    nextPreMarket,
  );
  assert.equal(prevSeed.status, "prev_session");
  assert.equal(prevSeed.orHigh, 212);
  assert.equal(prevSeed.orLow, 200);
  assert.equal(evaluateOrbSnapshot(209, prevSeed).orMid, 206);

  // Presets via buildScannerRow
  const univ = buildHip3Universe(
    [{ collateralToken: 0, universe: [] }, { collateralToken: 0, universe: [{ name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20 }] }],
    [null, { name: "xyz" }],
    { tokens: [{ index: 0, name: "USDC" }] },
  );
  const meta = univ.bySymbol.get("xyz:NVDA");
  const row = buildScannerRow(
    meta,
    { markPx: "110", oraclePx: "110", prevDayPx: "102", dayNtlVlm: "5000000" },
    null,
    { fastPeriod: 9, slowPeriod: 21, trendPeriod: 50 },
    null,
    null,
    null,
    lockedNow,
    null,
    locked,
  );
  assert.equal(
    matchesScannerRule(row, { preset: "orb_breakout_high", minVolumeUsd: 0, minAbsChange24hPct: 0, maxSpreadBps: null, query: "" }),
    true,
  );
  assert.equal(
    matchesScannerRule(row, { preset: "orb_above_mid", minVolumeUsd: 0, minAbsChange24hPct: 0, maxSpreadBps: null, query: "" }),
    true,
  );
  assert.equal(
    matchesScannerRule(row, { preset: "orb_breakdown_low", minVolumeUsd: 0, minAbsChange24hPct: 0, maxSpreadBps: null, query: "" }),
    false,
  );
});

test("computeTopMovers ranks gainers and losers across horizons and evaluates mover presets", () => {
  const univ = buildHip3Universe(
    [
      { collateralToken: 0, universe: [] },
      {
        collateralToken: 0,
        universe: [
          { name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20 },
          { name: "xyz:TSLA", szDecimals: 3, maxLeverage: 20 },
          { name: "xyz:AAPL", szDecimals: 3, maxLeverage: 20 },
          { name: "xyz:TINY", szDecimals: 2, maxLeverage: 5 },
        ],
      },
    ],
    [null, { name: "xyz" }],
    { tokens: [{ index: 0, name: "USDC" }] },
  );

  const cfg = { fastPeriod: 9, slowPeriod: 21, trendPeriod: 50 };
  const nvda = buildScannerRow(
    univ.bySymbol.get("xyz:NVDA"),
    { markPx: "150", oraclePx: "150", prevDayPx: "140", dayNtlVlm: "80000000" },
    null,
    cfg,
    0.5,
    1.8,
    149,
  );
  const tsla = buildScannerRow(
    univ.bySymbol.get("xyz:TSLA"),
    { markPx: "240", oraclePx: "240", prevDayPx: "260", dayNtlVlm: "50000000" },
    null,
    cfg,
    -0.4,
    -1.2,
    241,
  );
  const aapl = buildScannerRow(
    univ.bySymbol.get("xyz:AAPL"),
    { markPx: "225", oraclePx: "225", prevDayPx: "220", dayNtlVlm: "30000000" },
    null,
    cfg,
    0.1,
    0.3,
    225,
  );
  const tiny = buildScannerRow(
    univ.bySymbol.get("xyz:TINY"),
    { markPx: "12", oraclePx: "12", prevDayPx: "10", dayNtlVlm: "5000" },
    null,
    cfg,
    2.0,
    5.0,
    11.5,
  );

  const movers24h = computeTopMovers([nvda, tsla, aapl, tiny], "24h", 5, 100_000);
  assert.equal(movers24h.gainersCount, 2);
  assert.equal(movers24h.losersCount, 1);
  assert.equal(movers24h.gainers[0].row.meta.baseSymbol, "NVDA");
  assert.equal(movers24h.gainers[1].row.meta.baseSymbol, "AAPL");
  assert.equal(movers24h.losers[0].row.meta.baseSymbol, "TSLA");

  const movers5m = computeTopMovers([nvda, tsla, aapl, tiny], "5m", 5, 0);
  assert.equal(movers5m.gainers[0].row.meta.baseSymbol, "TINY");
  assert.equal(movers5m.losers[0].row.meta.baseSymbol, "TSLA");

  assert.equal(
    matchesScannerRule(nvda, { preset: "top_gainers", minVolumeUsd: 0, minAbsChange24hPct: 0, maxSpreadBps: null, query: "" }),
    true,
  );
  assert.equal(
    matchesScannerRule(nvda, { preset: "top_losers", minVolumeUsd: 0, minAbsChange24hPct: 0, maxSpreadBps: null, query: "" }),
    false,
  );
  assert.equal(
    matchesScannerRule(tsla, { preset: "top_losers", minVolumeUsd: 0, minAbsChange24hPct: 0, maxSpreadBps: null, query: "" }),
    true,
  );
});

test("scannerBenchmark computes aligned Beta, R^2, Excess Return, Jensen Alpha, Mansfield RS, RS Rank, and presets vs xyz:XYZ100 & xyz:SP500", () => {
  const metas = [
    { collateralToken: 0, universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] },
    {
      collateralToken: 0,
      universe: [
        { name: "xyz:XYZ100", szDecimals: 2, maxLeverage: 20 },
        { name: "xyz:SP500", szDecimals: 2, maxLeverage: 20 },
        { name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20 },
        { name: "xyz:KO", szDecimals: 3, maxLeverage: 20 },
        { name: "xyz:TSLA", szDecimals: 3, maxLeverage: 20 },
      ],
    },
  ];
  const { contracts } = buildHip3Universe(metas, [null, { name: "xyz" }], { tokens: [{ index: 0, name: "USDC" }] }, new Map());

  const start = Date.UTC(2026, 4, 1, 0, 0, 0);
  const stepMs = 3_600_000;
  const count = 40;
  const buildFromReturns = (p0, returns) => {
    const out = [{ t: start, c: p0 }];
    for (let i = 0; i < returns.length; i++) {
      const prev = out[out.length - 1].c;
      out.push({ t: start + (i + 1) * stepMs, c: Number((prev * (1 + returns[i])).toFixed(6)) });
    }
    return out;
  };

  const ndxRets = Array.from({ length: count - 1 }, (_, i) => (i % 2 === 0 ? 0.012 : -0.004));
  const spxRets = Array.from({ length: count - 1 }, (_, i) => (i % 2 === 0 ? 0.006 : -0.002));
  const nvdaRets = ndxRets.map((r) => 2.0 * r + 0.002); // exact beta 2.0 vs NDX, positive alpha
  const koRets = ndxRets.map((r) => 0.5 * r + 0.002); // defensive beta 0.5, positive alpha
  const tslaRets = ndxRets.map((r) => 1.5 * r - 0.006); // high-beta drag, negative alpha

  const candlesBySym = {
    "xyz:XYZ100": buildFromReturns(20000, ndxRets),
    "xyz:SP500": buildFromReturns(5800, spxRets),
    "xyz:NVDA": buildFromReturns(120, nvdaRets),
    "xyz:KO": buildFromReturns(65, koRets),
    "xyz:TSLA": buildFromReturns(260, tslaRets),
  };

  const change24hMap = {
    "xyz:XYZ100": 1.5,
    "xyz:SP500": 0.8,
    "xyz:NVDA": 6.5,
    "xyz:KO": 3.0,
    "xyz:TSLA": -4.0,
  };

  const rows = contracts.map((meta) => {
    const series = candlesBySym[meta.symbol];
    const lastClose = series[series.length - 1].c;
    const chg = change24hMap[meta.symbol];
    const prevDayPx = Number((lastClose / (1 + chg / 100)).toFixed(4));
    return buildScannerRow(
      meta,
      {
        markPx: String(lastClose),
        midPx: String(lastClose),
        prevDayPx: String(prevDayPx),
        dayNtlVlm: meta.baseSymbol === "NVDA" ? "90000000" : "45000000",
        openInterest: "100000",
        funding: "0.0001",
      },
      null,
      { fastPeriod: 9, slowPeriod: 21, trendPeriod: 50, timeframe: "15m" },
      null,
      null,
      null,
    );
  });

  const resolved = findBenchmarkRows(rows);
  assert.equal(resolved.ndxRow?.meta.symbol, "xyz:XYZ100");
  assert.equal(resolved.spxRow?.meta.symbol, "xyz:SP500");

  const direct = computePairBenchmarkStats(
    candlesBySym["xyz:NVDA"],
    candlesBySym["xyz:NVDA"].at(-1).c,
    6.5,
    candlesBySym["xyz:XYZ100"],
    candlesBySym["xyz:XYZ100"].at(-1).c,
    1.5,
    96,
  );
  assert.ok(Math.abs((direct.beta ?? 0) - 2.0) < 1e-4);
  assert.ok((direct.corr ?? 0) > 0.999);
  assert.ok((direct.rSquaredPct ?? 0) > 99.9);
  assert.equal(direct.excess24hPct, 5.0);
  assert.ok((direct.windowExcessPct ?? 0) > 0);
  assert.ok((direct.jensenAlphaPct ?? 0) > 0);
  assert.ok((direct.rsRatio ?? 0) > 100);
  assert.ok((direct.mansfieldRsPct ?? 0) > 0);
  assert.equal(direct.regime, "rs_leader");

  const built = buildBenchmarkRows(rows, (sym) => candlesBySym[sym] ?? [], 96);
  assert.equal(built.items.length, 3); // benchmarks excluded from stock list
  const nvda = built.items.find((it) => it.row.meta.baseSymbol === "NVDA");
  const ko = built.items.find((it) => it.row.meta.baseSymbol === "KO");
  const tsla = built.items.find((it) => it.row.meta.baseSymbol === "TSLA");

  assert.equal(nvda.vsNdx.rsRank, 99);
  assert.equal(tsla.vsNdx.rsRank, 1);
  assert.ok((ko.vsNdx.beta ?? 0) > 0.49 && (ko.vsNdx.beta ?? 0) < 0.51);
  assert.ok(nvda.vsSpx.beta !== null && nvda.vsSpx.excess24hPct > 5);

  assert.equal(matchesBenchmarkPreset(nvda, "rs_leaders", "XYZ100", 0, ""), true);
  assert.equal(matchesBenchmarkPreset(nvda, "high_beta_outperformers", "XYZ100", 0, ""), true);
  assert.equal(matchesBenchmarkPreset(ko, "defensive_alpha", "XYZ100", 0, ""), true);
  assert.equal(matchesBenchmarkPreset(ko, "high_beta_outperformers", "XYZ100", 0, ""), false);
  assert.equal(matchesBenchmarkPreset(tsla, "laggards", "XYZ100", 0, ""), true);
  assert.equal(matchesBenchmarkPreset(nvda, "positive_jensen_alpha", "XYZ100", 0, ""), true);
});

