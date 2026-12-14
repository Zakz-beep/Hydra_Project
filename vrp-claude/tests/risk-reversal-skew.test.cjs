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
  buildRiskReversalReport,
  classifySkewRegime,
  computeHistoricalSkewStats,
  riskReversalSkewCsv,
} = require("../app/lib/riskReversalSkew.ts");

function makeStrike({
  strike,
  expiry,
  dte,
  option_type,
  iv,
  delta,
  mid_price,
  oi = 150,
  volume = 40,
}) {
  return {
    strike,
    expiry,
    dte,
    option_type,
    contract_symbol: `SPY_${expiry}_${option_type[0].toUpperCase()}_${strike}`,
    oi,
    volume,
    mid_price,
    iv,
    delta,
    gamma: 0.02,
    theta: -0.05,
    vega: 0.12,
    rho: 0.01,
    vanna: 0,
    charm: 0,
    gex_spotgamma: 0,
    gex_raw: 0,
    vanna_exp: 0,
    charm_exp: 0,
    delta_exp: 0,
    vega_exp: 0,
  };
}

function makeRichSnapshot() {
  // Expiry 1: 7 DTE (steep front skew)
  const exp7 = "2026-12-22";
  const strikes7 = [
    makeStrike({ strike: 550, expiry: exp7, dte: 7, option_type: "put", iv: 0.30, delta: -0.08, mid_price: 0.6 }),
    makeStrike({ strike: 560, expiry: exp7, dte: 7, option_type: "put", iv: 0.28, delta: -0.12, mid_price: 1.0 }),
    makeStrike({ strike: 575, expiry: exp7, dte: 7, option_type: "put", iv: 0.25, delta: -0.22, mid_price: 2.0 }),
    makeStrike({ strike: 580, expiry: exp7, dte: 7, option_type: "put", iv: 0.23, delta: -0.28, mid_price: 3.0 }),
    makeStrike({ strike: 600, expiry: exp7, dte: 7, option_type: "put", iv: 0.19, delta: -0.50, mid_price: 6.5 }),
    makeStrike({ strike: 600, expiry: exp7, dte: 7, option_type: "call", iv: 0.19, delta: 0.50, mid_price: 6.5 }),
    makeStrike({ strike: 615, expiry: exp7, dte: 7, option_type: "call", iv: 0.17, delta: 0.28, mid_price: 2.4 }),
    makeStrike({ strike: 620, expiry: exp7, dte: 7, option_type: "call", iv: 0.16, delta: 0.22, mid_price: 1.6 }),
    makeStrike({ strike: 635, expiry: exp7, dte: 7, option_type: "call", iv: 0.15, delta: 0.12, mid_price: 0.7 }),
    makeStrike({ strike: 645, expiry: exp7, dte: 7, option_type: "call", iv: 0.15, delta: 0.08, mid_price: 0.4 }),
  ];

  // Expiry 2: 30 DTE (benchmark with clean exact interpolation values)
  // 25D put brackets: |delta|=0.20 (iv=0.25, k=560, mid=2.0) & |delta|=0.30 (iv=0.23, k=570, mid=3.0) => t=0.5 => 24.0%, k=565, mid=2.50
  // 25D call brackets: delta=0.20 (iv=0.17, k=630, mid=1.2) & delta=0.30 (iv=0.19, k=620, mid=2.2) => t=0.5 => 18.0%, k=625, mid=1.70
  // 10D put brackets: |delta|=0.05 (iv=0.31, k=530, mid=0.4) & |delta|=0.15 (iv=0.27, k=550, mid=1.2) => t=0.5 => 29.0%
  // 10D call brackets: delta=0.05 (iv=0.16, k=660, mid=0.2) & delta=0.15 (iv=0.18, k=640, mid=0.8) => t=0.5 => 17.0%
  // 50D ATM put=0.20 (20.0%), call=0.20 (20.0%) => ATM IV = 20.0%
  const exp30 = "2027-01-15";
  const strikes30 = [
    makeStrike({ strike: 530, expiry: exp30, dte: 30, option_type: "put", iv: 0.31, delta: -0.05, mid_price: 0.4 }),
    makeStrike({ strike: 550, expiry: exp30, dte: 30, option_type: "put", iv: 0.27, delta: -0.15, mid_price: 1.2 }),
    makeStrike({ strike: 560, expiry: exp30, dte: 30, option_type: "put", iv: 0.25, delta: -0.20, mid_price: 2.0 }),
    makeStrike({ strike: 570, expiry: exp30, dte: 30, option_type: "put", iv: 0.23, delta: -0.30, mid_price: 3.0 }),
    makeStrike({ strike: 600, expiry: exp30, dte: 30, option_type: "put", iv: 0.20, delta: -0.50, mid_price: 9.0 }),
    makeStrike({ strike: 600, expiry: exp30, dte: 30, option_type: "call", iv: 0.20, delta: 0.50, mid_price: 9.2 }),
    makeStrike({ strike: 620, expiry: exp30, dte: 30, option_type: "call", iv: 0.19, delta: 0.30, mid_price: 2.2 }),
    makeStrike({ strike: 630, expiry: exp30, dte: 30, option_type: "call", iv: 0.17, delta: 0.20, mid_price: 1.2 }),
    makeStrike({ strike: 640, expiry: exp30, dte: 30, option_type: "call", iv: 0.18, delta: 0.15, mid_price: 0.8 }),
    makeStrike({ strike: 660, expiry: exp30, dte: 30, option_type: "call", iv: 0.16, delta: 0.05, mid_price: 0.2 }),
  ];

  // Expiry 3: 60 DTE (shallower back-month skew: rr25 = 21 - 18 = +3.0)
  const exp60 = "2027-02-14";
  const strikes60 = [
    makeStrike({ strike: 540, expiry: exp60, dte: 60, option_type: "put", iv: 0.24, delta: -0.10, mid_price: 2.1 }),
    makeStrike({ strike: 565, expiry: exp60, dte: 60, option_type: "put", iv: 0.21, delta: -0.25, mid_price: 4.5 }),
    makeStrike({ strike: 600, expiry: exp60, dte: 60, option_type: "put", iv: 0.19, delta: -0.50, mid_price: 12.0 }),
    makeStrike({ strike: 600, expiry: exp60, dte: 60, option_type: "call", iv: 0.19, delta: 0.50, mid_price: 12.2 }),
    makeStrike({ strike: 635, expiry: exp60, dte: 60, option_type: "call", iv: 0.18, delta: 0.25, mid_price: 4.0 }),
    makeStrike({ strike: 660, expiry: exp60, dte: 60, option_type: "call", iv: 0.17, delta: 0.10, mid_price: 1.8 }),
  ];

  return {
    ticker: "SPY",
    timestamp: "2026-12-14T15:00:00Z",
    spot: 600,
    data_source: "synthetic",
    total_net_gex: 1000,
    total_gross_gex: 2000,
    total_net_vanna: 0,
    total_net_charm: 0,
    total_net_vex: 0,
    gamma_flip: 595,
    signals: {
      gex_regime: "positive",
      gex_desc: "",
      vanna_signal: "",
      vanna_desc: "",
      charm_signal: "",
      charm_desc: "",
      dai_bias: "",
      dai_desc: "",
      vex_signal: "",
      vex_desc: "",
    },
    by_expiry: {
      "7": {
        dte_bucket: 7,
        expiry_dates: [exp7],
        n_strikes: strikes7.length,
        total_oi_calls: 600,
        total_oi_puts: 750,
        pcr_oi: 1.25,
        net_gex_spotgamma: 100,
        net_gex_raw: 100,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 200,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 600,
        gamma_flip: null,
        largest_gex_strike: 600,
        largest_gex_value: 100,
        strikes: strikes7,
      },
      "30": {
        dte_bucket: 30,
        expiry_dates: [exp30],
        n_strikes: strikes30.length,
        total_oi_calls: 750,
        total_oi_puts: 750,
        pcr_oi: 1.0,
        net_gex_spotgamma: 200,
        net_gex_raw: 200,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 400,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 600,
        gamma_flip: null,
        largest_gex_strike: 600,
        largest_gex_value: 200,
        strikes: strikes30,
      },
      "60": {
        dte_bucket: 60,
        expiry_dates: [exp60],
        n_strikes: strikes60.length,
        total_oi_calls: 450,
        total_oi_puts: 450,
        pcr_oi: 1.0,
        net_gex_spotgamma: 150,
        net_gex_raw: 150,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 300,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 600,
        gamma_flip: null,
        largest_gex_strike: 600,
        largest_gex_value: 150,
        strikes: strikes60,
      },
    },
  };
}

