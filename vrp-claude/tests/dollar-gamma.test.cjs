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
  buildDollarGammaReport,
  computeSpotMoveImpact,
  computeVannaIvShockImpact,
  sortDollarGammaContracts,
  dollarGammaCsv,
} = require("../app/lib/dollarGamma.ts");

function makeSnapshot() {
  const call100 = {
    strike: 100,
    expiry: "2026-12-15",
    dte: 1,
    option_type: "call",
    contract_symbol: "SPY261215C00100000",
    oi: 50,
    volume: 20,
    mid_price: 2.0,
    iv: 0.2,
    delta: 0.55,
    gamma: 0.04,
    theta: -0.1,
    vega: 0.1,
    rho: 0.01,
    vanna: 0,
    charm: 0,
    gex_spotgamma: 2.0,
    gex_raw: 200,
    vanna_exp: 0,
    charm_exp: 0,
    delta_exp: 0,
    vega_exp: 0,
  };
  const put95 = {
    strike: 95,
    expiry: "2026-12-15",
    dte: 1,
    option_type: "put",
    contract_symbol: "SPY261215P00095000",
    oi: 100,
    volume: null,
    mid_price: 1.0,
    iv: 0.25,
    delta: -0.35,
    gamma: 0.03,
    theta: -0.08,
    vega: 0.08,
    rho: -0.01,
    vanna: 0,
    charm: 0,
    gex_spotgamma: -3.0,
    gex_raw: -300,
    vanna_exp: 0,
    charm_exp: 0,
    delta_exp: 0,
    vega_exp: 0,
  };
  const call105 = {
    strike: 105,
    expiry: "2026-12-22",
    dte: 8,
    option_type: "call",
    contract_symbol: "SPY261222C00105000",
    oi: 40,
    volume: 10,
    mid_price: 1.5,
    iv: 0.18,
    delta: 0.30,
    gamma: 0.02,
    theta: -0.05,
    vega: 0.09,
    rho: 0.01,
    vanna: 0,
    charm: 0,
    gex_spotgamma: 0.8,
    gex_raw: 80,
    vanna_exp: 0,
    charm_exp: 0,
    delta_exp: 0,
    vega_exp: 0,
  };

  return {
    ticker: "SPY",
    timestamp: "2026-12-14T15:00:00Z",
    spot: 200,
    data_source: "live",
    total_net_gex: -0.2,
    total_net_vanna: 0,
    total_net_charm: 0,
    total_net_dai: 0,
    total_net_vex: 0,
    total_gross_gex: 5.8,
    gex_regime: "negative",
    gamma_flip: 97.5,
    signals: {
      gex_regime: "negative",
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
      "1": {
        dte_bucket: 1,
        expiry_dates: ["2026-12-15"],
        n_strikes: 2,
        total_oi_calls: 50,
        total_oi_puts: 100,
        pcr_oi: 2.0,
        net_gex_spotgamma: -1.0,
        net_gex_raw: -100,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 5.0,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 100,
        gamma_flip: 97.5,
        largest_gex_strike: 95,
        largest_gex_value: -3.0,
        strikes: [call100, put95],
      },
      // Duplicate call100 in bucket "7" to verify deduplication
      "7": {
        dte_bucket: 7,
        expiry_dates: ["2026-12-15", "2026-12-22"],
        n_strikes: 2,
        total_oi_calls: 90,
        total_oi_puts: 0,
        pcr_oi: 0,
        net_gex_spotgamma: 2.8,
        net_gex_raw: 280,
        net_vanna: 0,
        net_charm: 0,
        net_dai: 0,
        net_vex: 0,
        gross_gex: 2.8,
        gross_vanna: 0,
        gross_charm: 0,
        gross_vex: 0,
        max_pain: 105,
        gamma_flip: null,
        largest_gex_strike: 100,
        largest_gex_value: 2.0,
        strikes: [call100, call105],
      },
    },
  };
}

const baseFilters = {
  basis: "1pct",
  signMode: "dealer",
  weightMode: "oi",
  expiry: "all",
  rangePct: "all",
  side: "all",
  minOi: 0,
};

