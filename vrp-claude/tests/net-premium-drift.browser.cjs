const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

const base = process.env.NPD_TEST_URL || "http://127.0.0.1:3006";
const artifactDir =
  "C:\\Users\\Akbar Alviansyah\\.gemini\\antigravity\\brain\\6c3dddb8-838d-457c-9f76-d273039e1a76";

function makeSnapshotFixture() {
  const spot = 600.25;
  const quoteTs = "2026-12-18T15:30:00Z";
  const strikes = [585, 590, 595, 600, 605, 610, 615, 620];

  const makeExp = (expiry, dte, callBoost, putBoost) => {
    const out = [];
    for (const k of strikes) {
      const dist = Math.abs(k - spot) / spot;
      const callVol = Math.round((k >= spot ? 16000 : 4500) * Math.exp(-dist * 12) * callBoost);
      const putVol = Math.round((k <= spot ? 12000 : 3200) * Math.exp(-dist * 12) * putBoost);
      const callOi = Math.round(callVol * (k === 605 ? 0.55 : 1.3));
      const putOi = Math.round(putVol * 1.4);
      const callMid = Number(Math.max(0.45, (spot - k) * (k < spot ? 1 : 0) + 5.2 * Math.exp(-dist * 14)).toFixed(2));
      const putMid = Number(Math.max(0.45, (k - spot) * (k > spot ? 1 : 0) + 4.8 * Math.exp(-dist * 14)).toFixed(2));

      out.push({
        strike: k,
        expiry,
        dte,
        option_type: "call",
        contract_symbol: `SPY${expiry.replaceAll("-", "").slice(2)}C00${k}000`,
        oi: callOi,
        volume: callVol,
        mid_price: callMid,
        iv: 0.175,
        delta: Number(Math.max(0.08, Math.min(0.92, 0.5 + (spot - k) / 28)).toFixed(4)),
        gamma: 0.028,
        theta: -0.15,
        vega: 0.2,
        rho: 0.02,
        vanna: 0.12,
        charm: -0.04,
        gex_spotgamma: 2.2,
        gex_raw: 220,
        vanna_exp: 1200,
        charm_exp: -400,
        delta_exp: 3000,
        vega_exp: 1500,
      });

      out.push({
        strike: k,
        expiry,
        dte,
        option_type: "put",
        contract_symbol: `SPY${expiry.replaceAll("-", "").slice(2)}P00${k}000`,
        oi: putOi,
        volume: putVol,
        mid_price: putMid,
        iv: 0.192,
        delta: Number((-Math.max(0.08, Math.min(0.92, 0.5 + (k - spot) / 28))).toFixed(4)),
        gamma: 0.026,
        theta: -0.14,
        vega: 0.2,
        rho: -0.02,
        vanna: -0.11,
        charm: 0.04,
        gex_spotgamma: -1.8,
        gex_raw: -180,
        vanna_exp: -1100,
        charm_exp: 400,
        delta_exp: -2500,
        vega_exp: 1400,
      });
    }
    return out;
  };

  const c0 = makeExp("2026-12-18", 0, 1.35, 0.85);
  const c7 = makeExp("2026-12-25", 7, 1.15, 0.9);
  const c21 = makeExp("2027-01-08", 21, 0.95, 0.8);

  return {
    ticker: "SPY",
    timestamp: quoteTs,
    spot,
    data_source: "live",
    total_net_gex: 34.2,
    total_gross_gex: 240.0,
    total_net_vanna: 1100000,
    total_net_charm: -500000,
    total_net_dai: 2200000,
    total_net_vex: 950000,
    gex_regime: "positive",
    gamma_flip: 596.5,
    signals: {
      gex_regime: "positive_gamma",
      gex_desc: "Dealers net long gamma above $596.50.",
      vanna_signal: "supportive_vanna",
      vanna_desc: "Supportive vanna tailwind.",
      charm_signal: "positive_charm_bid",
      charm_desc: "Positive charm bid.",
      dai_bias: "balanced_long",
      dai_desc: "Moderate net dealer long delta.",
      vex_signal: "moderate_vega",
      vex_desc: "Balanced vega.",
      dgci: 31.2,
      dgci_desc: "Constructive gamma profile.",
    },
    provenance: {
      provider: "alpaca",
      feed: "indicative",
      symbol: "SPY",
      spot_basis: "last_trade",
      contract_count: c0.length + c7.length + c21.length,
      snapshot_count: c0.length + c7.length + c21.length,
      eligible_contracts: c0.length + c7.length + c21.length,
      modeled_contracts: c0.length + c7.length + c21.length,
      listed_expiries: ["2026-12-18", "2026-12-25", "2027-01-08"],
      oi_dates: ["2026-12-17"],
      volume_date: "2026-12-18",
      volume_covered: c0.length + c7.length + c21.length,
    },
    by_expiry: {
      "0": {
        dte_bucket: 0,
        expiry_dates: ["2026-12-18"],
        n_strikes: c0.length,
        total_oi_calls: 95000,
        total_oi_puts: 78000,
        pcr_oi: 0.82,
        net_gex_spotgamma: 16.0,
        net_gex_raw: 1600,
        net_vanna: 500000,
        net_charm: -200000,
        net_dai: 1000000,
        net_vex: 350000,
        gross_gex: 95.0,
        gross_vanna: 600000,
        gross_charm: 250000,
        gross_vex: 400000,
        max_pain: 600,
        gamma_flip: 596.5,
        largest_gex_strike: 605,
        largest_gex_value: 20.0,
        strikes: c0,
      },
      "7": {
        dte_bucket: 7,
        expiry_dates: ["2026-12-25"],
        n_strikes: c7.length,
        total_oi_calls: 80000,
        total_oi_puts: 68000,
        pcr_oi: 0.85,
        net_gex_spotgamma: 11.2,
        net_gex_raw: 1120,
        net_vanna: 350000,
        net_charm: -180000,
        net_dai: 750000,
        net_vex: 320000,
        gross_gex: 80.0,
        gross_vanna: 450000,
        gross_charm: 200000,
        gross_vex: 350000,
        max_pain: 600,
        gamma_flip: 596.0,
        largest_gex_strike: 605,
        largest_gex_value: 15.0,
        strikes: c7,
      },
      "21": {
        dte_bucket: 21,
        expiry_dates: ["2027-01-08"],
        n_strikes: c21.length,
        total_oi_calls: 65000,
        total_oi_puts: 54000,
        pcr_oi: 0.83,
        net_gex_spotgamma: 7.0,
        net_gex_raw: 700,
        net_vanna: 250000,
        net_charm: -120000,
        net_dai: 450000,
        net_vex: 280000,
        gross_gex: 65.0,
        gross_vanna: 320000,
        gross_charm: 150000,
        gross_vex: 250000,
        max_pain: 600,
        gamma_flip: 595.5,
        largest_gex_strike: 605,
        largest_gex_value: 10.0,
        strikes: c21,
      },
    },
  };
}