test("buildRiskReversalReport interpolates 25D, 10D, 50D wings and computes BF, normalized skew, slope & term slope", () => {
  const snap = makeRichSnapshot();
  const report = buildRiskReversalReport(snap, { convention: "put_minus_call", ivQuality: "raw" });

  assert.equal(report.expiries.length, 3);
  assert.ok(report.benchmark, "benchmark expiry selected");
  assert.equal(report.benchmark.expiry, "2027-01-15");
  assert.equal(report.benchmark.dte, 30);

  // Benchmark 30D exact interpolations:
  // 25D P = 24.0%, k=565, mid=2.50; 25D C = 18.0%, k=625, mid=1.70
  assert.ok(Math.abs(report.benchmark.atmIv - 20.0) < 1e-6);
  assert.ok(Math.abs(report.benchmark.wing25P.ivPct - 24.0) < 1e-6);
  assert.ok(Math.abs(report.benchmark.wing25P.strike - 565) < 1e-6);
  assert.ok(Math.abs(report.benchmark.wing25P.midPrice - 2.5) < 1e-6);
  assert.equal(report.benchmark.wing25P.method, "interpolated");

  assert.ok(Math.abs(report.benchmark.wing25C.ivPct - 18.0) < 1e-6);
  assert.ok(Math.abs(report.benchmark.wing25C.strike - 625) < 1e-6);
  assert.ok(Math.abs(report.benchmark.wing25C.midPrice - 1.7) < 1e-6);

  // RR25 = 24 - 18 = +6.0 pts; RR10 = 29 - 17 = +12.0 pts
  assert.ok(Math.abs(report.benchmark.rr25 - 6.0) < 1e-6);
  assert.ok(Math.abs(report.benchmark.rr10 - 12.0) < 1e-6);

  // BF25 = ((24 + 18)/2) - 20 = +1.0 pts; BF10 = ((29 + 17)/2) - 20 = +3.0 pts
  assert.ok(Math.abs(report.benchmark.bf25 - 1.0) < 1e-6);
  assert.ok(Math.abs(report.benchmark.bf10 - 3.0) < 1e-6);

  // Norm skew = 6 / 20 = 0.30
  assert.ok(Math.abs(report.benchmark.normSkew25 - 0.30) < 1e-6);

  // Skew slope positive for put skew
  assert.ok(report.benchmark.skewSlope !== null && report.benchmark.skewSlope > 0);

  // 25D strangle mid = 2.50 + 1.70 = 4.20; RR mid (put_minus_call -> 25C - 25P) = 1.70 - 2.50 = -0.80
  assert.ok(Math.abs(report.benchmark.strangle25Mid - 4.20) < 1e-6);
  assert.ok(Math.abs(report.benchmark.rr25Mid - -0.80) < 1e-6);

  // Tail ratio = 12 / 6 = 2.0
  assert.ok(Math.abs(report.tailRatio - 2.0) < 1e-6);

  // Front (7D) RR25 vs Back (60D) RR25 = front - 3.0
  assert.ok(report.frontExpiry && report.backExpiry);
  assert.ok(Math.abs(report.termSkewSlope - (report.frontExpiry.rr25 - 3.0)) < 1e-6);

  // Delta smile sorted ascending left-to-right (10D Put -> 25D Put -> ATM -> 25D Call -> 10D Call)
  const xs = report.benchmark.deltaSmile.map((p) => p.xAxis);
  for (let i = 1; i < xs.length; i++) {
    assert.ok(xs[i] >= xs[i - 1], "deltaSmile xAxis sorted ascending");
  }
});

