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
  buildVolatilityAdjustedYieldReport,
  computeRealizedVolFromCloses,
  sortVayContracts,
  vayCsv,
  yahooProxySymbol,
} = require("../app/lib/volatilityAdjustedYield.ts");

function makeContract({
  strike,
  expiry,
  dte,
  option_type,
  iv,
  delta,
  mid_price,
  quote_bid,
  quote_ask,
  theta = -0.1,
  vega = 0.2,
  oi = 200,
  volume = 50,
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
    quote_bid,
    quote_ask,
    iv,
    delta,
    gamma: 0.02,
    theta,
    vega,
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

function makeSnapshot() {
  // Spot = 600
  // 30 DTE OTM Put: strike = 570, mid = 3.60, bid = 3.40, ask = 3.80, iv = 0.20 (20%), delta = -0.25, theta = -0.12, vega = 0.30
  //   Secured CSP collateral = 570
  //   premiumYieldPct = (3.60 / 570) * 100 = 0.6315789%
  //   annYieldPct = 0.6315789% * (365/30) = 7.6842105%
  //   volAdjYield = 7.6842105 / 20 = 0.3842105
  //   excessAnnYield (Rf=4%) = 3.6842105% -> vaySharpe = 0.1842105
  //   breakeven = 566.40 -> cushion = (600 - 566.40)/600 = 5.60%
  //   thetaPerVega = 0.12 / 0.30 = 0.40
  // 30 DTE OTM Call: strike = 630, mid = 3.00, bid = 2.85, ask = 3.15, iv = 0.16 (16%), delta = 0.25, theta = -0.10, vega = 0.25
  //   Secured CC collateral = 600
  //   premiumYieldPct = (3.00 / 600) * 100 = 0.50%
  //   annYieldPct = 0.50% * (365/30) = 6.0833333%
  //   volAdjYield = 6.0833333 / 16 = 0.3802083
  //   25D Strangle credit = 6.60, collateral = max(570, 600) = 600 -> annYield = 1.10% * 365/30 = 13.3833333%
  //   avgIv = 18% -> strangle25Vay = 13.3833333 / 18 = 0.7435185
  // ITM Put (excluded when otmOnly=true): strike = 610, delta = -0.60
  // Wide spread Put (excluded when maxSpreadPct=35): bid = 1.0, ask = 2.0 -> spread = 66.7%
  const put570 = makeContract({
    strike: 570, expiry: "2027-01-24", dte: 30, option_type: "put",
    iv: 0.20, delta: -0.25, mid_price: 3.60, quote_bid: 3.40, quote_ask: 3.80,
    theta: -0.12, vega: 0.30,
  });
  const call630 = makeContract({
    strike: 630, expiry: "2027-01-24", dte: 30, option_type: "call",
    iv: 0.16, delta: 0.25, mid_price: 3.00, quote_bid: 2.85, quote_ask: 3.15,
    theta: -0.10, vega: 0.25,
  });
  const put585W7 = makeContract({
    strike: 585, expiry: "2027-01-01", dte: 7, option_type: "put",
    iv: 0.22, delta: -0.24, mid_price: 1.95, quote_bid: 1.85, quote_ask: 2.05,
    theta: -0.20, vega: 0.16,
  });
  const put610Itm = makeContract({
    strike: 610, expiry: "2027-01-24", dte: 30, option_type: "put",
    iv: 0.19, delta: -0.60, mid_price: 12.0, quote_bid: 11.7, quote_ask: 12.3,
  });
  const put560Wide = makeContract({
    strike: 560, expiry: "2027-01-24", dte: 30, option_type: "put",
    iv: 0.23, delta: -0.18, mid_price: 1.50, quote_bid: 1.00, quote_ask: 2.00,
  });
  const put550NoBid = makeContract({
    strike: 550, expiry: "2027-01-24", dte: 30, option_type: "put",
    iv: 0.24, delta: -0.15, mid_price: 1.10, quote_bid: undefined, quote_ask: undefined,
  });

  return {
    ticker: "SPY",
    timestamp: "2026-12-25T15:00:00Z",
    spot: 600,
    data_source: "synthetic",
    total_net_gex: 0,
    total_gross_gex: 0,
    total_net_vanna: 0,
    total_net_charm: 0,
    total_net_vex: 0,
    gamma_flip: null,
    signals: {
      gex_regime: "neutral",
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
        dte_bucket: 7, expiry_dates: ["2027-01-01"], n_strikes: 1,
        total_oi_calls: 0, total_oi_puts: 200, pcr_oi: 0,
        net_gex_spotgamma: 0, net_gex_raw: 0, net_vanna: 0, net_charm: 0, net_dai: 0, net_vex: 0,
        gross_gex: 0, gross_vanna: 0, gross_charm: 0, gross_vex: 0, max_pain: null, gamma_flip: null,
        largest_gex_strike: null, largest_gex_value: null,
        strikes: [put585W7],
      },
      "30": {
        dte_bucket: 30, expiry_dates: ["2027-01-24"], n_strikes: 5,
        total_oi_calls: 200, total_oi_puts: 800, pcr_oi: 4,
        net_gex_spotgamma: 0, net_gex_raw: 0, net_vanna: 0, net_charm: 0, net_dai: 0, net_vex: 0,
        gross_gex: 0, gross_vanna: 0, gross_charm: 0, gross_vex: 0, max_pain: null, gamma_flip: null,
        largest_gex_strike: null, largest_gex_value: null,
        // Include duplicate put585W7 to test dedup
        strikes: [put570, call630, put610Itm, put560Wide, put550NoBid, put585W7],
      },
    },
  };
}

const baseFilters = {
  side: "all",
  collateralBasis: "secured",
  priceMode: "mid",
  ivQuality: "raw",
  expiry: "all",
  minDte: 1,
  maxDte: 60,
  minDelta: 0.12,
  maxDelta: 0.42,
  minOi: 10,
  otmOnly: true,
  riskFreePct: 4.0,
  rvPct: 15.0,
  maxSpreadPct: 35,
};

test("buildVolatilityAdjustedYieldReport computes exact CSP/CC VAY, Sharpe proxy, RV yield, cushion & 25D strangle benchmark", () => {
  const snap = makeSnapshot();
  const rep = buildVolatilityAdjustedYieldReport(snap, baseFilters);

  // put610Itm excluded by otmOnly & maxDelta; put560Wide excluded by maxSpreadPct=35; put585W7 deduped
  assert.equal(rep.excludedWideSpread, 1);
  assert.equal(rep.filteredContractsCount, 4); // put570, call630, put585W7, put550NoBid

  const put570 = rep.contracts.find((c) => c.strike === 570);
  assert.ok(put570);
  assert.equal(put570.collateralPerShare, 570);
  assert.ok(Math.abs(put570.premiumYieldPct - (3.6 / 570) * 100) < 1e-6);
  const expectedAnn = ((3.6 / 570) * 100 * 365) / 30;
  assert.ok(Math.abs(put570.annualizedYieldPct - expectedAnn) < 1e-6);
  assert.ok(Math.abs(put570.volAdjYield - expectedAnn / 20) < 1e-6);
  assert.ok(Math.abs(put570.vaySharpe - (expectedAnn - 4.0) / 20) < 1e-6);
  assert.ok(Math.abs(put570.realizedAdjYield - expectedAnn / 15) < 1e-6);
  assert.ok(Math.abs(put570.breakevenPct - 5.6) < 1e-6);
  assert.ok(Math.abs(put570.thetaPerVega - 0.4) < 1e-6);
  assert.equal(put570.popApproxPct, 75);

  const call630 = rep.contracts.find((c) => c.strike === 630);
  assert.ok(call630);
  assert.equal(call630.collateralPerShare, 600);
  assert.ok(Math.abs(call630.annualizedYieldPct - ((3.0 / 600) * 100 * 365) / 30) < 1e-6);

  // 25D strangle on 30D expiry
  const expectedStrangleAnn = ((6.6 / 600) * 100 * 365) / 30;
  assert.ok(Math.abs(rep.strangle25AnnYieldPct - expectedStrangleAnn) < 1e-5);
  assert.ok(Math.abs(rep.strangle25Vay - expectedStrangleAnn / 18) < 1e-5);
});

test("bid pricing mode excludes contracts without bid and uses conservative bid credit", () => {
  const snap = makeSnapshot();
  const rep = buildVolatilityAdjustedYieldReport(snap, { ...baseFilters, priceMode: "bid" });
  assert.equal(rep.excludedNoBid, 1); // put550NoBid
  const put570 = rep.contracts.find((c) => c.strike === 570);
  assert.ok(put570);
  assert.equal(put570.creditSource, "bid");
  assert.equal(put570.creditUsed, 3.4);
});

test("margin_20 collateral basis scales annualized yield by 5x on ATM/CC positions", () => {
  const snap = makeSnapshot();
  const secured = buildVolatilityAdjustedYieldReport(snap, { ...baseFilters, collateralBasis: "secured" });
  const margin = buildVolatilityAdjustedYieldReport(snap, { ...baseFilters, collateralBasis: "margin_20" });

  const cSec = secured.contracts.find((c) => c.strike === 630);
  const cMar = margin.contracts.find((c) => c.strike === 630);
  // secured collateral = spot (600); margin_20 collateral = max(600, 630) * 0.2 = 126
  assert.ok(Math.abs(cMar.annualizedYieldPct / cSec.annualizedYieldPct - 600 / 126) < 1e-6);
});

test("computeRealizedVolFromCloses calculates annualized 20d/60d RV and maps index proxies", () => {
  assert.equal(yahooProxySymbol("SPX"), "^GSPC");
  assert.equal(yahooProxySymbol("NDX"), "^NDX");
  assert.equal(yahooProxySymbol("VIX"), "^VIX");
  assert.equal(yahooProxySymbol("NVDA"), "NVDA");

  // Constant alternating +1% / -1% daily returns => predictable non-zero RV
  const ts = [];
  const closes = [100];
  const start = 1700000000;
  for (let i = 1; i <= 70; i++) {
    ts.push(start + i * 86400);
    const prev = closes[i - 1];
    closes.push(i % 2 === 1 ? prev * Math.exp(0.01) : prev * Math.exp(-0.01));
  }
  ts.unshift(start);
  const rv = computeRealizedVolFromCloses("SPY", "SPY", ts, closes);
  assert.ok(rv.rv20Pct !== null && rv.rv20Pct > 14 && rv.rv20Pct < 18);
  assert.ok(rv.rv60Pct !== null && rv.rv60Pct > 14 && rv.rv60Pct < 18);
  assert.equal(rv.sampleDays20, 20);
  assert.equal(rv.sampleDays60, 60);
});

test("sortVayContracts and vayCsv sort accurately and escape spreadsheet formulas", () => {
  const snap = makeSnapshot();
  const rep = buildVolatilityAdjustedYieldReport(snap, baseFilters);
  const byVay = sortVayContracts(rep.contracts, "volAdjYield");
  assert.ok(byVay[0].volAdjYield >= byVay[byVay.length - 1].volAdjYield);

  const csv = vayCsv({ ...snap, ticker: "=CMD()" }, byVay);
  assert.ok(csv.includes("'=CMD()"));
  assert.ok(csv.includes("vol_adj_yield_ratio"));
  assert.ok(csv.includes("vay_sharpe_ratio"));
});
