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
  buildVolumeOiReport,
  sortVolOiContracts,
  volumeOiCsv,
} = require("../app/lib/volumeOi.ts");

function makeSnapshot() {
  return {
    ticker: "SPY",
    timestamp: "2026-09-10T15:30:00Z",
    spot: 500,
    data_source: "live",
    total_net_gex: 1000,
    total_net_vanna: 0,
    total_net_charm: 0,
    total_net_dai: 0,
    total_net_vex: 0,
    total_gross_gex: 2000,
    gex_regime: "positive",
    gamma_flip: 495,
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
    provenance: {
      provider: "alpaca",
      feed: "indicative",
      volume_date: "2026-09-10",
      volume_covered: 4,
      eligible_contracts: 5,
      oi_dates: ["2026-09-09"],
    },
    by_expiry: {
      "1": {
        dte_bucket: 1,
        expiry_dates: ["2026-09-11"],
        n_strikes: 3,
        total_oi_calls: 1500,
        total_oi_puts: 5000,
        pcr_oi: 3.33,
        net_gex_spotgamma: 500,
        net_gex_raw: 500,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 500,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 500,
        gamma_flip: 498,
        largest_gex_strike: 500,
        largest_gex_value: 500,
        strikes: [
          {
            strike: 500,
            expiry: "2026-09-11",
            dte: 1,
            option_type: "call",
            contract_symbol: "SPY260911C00500000",
            oi: 500,
            volume: 1500,
            oi_date: "2026-09-09",
            mid_price: 2.5,
            iv: 0.18,
            delta: 0.52,
            gamma: 0.04,
            theta: -0.2,
            vega: 0.1,
            rho: 0.01,
            vanna: 0,
            charm: 0,
            gex_spotgamma: 100,
            gex_raw: 100,
            vanna_exp: 0,
            charm_exp: 0,
            delta_exp: 0,
            vega_exp: 0,
          },
          {
            strike: 500,
            expiry: "2026-09-11",
            dte: 1,
            option_type: "put",
            contract_symbol: "SPY260911P00500000",
            oi: 4000,
            volume: null, // missing Alpaca volume coverage must not be coerced to 0 or dilute OI ratio
            oi_date: "2026-09-09",
            mid_price: 2.3,
            iv: 0.19,
            delta: -0.48,
            gamma: 0.04,
            theta: -0.2,
            vega: 0.1,
            rho: -0.01,
            vanna: 0,
            charm: 0,
            gex_spotgamma: -100,
            gex_raw: -100,
            vanna_exp: 0,
            charm_exp: 0,
            delta_exp: 0,
            vega_exp: 0,
          },
          {
            strike: 490,
            expiry: "2026-09-11",
            dte: 1,
            option_type: "put",
            contract_symbol: "SPY260911P00490000",
            oi: 1000,
            volume: 2000,
            oi_date: "2026-09-09",
            mid_price: 0.8,
            iv: 0.22,
            delta: -0.2,
            gamma: 0.02,
            theta: -0.1,
            vega: 0.05,
            rho: -0.01,
            vanna: 0,
            charm: 0,
            gex_spotgamma: -50,
            gex_raw: -50,
            vanna_exp: 0,
            charm_exp: 0,
            delta_exp: 0,
            vega_exp: 0,
          },
        ],
      },
      "7": {
        dte_bucket: 7,
        expiry_dates: ["2026-09-17"],
        n_strikes: 2,
        total_oi_calls: 2000,
        total_oi_puts: 0,
        pcr_oi: 0,
        net_gex_spotgamma: 400,
        net_gex_raw: 400,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 400,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 505,
        gamma_flip: 500,
        largest_gex_strike: 510,
        largest_gex_value: 400,
        strikes: [
          {
            strike: 510,
            expiry: "2026-09-17",
            dte: 7,
            option_type: "call",
            contract_symbol: "SPY260917C00510000",
            oi: 2000,
            volume: 1000,
            oi_date: "2026-09-09",
            mid_price: 1.5,
            iv: 0.17,
            delta: 0.3,
            gamma: 0.02,
            theta: -0.08,
            vega: 0.12,
            rho: 0.01,
            vanna: 0,
            charm: 0,
            gex_spotgamma: 200,
            gex_raw: 200,
            vanna_exp: 0,
            charm_exp: 0,
            delta_exp: 0,
            vega_exp: 0,
          },
          {
            strike: 550,
            expiry: "2026-09-17",
            dte: 7,
            option_type: "call",
            contract_symbol: "SPY260917C00550000",
            oi: 0,
            volume: 250,
            oi_date: "2026-09-09",
            mid_price: 0.2,
            iv: 0.2,
            delta: 0.05,
            gamma: 0.01,
            theta: -0.02,
            vega: 0.03,
            rho: 0,
            vanna: 0,
            charm: 0,
            gex_spotgamma: 20,
            gex_raw: 20,
            vanna_exp: 0,
            charm_exp: 0,
            delta_exp: 0,
            vega_exp: 0,
          },
        ],
      },
    },
  };
}