test("call_minus_put convention flips rr25, rr10, normSkew25 sign while keeping bf25 & bf10 unchanged", () => {
  const snap = makeRichSnapshot();
  const putMinusCall = buildRiskReversalReport(snap, { convention: "put_minus_call", ivQuality: "raw" });
  const callMinusPut = buildRiskReversalReport(snap, { convention: "call_minus_put", ivQuality: "raw" });

  assert.ok(Math.abs(callMinusPut.benchmark.rr25 + putMinusCall.benchmark.rr25) < 1e-6);
  assert.ok(Math.abs(callMinusPut.benchmark.rr10 + putMinusCall.benchmark.rr10) < 1e-6);
  assert.ok(Math.abs(callMinusPut.benchmark.normSkew25 + putMinusCall.benchmark.normSkew25) < 1e-6);
  assert.ok(Math.abs(callMinusPut.benchmark.bf25 - putMinusCall.benchmark.bf25) < 1e-6);
  assert.ok(Math.abs(callMinusPut.benchmark.bf10 - putMinusCall.benchmark.bf10) < 1e-6);
});

test("classifySkewRegime classifies STEEP_PUT_SKEW, NORMAL_PUT_SKEW, FLAT_BALANCED, and CALL_SKEW_CHASING", () => {
  assert.equal(classifySkewRegime(6.0, 20.0, "put_minus_call").regime, "STEEP_PUT_SKEW");
  assert.equal(classifySkewRegime(2.5, 20.0, "put_minus_call").regime, "NORMAL_PUT_SKEW");
  assert.equal(classifySkewRegime(0.4, 20.0, "put_minus_call").regime, "FLAT_BALANCED");
  assert.equal(classifySkewRegime(-2.2, 20.0, "put_minus_call").regime, "CALL_SKEW_CHASING");
  // Symmetry when viewing in call_minus_put mode
  assert.equal(classifySkewRegime(-6.0, 20.0, "call_minus_put").regime, "STEEP_PUT_SKEW");
  assert.equal(classifySkewRegime(2.2, 20.0, "call_minus_put").regime, "CALL_SKEW_CHASING");
});