test("Dollar Gamma computes exact 1pct, 1dollar, and pnl_1pct values with deduplication", () => {
  const snap = makeSnapshot();
  const rep1Pct = buildDollarGammaReport(snap, baseFilters);

  // Spot = 200, multiplier = 100
  // 1pct factor = 100 * 200^2 * 0.01 = 40,000 * gamma per contract
  //   call100: +0.04 * 40,000 * 50  = +80,000
  //   put95:   -0.03 * 40,000 * 100 = -120,000
  //   call105: +0.02 * 40,000 * 40  = +32,000
  //   Net 1pct = -8,000; Gross 1pct = 232,000
  // 1dollar factor = 100 * 200 = 20,000 * gamma per contract
  //   Net 1dollar = -4,000; Gross 1dollar = 116,000
  // pnl_1pct = 0.5 * 1pct * 0.01 = 0.5 * 1pct per 1% move -> wait: 0.5 * gamma * 100 * (2)^2 = 200 * gamma per ct
  //   call100: +400, put95: -600, call105: +160 => Net = -40, Gross = 1,160
  assert.equal(rep1Pct.totalEligibleContracts, 3);
  assert.equal(rep1Pct.filteredContractsCount, 3);
  assert.equal(rep1Pct.netDollarGamma, -8000);
  assert.equal(rep1Pct.grossDollarGamma, 232000);
  assert.equal(rep1Pct.callDollarGamma, 112000);
  assert.equal(rep1Pct.putDollarGamma, -120000);
  assert.equal(rep1Pct.netDollarGamma1Dollar, -4000);
  assert.equal(rep1Pct.netCashGammaPnl1Pct, -40);
  assert.equal(rep1Pct.peakCallWall, 100);
  assert.equal(rep1Pct.peakPutWall, 95);
  assert.equal(rep1Pct.gammaFlipStrike, 98); // linear crossing between (95, -120000) and (100, +80000) => 95 + 120/200*5 = 98
  assert.ok(Math.abs(rep1Pct.zeroToOneDteSharePct - (200000 / 232000) * 100) < 1e-6);

  const rep1Dollar = buildDollarGammaReport(snap, { ...baseFilters, basis: "1dollar" });
  assert.equal(rep1Dollar.netDollarGamma, -4000);
  assert.equal(rep1Dollar.grossDollarGamma, 116000);

  const repPnl = buildDollarGammaReport(snap, { ...baseFilters, basis: "pnl_1pct" });
  assert.equal(repPnl.netDollarGamma, -40);
  assert.equal(repPnl.grossDollarGamma, 1160);
});

test("Gross sign mode flips all puts positive and omits gamma flip crossing", () => {
  const snap = makeSnapshot();
  const rep = buildDollarGammaReport(snap, { ...baseFilters, signMode: "gross" });
  assert.equal(rep.netDollarGamma, 232000);
  assert.equal(rep.grossDollarGamma, 232000);
  assert.equal(rep.putDollarGamma, 120000);
  assert.equal(rep.gammaFlipStrike, null);
});

test("Volume weight mode excludes null-volume puts honestly and computes volume coverage", () => {
  const snap = makeSnapshot();
  const rep = buildDollarGammaReport(snap, { ...baseFilters, weightMode: "volume" });
  // Only call100 (vol=20, 1pct/ct=1600 => 32,000) and call105 (vol=10, 1pct/ct=800 => 8,000)
  assert.equal(rep.contractsWithVolume, 2);
  assert.equal(rep.filteredContractsCount, 2);
  assert.equal(rep.netDollarGamma, 40000);
});