test("buildVolumeOiReport computes Alpaca Vol/OI aggregates and protects against null coverage distortion", () => {
  const report = buildVolumeOiReport(makeSnapshot(), {
    expiry: "all",
    rangePct: "all",
    side: "all",
    minVolume: 0,
    minVolOi: 0,
    hotThreshold: 1.5,
  });

  assert.equal(report.hasAlpacaSource, true);
  assert.equal(report.volumeDate, "2026-09-10");
  assert.equal(report.totalEligibleContracts, 5);
  assert.equal(report.contractsWithVolume, 4);
  assert.equal(report.missingVolumeCount, 1);

  // Totals: calls 1500+1000+250 = 2750, puts 2000 -> total 4750
  assert.equal(report.totalCallVolume, 2750);
  assert.equal(report.totalPutVolume, 2000);
  assert.equal(report.totalVolume, 4750);

  // Covered OI only (500 + 2000 + 0 calls = 2500; 1000 puts -> 3500, NOT distorted by null-vol 4000 OI put)
  assert.equal(report.totalCallOI, 2500);
  assert.equal(report.totalPutOI, 1000);
  assert.equal(report.totalOI, 3500);
  assert.ok(Math.abs(report.overallVolOi - 4750 / 3500) < 1e-9);
  assert.ok(Math.abs(report.pcVolumeRatio - 2000 / 2750) < 1e-9);

  // Strike 500 should only reflect covered Call (vol 1500 / oi 500 = 3.0x)
  const s500 = report.byStrike.find((s) => s.strike === 500);
  assert.ok(s500);
  assert.equal(s500.totalVolume, 1500);
  assert.equal(s500.totalOI, 500);
  assert.equal(s500.volOiRatio, 3);

  // Zero-OI contract yields null ratio without NaN/Infinity
  const zeroOi = report.contracts.find((c) => c.contractSymbol === "SPY260917C00550000");
  assert.ok(zeroOi);
  assert.equal(zeroOi.volOiRatio, null);

  // Contracts default sort by Vol/OI descending: 3.0x (500C) -> 2.0x (490P) -> 0.5x (510C) -> null (550C)
  assert.deepEqual(
    report.contracts.map((c) => c.contractSymbol),
    [
      "SPY260911C00500000",
      "SPY260911P00490000",
      "SPY260917C00510000",
      "SPY260917C00550000",
    ],
  );
  assert.equal(report.hotContractsCount, 2); // 3.0x and 2.0x >= 1.5x
});

test("buildVolumeOiReport filters by expiry, range, side, minVolume, and minVolOi and serializes CSV", () => {
  const report = buildVolumeOiReport(makeSnapshot(), {
    expiry: "2026-09-11",
    rangePct: 5,
    side: "call",
    minVolume: 500,
    minVolOi: 1.5,
  });

  assert.equal(report.contracts.length, 1);
  assert.equal(report.contracts[0].contractSymbol, "SPY260911C00500000");

  const sortedByVol = sortVolOiContracts(
    buildVolumeOiReport(makeSnapshot(), {
      expiry: "all",
      rangePct: "all",
      side: "all",
      minVolume: 0,
      minVolOi: 0,
    }).contracts,
    "volume",
  );
  assert.equal(sortedByVol[0].contractSymbol, "SPY260911P00490000"); // 2000 vol

  const csv = volumeOiCsv(sortedByVol);
  const lines = csv.trim().split("\n");
  assert.equal(lines.length, 5);
  assert.ok(lines[0].startsWith("contract_symbol,expiry,dte,option_type,strike"));
  assert.ok(lines[1].includes("SPY260911P00490000,2026-09-11,1,PUT,490"));
});

