const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

const base = process.env.DG_TEST_URL || "http://127.0.0.1:3006";
const artifactDir = "C:\\Users\\Akbar Alviansyah\\.gemini\\antigravity\\brain\\6c3dddb8-838d-457c-9f76-d273039e1a76";

function makeFixture() {
  const spot = 595.5;
  const strikes = [575, 580, 585, 590, 595, 600, 605, 610, 615];
  const makeContractsForExpiry = (expiry, dte, scale) => {
    const out = [];
    for (const k of strikes) {
      const dist = Math.abs(k - spot) / spot;
      const gamma = Math.max(0.004, Number((0.035 * Math.exp(-dist * 18) * scale).toFixed(5)));
      const callOi = Math.round((k >= spot ? 18000 : 6000) * Math.exp(-dist * 10) * scale);
      const putOi = Math.round((k <= spot ? 22000 : 5000) * Math.exp(-dist * 10) * scale);
      const callVol = Math.round(callOi * 0.45);
      const putVol = Math.round(putOi * 0.55);

      out.push({
        strike: k,
        expiry,
        dte,
        option_type: "call",
        contract_symbol: `SPY${expiry.replaceAll("-", "").slice(2)}C00${k}000`,
        oi: callOi,
        volume: callVol,
        mid_price: Number(Math.max(0.45, (spot - k) * (k < spot ? 1 : 0) + 4.2 * Math.exp(-dist * 12)).toFixed(2)),
        iv: 0.165,
        delta: Number(Math.max(0.05, Math.min(0.95, 0.5 + (spot - k) / 30)).toFixed(4)),
        gamma,
        theta: -0.18,
        vega: 0.24,
        rho: 0.03,
        vanna: 0.12,
        charm: -0.05,
        gex_spotgamma: Number(((gamma * callOi * 100 * spot * spot) / 1e9).toFixed(6)),
        gex_raw: Number((gamma * callOi * 100).toFixed(4)),
        vanna_exp: Number((0.12 * callOi * 100).toFixed(2)),
        charm_exp: Number((-0.05 * callOi * 100).toFixed(2)),
        delta_exp: Number((0.5 * callOi * 100).toFixed(2)),
        vega_exp: Number((0.24 * callOi * 100).toFixed(2)),
      });

      out.push({
        strike: k,
        expiry,
        dte,
        option_type: "put",
        contract_symbol: `SPY${expiry.replaceAll("-", "").slice(2)}P00${k}000`,
        oi: putOi,
        volume: putVol,
        mid_price: Number(Math.max(0.45, (k - spot) * (k > spot ? 1 : 0) + 4.4 * Math.exp(-dist * 12)).toFixed(2)),
        iv: 0.182,
        delta: Number((-Math.max(0.05, Math.min(0.95, 0.5 + (k - spot) / 30))).toFixed(4)),
        gamma,
        theta: -0.17,
        vega: 0.24,
        rho: -0.03,
        vanna: -0.11,
        charm: 0.04,
        gex_spotgamma: Number(((-gamma * putOi * 100 * spot * spot) / 1e9).toFixed(6)),
        gex_raw: Number((-gamma * putOi * 100).toFixed(4)),
        vanna_exp: Number((-0.11 * putOi * 100).toFixed(2)),
        charm_exp: Number((0.04 * putOi * 100).toFixed(2)),
        delta_exp: Number((-0.4 * putOi * 100).toFixed(2)),
        vega_exp: Number((0.24 * putOi * 100).toFixed(2)),
      });
    }
    return out;
  };

  const c0 = makeContractsForExpiry("2026-12-14", 0, 1.15);
  const c1 = makeContractsForExpiry("2026-12-15", 1, 0.95);
  const c7 = makeContractsForExpiry("2026-12-21", 7, 0.80);

  return {
    ticker: "SPY",
    timestamp: "2026-12-14T15:30:00Z",
    spot,
    data_source: "live",
    total_net_gex: 42.5,
    total_gross_gex: 310.2,
    total_net_vanna: 1850000,
    total_net_charm: -920000,
    total_net_dai: 4200000,
    total_net_vex: 1200000,
    gex_regime: "positive",
    gamma_flip: 591.2,
    signals: {
      gex_regime: "positive_gamma",
      gex_desc: "Dealers net long gamma above $591.20; intraday dips absorbed.",
      vanna_signal: "supportive_vanna",
      vanna_desc: "IV compression induces positive delta re-hedging.",
      charm_signal: "positive_charm_bid",
      charm_desc: "Time decay lifts dealer delta into close.",
      dai_bias: "balanced_long",
      dai_desc: "Moderate net dealer long delta exposure.",
      vex_signal: "moderate_vega",
      vex_desc: "Balanced vega inventory across front weeklies.",
      dgci: 38.4,
      dgci_desc: "Moderately positive dealer gamma cushioning volatility.",
    },
    provenance: {
      provider: "alpaca",
      feed: "indicative",
      symbol: "SPY",
      spot_basis: "last_trade",
      contract_count: 54,
      snapshot_count: 54,
      eligible_contracts: 54,
      modeled_contracts: 54,
      listed_expiries: ["2026-12-14", "2026-12-15", "2026-12-21"],
      oi_dates: ["2026-12-13"],
      volume_date: "2026-12-14",
      volume_covered: 54,
    },
    by_expiry: {
      "0": {
        dte_bucket: 0,
        expiry_dates: ["2026-12-14"],
        n_strikes: c0.length,
        total_oi_calls: 120000,
        total_oi_puts: 135000,
        pcr_oi: 1.125,
        net_gex_spotgamma: 18.0,
        net_gex_raw: 1800,
        net_vanna: 700000,
        net_charm: -400000,
        net_dai: 1500000,
        net_vex: 400000,
        gross_gex: 130.0,
        gross_vanna: 1000000,
        gross_charm: 500000,
        gross_vex: 600000,
        max_pain: 595,
        gamma_flip: 591.5,
        largest_gex_strike: 600,
        largest_gex_value: 25.0,
        strikes: c0,
      },
      "1": {
        dte_bucket: 1,
        expiry_dates: ["2026-12-15"],
        n_strikes: c1.length,
        total_oi_calls: 95000,
        total_oi_puts: 110000,
        pcr_oi: 1.158,
        net_gex_spotgamma: 14.5,
        net_gex_raw: 1450,
        net_vanna: 650000,
        net_charm: -320000,
        net_dai: 1400000,
        net_vex: 400000,
        gross_gex: 100.0,
        gross_vanna: 900000,
        gross_charm: 400000,
        gross_vex: 500000,
        max_pain: 595,
        gamma_flip: 591.0,
        largest_gex_strike: 600,
        largest_gex_value: 19.0,
        strikes: c1,
      },
      "7": {
        dte_bucket: 7,
        expiry_dates: ["2026-12-21"],
        n_strikes: c7.length,
        total_oi_calls: 80000,
        total_oi_puts: 90000,
        pcr_oi: 1.125,
        net_gex_spotgamma: 10.0,
        net_gex_raw: 1000,
        net_vanna: 500000,
        net_charm: -200000,
        net_dai: 1300000,
        net_vex: 400000,
        gross_gex: 80.2,
        gross_vanna: 700000,
        gross_charm: 300000,
        gross_vex: 400000,
        max_pain: 595,
        gamma_flip: 590.5,
        largest_gex_strike: 600,
        largest_gex_value: 15.0,
        strikes: c7,
      },
    },
  };
}