test("Spot move impact, contract sorting, and CSV escaping work accurately", () => {
  const impact = computeSpotMoveImpact(200, -8000, -40, 2);
  assert.equal(impact.targetSpot, 204);
  assert.equal(impact.hedgeFlowUsd, -16000);
  assert.equal(impact.convexityPnlUsd, -160);

  const snap = makeSnapshot();
  const rep = buildDollarGammaReport(snap, baseFilters);
  const byEff = sortDollarGammaContracts(rep.contracts, "gammaPerDollarPremium");
  // put95: perContract1Pct = 1200, mid = 1.0 * 100 = 100 => 12.0x
  // call100: perContract1Pct = 1600, mid = 2.0 * 100 = 200 => 8.0x
  assert.equal(byEff[0].strike, 95);
  assert.equal(byEff[0].gammaPerDollarPremium, 12.0);

  const csv = dollarGammaCsv({ ...snap, ticker: "=HYPERLINK(\"bad\")" }, byEff);
  assert.ok(csv.includes("'=HYPERLINK("));
  assert.ok(csv.includes("per_contract_dollar_gamma_1pct"));
  assert.ok(csv.includes("dollar_vanna_1v"));
});

test("Dollar Vanna computes exact per-vol-pt notional, Vanna Flip crossing, and IV shock flow", () => {
  const snap = makeSnapshot();
  // Spot = 200. Per contract $V = vanna * 0.01 * 100 * 200 = vanna * 200
  // Assign realistic vanna crossing 0 between strike 95 and 100:
  // put95 (oi=100, sign=-1): vanna = 0.25 => +1 * -1 * 0.25 * 200 * 100 = -5,000
  // call100 (oi=50, sign=+1): vanna = 0.30 => +1 * 0.30 * 200 * 50 = +3,000
  // call105 (oi=40, sign=+1): vanna = 0.15 => +1 * 0.15 * 200 * 40 = +1,200
  snap.by_expiry["1"].strikes[0].vanna = 0.30;
  snap.by_expiry["1"].strikes[1].vanna = 0.25;
  snap.by_expiry["7"].strikes[0].vanna = 0.30;
  snap.by_expiry["7"].strikes[1].vanna = 0.15;

  const rep = buildDollarGammaReport(snap, baseFilters);
  assert.equal(rep.netDollarVanna, -800);
  assert.equal(rep.grossDollarVanna, 9200);
  assert.equal(rep.callDollarVanna, 4200);
  assert.equal(rep.putDollarVanna, -5000);
  assert.equal(rep.peakVannaCallWall, 100);
  assert.equal(rep.peakVannaPutWall, 95);
  assert.equal(rep.peakNetVannaStrike, 95);

  // Vanna flip linear zero crossing between (95, -5000) and (100, +3000):
  // 95 + (5000 / 8000) * 5 = 95 + 3.125 = 98.125
  assert.ok(Math.abs(rep.vannaFlipStrike - 98.125) < 1e-6);

  // IV shock of -2 vol pts with +5000 net $Vanna => optionDeltaChange = -10,000, dealerBuyFlow = +10,000
  const ivShock = computeVannaIvShockImpact(5000, -2);
  assert.equal(ivShock.optionDeltaChangeUsd, -10000);
  assert.equal(ivShock.dealerHedgeFlowUsd, 10000);

  // Gross mode forces all puts positive & omits vannaFlipStrike
  const grossRep = buildDollarGammaReport(snap, { ...baseFilters, signMode: "gross" });
  assert.equal(grossRep.netDollarVanna, 9200);
  assert.equal(grossRep.vannaFlipStrike, null);

  // Sort by absDollarVanna & perContractDollarVanna
  const byAbsVanna = sortDollarGammaContracts(rep.contracts, "absDollarVanna");
  assert.equal(byAbsVanna[0].strike, 95); // |-5000| > 3000 > 1200
  const byPerCtVanna = sortDollarGammaContracts(rep.contracts, "perContractDollarVanna");
  assert.equal(byPerCtVanna[0].strike, 100); // |0.3*200|=60 > |0.25*200|=50
});

test("Vanna Flip returns null when net Dollar Vanna never crosses zero", () => {
  const snap = makeSnapshot();
  // All strikes negative/positive same sign => no crossing
  snap.by_expiry["1"].strikes[0].vanna = 0.2; // +
  snap.by_expiry["1"].strikes[1].vanna = -0.2; // put sign=-1 => -(-0.2) = +
  snap.by_expiry["7"].strikes[0].vanna = 0.2;
  snap.by_expiry["7"].strikes[1].vanna = 0.2;
  const rep = buildDollarGammaReport(snap, baseFilters);
  assert.equal(rep.vannaFlipStrike, null);
});