function makeIntradayDriftFixture() {
  const times = [
    "09:30", "09:45", "10:00", "10:15", "10:30", "10:45",
    "11:00", "11:15", "11:30", "11:45", "12:00", "12:15",
    "12:30", "12:45", "13:00", "13:15", "13:30", "13:45",
    "14:00", "14:15", "14:30",
  ];
  let callDrift = 0;
  let putDrift = 0;
  let rawDiff = 0;
  let spot = 597.8;

  const series = times.map((time_label, idx) => {
    const barCall = (1800000 + idx * 140000);
    const barPut = (1100000 + Math.sin(idx * 0.5) * 200000);
    callDrift += barCall * (idx >= 2 ? 0.65 : 0.3);
    putDrift += barPut * (idx >= 4 ? -0.45 : 0.25);
    rawDiff += barCall - barPut;
    spot = Number((spot + (idx % 3 === 0 ? 0.22 : 0.08)).toFixed(2));
    return {
      timestamp: `2026-12-18T${time_label}:00-05:00`,
      time_label,
      spot,
      bar_call_premium: Math.round(barCall),
      bar_put_premium: Math.round(barPut),
      bar_volume: 12000 + idx * 400,
      net_call_drift: Math.round(callDrift),
      net_put_drift: Math.round(putDrift),
      net_directional_drift: Math.round(callDrift - putDrift),
      raw_call_put_drift: Math.round(rawDiff),
    };
  });

  return {
    ticker: "SPY",
    available: true,
    timeframe: "15Min",
    expiry: "all",
    session_date: "2026-12-18",
    tracked_calls: 24,
    tracked_puts: 24,
    coverage_pct: 94.2,
    series,
    reason: null,
    basis_note: "Top 48 active contracts (94.2% of chain notional, 15Min Alpaca bars).",
  };
}