test("missing 10D wing outside 0.08 delta tolerance returns null without fabricating", () => {
  const snap = makeRichSnapshot();
  // Remove outer wings in 60D leaving only 25D and 50D
  snap.by_expiry["60"].strikes = snap.by_expiry["60"].strikes.filter(
    (s) => Math.abs(s.delta) > 0.19,
  );
  const report = buildRiskReversalReport(snap, { ivQuality: "raw" });
  const row60 = report.expiries.find((e) => e.expiry === "2027-02-14");
  assert.ok(row60);
  assert.equal(row60.wing10P, null);
  assert.equal(row60.wing10C, null);
  assert.equal(row60.rr10, null);
  assert.equal(row60.bf10, null);
  assert.ok(Math.abs(row60.rr25 - 3.0) < 1e-6);
});

test("computeHistoricalSkewStats requires >= 3 history points and calculates exact percentile & Z-score", () => {
  const snap = makeRichSnapshot();
  const report = buildRiskReversalReport(snap, { ivQuality: "raw" });

  const shortHist = [
    { ticker: "SPY", spot: 590, benchmarkExpiry: "2027-01-15", benchmarkDte: 32, atmIv: 18, rr25: 4.0, rr10: 8.0, bf25: 0.8, bf10: 2.0, normSkew25: 0.22, skewSlope: 2.0, skewRegime: "NORMAL_PUT_SKEW", createdAt: "2026-12-10T15:00:00Z" },
    { ticker: "SPY", spot: 595, benchmarkExpiry: "2027-01-15", benchmarkDte: 31, atmIv: 19, rr25: 5.0, rr10: 10.0, bf25: 1.0, bf10: 2.5, normSkew25: 0.26, skewSlope: 2.5, skewRegime: "STEEP_PUT_SKEW", createdAt: "2026-12-11T15:00:00Z" },
  ];
  const insufficient = computeHistoricalSkewStats(report.benchmark, shortHist);
  assert.equal(insufficient.hasEnoughHistory, false);
  assert.equal(insufficient.rr25Percentile, null);

  const hist = [
    ...shortHist,
    { ticker: "SPY", spot: 598, benchmarkExpiry: "2027-01-15", benchmarkDte: 30, atmIv: 20, rr25: 6.0, rr10: 12.0, bf25: 1.2, bf10: 3.0, normSkew25: 0.30, skewSlope: 3.0, skewRegime: "STEEP_PUT_SKEW", createdAt: "2026-12-12T15:00:00Z" },
    { ticker: "SPY", spot: 602, benchmarkExpiry: "2027-01-15", benchmarkDte: 29, atmIv: 17, rr25: 3.0, rr10: 7.0, bf25: 0.6, bf10: 1.8, normSkew25: 0.18, skewSlope: 1.8, skewRegime: "NORMAL_PUT_SKEW", createdAt: "2026-12-13T15:00:00Z" },
  ];
  const stats = computeHistoricalSkewStats(report.benchmark, hist);
  assert.equal(stats.hasEnoughHistory, true);
  assert.equal(stats.sampleCount, 4);
  // rr25 history = [4, 5, 6, 3], current = 6 => 4/4 <= 6 => 100th percentile
  assert.equal(stats.rr25Percentile, 100);
  // mean = 4.5, stdev = sqrt((( -0.5)^2 + 0.5^2 + 1.5^2 + (-1.5)^2)/4) = sqrt(5/4) = sqrt(1.25)
  assert.ok(Math.abs(stats.rr25Mean - 4.5) < 1e-6);
  assert.equal(stats.rr25Min, 3);
  assert.equal(stats.rr25Max, 6);
  assert.ok(Math.abs(stats.rr25ZScore - 1.5 / Math.sqrt(1.25)) < 1e-6);
});

test("riskReversalSkewCsv escapes spreadsheet formula prefixes", () => {
  const snap = makeRichSnapshot();
  const report = buildRiskReversalReport(snap, { ivQuality: "raw" });
  const csv = riskReversalSkewCsv("=HYPERLINK(\"http://bad\")", "put_minus_call", report.expiries);
  assert.ok(csv.includes("\"'=HYPERLINK"));
  assert.ok(csv.startsWith("Ticker,Expiry,DTE,Convention"));
});