(async () => {
  const fixture = makeFixture();
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.route("**/api/greeks*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(fixture),
    });
  });

  await page.goto(`${base}/?view=gex&ticker=SPY`, { waitUntil: "domcontentloaded", timeout: 30000 });

  // Wait for Overview & test Dollar Γ toggle in Exposure by strike
  await page.getByRole("button", { name: "Dollar Γ", exact: true }).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Dollar Γ", exact: true }).click();
  await page.getByText("USD / $1 spot move").waitFor({ timeout: 5000 });

  // Switch to dedicated Dollar Gamma tab
  await page.getByRole("tab", { name: "Dollar Gamma" }).click();
  await page.getByText("Dollar Gamma Exposure ($Γ) & Convexity Ladder").waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);

  // Verify KPI cards and controls work
  await page.getByText("Net Dollar Gamma").waitFor({ timeout: 5000 });
  await page.screenshot({ path: path.join(artifactDir, "dollar-gamma-desktop.png"), fullPage: true });

  // Switch basis to $Γ / $1 Move
  await page.getByRole("button", { name: "$Γ / $1 Move" }).click();
  await page.getByText(/USD per \$1 spot move/i).waitFor({ timeout: 5000 });

  // Switch to By Expiry view
  await page.getByRole("tab", { name: "By Expiry" }).click();
  await page.getByText("Gross Share").waitFor({ timeout: 5000 });

  // Switch to Spot Move Ladder view & capture screenshot
  await page.getByRole("tab", { name: "Spot Move Ladder" }).click();
  await page.getByText("Est. Delta Hedge Flow").waitFor({ timeout: 5000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(artifactDir, "dollar-gamma-scenarios.png"), fullPage: true });

  // Return to By Strike and capture mobile screenshot
  await page.getByRole("tab", { name: "By Strike" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(artifactDir, "dollar-gamma-mobile.png"), fullPage: true });

  assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join(" | ")}`);
  console.log("Dollar Gamma Playwright visual verification PASSED with 0 page errors!");
  await browser.close();
})();