(async () => {
  const snapFixture = makeSnapshotFixture();
  const driftFixture = makeIntradayDriftFixture();

  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  const featureConsoleErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (!text.includes("reown.com") && !text.includes("Failed to load resource")) {
        featureConsoleErrors.push(text);
      }
    }
  });

  await page.route("**/api/greeks/net-premium-drift*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(driftFixture),
    });
  });

  await page.route("**/api/greeks*", async (route) => {
    const url = route.request().url();
    if (url.includes("net-premium-drift")) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(snapFixture),
    });
  });

  await page.goto(`${base}/?view=gex&ticker=SPY`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });

  // 1. Verify Overview has Net Prem Flow row
  await page.getByText("Net Prem Flow").waitFor({ timeout: 20000 });

  // 2. Switch to Net Premium Drift tab
  await page.getByRole("tab", { name: "Net Premium Drift" }).click();
  await page.getByText("Net Premium Drift (Call vs Put Flow)").waitFor({ timeout: 10000 });
  await page.waitForTimeout(450);

  // Verify KPIs & Intraday Session Drift chart SVG rendered
  await page.getByText("Net Call − Put Prem").waitFor({ timeout: 5000 });
  await page.getByText("94.2% notional coverage").waitFor({ timeout: 5000 });
  const svgBox = await page.locator("svg.recharts-surface").first().boundingBox();
  assert.ok(svgBox && svgBox.width > 200 && svgBox.height > 150, "Intraday Net Premium Drift chart rendered");

  // Capture Screenshot 1: Intraday Session Drift Desktop
  await page.screenshot({
    path: path.join(artifactDir, "net-premium-drift-desktop.png"),
    fullPage: true,
  });

  // 3. Toggle Panduan & Istilah & Raw Call - Put Flow
  await page.getByRole("button", { name: /Panduan & Istilah/i }).click();
  await page.getByText("Net Call & Put Drift (Kumulatif Sesi)").waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Raw Call − Put Flow" }).click();
  await page.getByText("Cumulative Call − Put ($)").waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: /Panduan & Istilah/i }).click();

  // 4. Switch to By Strike Balance & By Expiry Flow + capture By Strike screenshot
  await page.getByRole("tab", { name: "By Strike Balance" }).click();
  await page.getByText("Premium Magnets").waitFor({ timeout: 5000 });
  await page.waitForTimeout(300);
  await page.screenshot({
    path: path.join(artifactDir, "net-premium-drift-strikes.png"),
    fullPage: true,
  });

  await page.getByRole("tab", { name: "By Expiry Flow" }).click();
  await page.getByText("Opening %").waitFor({ timeout: 5000 });

  // 5. Return to Intraday Session Drift and check mobile 390x844 overflow
  await page.getByRole("tab", { name: "Intraday Session Drift" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(450);

  const mobileDiag = await page.evaluate(() => {
    const panel = document.getElementById("greeks-panel");
    return {
      panelScrollWidth: panel ? panel.scrollWidth : null,
      panelClientWidth: panel ? panel.clientWidth : null,
    };
  });
  assert.ok(
    mobileDiag.panelScrollWidth !== null && mobileDiag.panelScrollWidth <= mobileDiag.panelClientWidth + 2,
    `Horizontal overflow inside #greeks-panel: ${JSON.stringify(mobileDiag)}`,
  );

  const nonEmptyAlerts = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[role="alert"]'))
      .map((el) => el.innerText.trim())
      .filter((t) => t.length > 0),
  );
  assert.equal(nonEmptyAlerts.length, 0, `Unexpected alerts: ${nonEmptyAlerts.join(" | ")}`);

  await page.screenshot({
    path: path.join(artifactDir, "net-premium-drift-mobile.png"),
    fullPage: true,
  });

  assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join(" | ")}`);
  assert.equal(featureConsoleErrors.length, 0, `Unexpected console errors: ${featureConsoleErrors.join(" | ")}`);
  console.log("Net Premium Drift Playwright visual verification PASSED cleanly!");
  await browser.close();
})();
