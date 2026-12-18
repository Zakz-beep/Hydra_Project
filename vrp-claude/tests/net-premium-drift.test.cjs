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
  buildNetPremiumReport,
  classifyPremiumRegime,
  sortNetPremiumContracts,
  netPremiumDriftCsv,
} = require("../app/lib/netPremiumDrift.ts");

function makeContract({
  strike,
  expiry,
  dte,
  option_type,
  volume,
  oi,
  mid_price,
  delta,
  iv = 0.2,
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
    vega: 0.1,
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
  // Call 605: vol=200, oi=100 (opening!), mid=3.0, delta=0.40 => gross = 200*3*100 = 60,000; deltaAdj = 24,000
  // Call 610: vol=50, oi=200 (not opening), mid=2.0, delta=0.25 => gross = 50*2*100 = 10,000; deltaAdj = 2,500
  // Put 595:  vol=100, oi=150 (not opening), mid=2.5, delta=-0.36 => gross = 100*2.5*100 = 25,000; deltaAdj = 9,000
  // Put 590:  vol=null (excluded without fabricating zero)
  const call605 = makeContract({ strike: 605, expiry: "2026-12-21", dte: 3, option_type: "call", volume: 200, oi: 100, mid_price: 3.0, delta: 0.4 });
  const call610 = makeContract({ strike: 610, expiry: "2026-12-28", dte: 10, option_type: "call", volume: 50, oi: 200, mid_price: 2.0, delta: 0.25 });
  const put595 = makeContract({ strike: 595, expiry: "2026-12-21", dte: 3, option_type: "put", volume: 100, oi: 150, mid_price: 2.5, delta: -0.36 });
  const put590Null = makeContract({ strike: 590, expiry: "2026-12-21", dte: 3, option_type: "put", volume: null, oi: 300, mid_price: 1.5, delta: -0.25 });

  return {
    ticker: "SPY",
    timestamp: "2026-12-18T15:00:00Z",
    spot: 600,
    data_source: "live",
    total_net_gex: 10,
    total_gross_gex: 20,
    total_net_vanna: 0,
    total_net_charm: 0,
    total_net_vex: 0,
    gamma_flip: 598,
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
      "3": {
        dte_bucket: 3,
        expiry_dates: ["2026-12-21"],
        n_strikes: 3,
        total_oi_calls: 100,
        total_oi_puts: 450,
        pcr_oi: 4.5,
        net_gex_spotgamma: 5,
        net_gex_raw: 500,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 10,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 600,
        gamma_flip: 598,
        largest_gex_strike: 605,
        largest_gex_value: 5,
        strikes: [call605, put595, put590Null],
      },
      // Include duplicate call605 in bucket 10 to assert deduplication
      "10": {
        dte_bucket: 10,
        expiry_dates: ["2026-12-21", "2026-12-28"],
        n_strikes: 2,
        total_oi_calls: 300,
        total_oi_puts: 0,
        pcr_oi: 0,
        net_gex_spotgamma: 5,
        net_gex_raw: 500,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 10,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 605,
        gamma_flip: null,
        largest_gex_strike: 605,
        largest_gex_value: 5,
        strikes: [call605, call610],
      },
    },
  };
}

const defaultFilters = {
  expiry: "all",
  rangePct: "all",
  side: "all",
  minVolOi: 0,
  minPremiumUsd: 0,
};

test("buildNetPremiumReport computes Call/Put/Net Premium, delta-adjusted flow, opening share & deduplication", () => {
  const snap = makeSnapshot();
  const rep = buildNetPremiumReport(snap, defaultFilters);

  assert.equal(rep.hasVolumeData, true);
  assert.equal(rep.totalEligibleContracts, 4);
  assert.equal(rep.contractsWithVolume, 3); // put590Null excluded cleanly

  // Calls: 60,000 + 10,000 = 70,000; Puts: 25,000; Net = +45,000
  assert.equal(rep.callPremiumUsd, 70000);
  assert.equal(rep.putPremiumUsd, 25000);
  assert.equal(rep.netPremiumUsd, 45000);

  // Delta-Adj: Calls = 24,000 + 2,500 = 26,500; Puts = 9,000; Net = +17,500
  assert.equal(rep.callDeltaAdjUsd, 26500);
  assert.equal(rep.putDeltaAdjUsd, 9000);
  assert.equal(rep.netDeltaAdjUsd, 17500);

  // Opening flow: call605 (60,000) / total (95,000) * 100
  assert.equal(rep.openingFlowUsd, 60000);
  assert.ok(Math.abs(rep.openingFlowSharePct - (60000 / 95000) * 100) < 1e-6);

  assert.equal(rep.peakCallPremiumStrike, 605);
  assert.equal(rep.peakPutPremiumStrike, 595);
  assert.equal(rep.regime, "STRONG_CALL_FLOW");
  assert.equal(rep.byExpiry.length, 2);

  // Strike bins cumulative sum
  const lastBin = rep.byStrike[rep.byStrike.length - 1];
  assert.equal(lastBin.cumulativeNetPremium, 45000);
});

test("minVolOi and expiry filters slice Net Premium contracts and aggregates accurately", () => {
  const snap = makeSnapshot();
  const repOpening = buildNetPremiumReport(snap, { ...defaultFilters, minVolOi: 1.5 });
  assert.equal(repOpening.contracts.length, 1);
  assert.equal(repOpening.contracts[0].strike, 605);
  assert.equal(repOpening.netPremiumUsd, 60000);

  const repDec28 = buildNetPremiumReport(snap, { ...defaultFilters, expiry: "2026-12-28" });
  assert.equal(repDec28.contracts.length, 1);
  assert.equal(repDec28.callPremiumUsd, 10000);
  assert.equal(repDec28.putPremiumUsd, 0);
});

test("classifyPremiumRegime distinguishes Call dominance, Put dominance, Balanced, and Unavailable", () => {
  assert.equal(classifyPremiumRegime(0, 0, 0).regime, "UNAVAILABLE");
  assert.equal(classifyPremiumRegime(80000, 40000, 20000).regime, "STRONG_CALL_FLOW");
  assert.equal(classifyPremiumRegime(30000, 90000, -30000).regime, "STRONG_PUT_FLOW");
  assert.equal(classifyPremiumRegime(50000, 49000, 100).regime, "BALANCED_TWO_WAY");
});

test("sortNetPremiumContracts & netPremiumDriftCsv sort and sanitize properly", () => {
  const snap = makeSnapshot();
  const rep = buildNetPremiumReport(snap, defaultFilters);
  const byRatio = sortNetPremiumContracts(rep.contracts, "volOiRatio");
  assert.equal(byRatio[0].strike, 605); // ratio 2.0 > 0.67 > 0.25

  const csv = netPremiumDriftCsv({ ...snap, ticker: "+SUM(1,2)" }, byRatio);
  assert.ok(csv.includes("'+SUM(1,2)"));
  assert.ok(csv.includes("delta_adjusted_premium_usd"));
});
