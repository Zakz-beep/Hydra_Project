const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

const base = process.env.VAY_TEST_URL || "http://127.0.0.1:3006";
const artifactDir =
  "C:\\Users\\Akbar Alviansyah\\.gemini\\antigravity\\brain\\6c3dddb8-838d-457c-9f76-d273039e1a76";

function makeVaySnapshot() {
  const spot = 600.0;
  const quoteTs = "2026-12-25T15:30:00Z";
  const ladder = [
    { strike: 550, side: "put", delta: -0.10, iv: 0.255, mid: 1.65, theta: -0.08, vega: 0.22 },
    { strike: 565, side: "put", delta: -0.18, iv: 0.232, mid: 2.85, theta: -0.12, vega: 0.28 },
    { strike: 575, side: "put", delta: -0.25, iv: 0.215, mid: 4.10, theta: -0.15, vega: 0.34 },
    { strike: 585, side: "put", delta: -0.34, iv: 0.198, mid: 6.10, theta: -0.18, vega: 0.39 },
    { strike: 595, side: "put", delta: -0.44, iv: 0.186, mid: 8.80, theta: -0.21, vega: 0.42 },
    { strike: 605, side: "call", delta: 0.44, iv: 0.175, mid: 8.20, theta: -0.20, vega: 0.41 },
    { strike: 615, side: "call", delta: 0.33, iv: 0.168, mid: 5.05, theta: -0.16, vega: 0.36 },
    { strike: 625, side: "call", delta: 0.25, iv: 0.162, mid: 3.15, theta: -0.13, vega: 0.30 },
    { strike: 635, side: "call", delta: 0.17, iv: 0.158, mid: 1.85, theta: -0.09, vega: 0.24 },
    { strike: 650, side: "call", delta: 0.10, iv: 0.155, mid: 0.90, theta: -0.05, vega: 0.16 },
  ];

  const makeExp = (expiry, dte, scale) =>
    ladder.map((item) => {
      const mid = Number((item.mid * scale).toFixed(2));
      const iv = Number((item.iv * (dte <= 7 ? 1.08 : dte >= 45 ? 0.95 : 1.0)).toFixed(4));
      return {
        strike: item.strike,
        expiry,
        dte,
        option_type: item.side,
        contract_symbol: `SPY${expiry.replaceAll("-", "").slice(2)}${item.side === "call" ? "C" : "P"}00${item.strike}000`,
        oi: 12000,
        volume: 3500,
        mid_price: mid,
        quote_bid: Number((mid * 0.96).toFixed(2)),
        quote_ask: Number((mid * 1.04).toFixed(2)),
        quote_timestamp: quoteTs,
        iv,
        delta: item.delta,
        gamma: 0.02,
        theta: Number((item.theta * (dte <= 7 ? 1.6 : dte >= 45 ? 0.72 : 1.0)).toFixed(4)),
        vega: Number((item.vega * Math.sqrt(dte / 30)).toFixed(4)),
        rho: 0.02,
        vanna: 0.1,
        charm: -0.04,
        gex_spotgamma: item.side === "call" ? 1.8 : -2.1,
        gex_raw: item.side === "call" ? 180 : -210,
        vanna_exp: 1000,
        charm_exp: -400,
        delta_exp: 2000,
        vega_exp: 1500,
      };
    });

  const c7 = makeExp("2027-01-01", 7, 0.56);
  const c21 = makeExp("2027-01-15", 21, 0.88);
  const c30 = makeExp("2027-01-24", 30, 1.05);
  const c45 = makeExp("2027-02-08", 45, 1.24);

  return {
    ticker: "SPY",
    timestamp: quoteTs,
    spot,
    data_source: "live",
    total_net_gex: 24.5,
    total_gross_gex: 220.0,
    total_net_vanna: 950000,
    total_net_charm: -420000,
    total_net_dai: 1800000,
    total_net_vex: 850000,
    gex_regime: "positive",
    gamma_flip: 594.0,
    signals: {
      gex_regime: "positive_gamma",
      gex_desc: "Dealers net long gamma above $594.",
      vanna_signal: "supportive_vanna",
      vanna_desc: "Supportive vanna.",
      charm_signal: "positive_charm_bid",
      charm_desc: "Positive charm.",
      dai_bias: "balanced_long",
      dai_desc: "Balanced delta.",
      vex_signal: "moderate_vega",
      vex_desc: "Moderate vega.",
      dgci: 29.0,
      dgci_desc: "Constructive gamma.",
    },
    provenance: {
      provider: "alpaca",
      feed: "indicative",
      symbol: "SPY",
      quote_newest: quoteTs,
      risk_free_rate: 0.045,
      spot_basis: "last_trade",
      contract_count: 40,
      snapshot_count: 40,
      eligible_contracts: 40,
      modeled_contracts: 40,
      listed_expiries: ["2027-01-01", "2027-01-15", "2027-01-24", "2027-02-08"],
      oi_dates: ["2026-12-24"],
      volume_date: "2026-12-25",
    },
    by_expiry: {
      "7": {
        dte_bucket: 7, expiry_dates: ["2027-01-01"], n_strikes: c7.length,
        total_oi_calls: 60000, total_oi_puts: 60000, pcr_oi: 1.0,
        net_gex_spotgamma: 8, net_gex_raw: 800, net_vanna: 250000, net_charm: -120000, net_dai: 500000, net_vex: 200000,
        gross_gex: 60, gross_vanna: 300000, gross_charm: 150000, gross_vex: 250000, max_pain: 600, gamma_flip: 595,
        largest_gex_strike: 605, largest_gex_value: 15, strikes: c7,
      },
      "21": {
        dte_bucket: 21, expiry_dates: ["2027-01-15"], n_strikes: c21.length,
        total_oi_calls: 60000, total_oi_puts: 60000, pcr_oi: 1.0,
        net_gex_spotgamma: 6, net_gex_raw: 600, net_vanna: 230000, net_charm: -100000, net_dai: 450000, net_vex: 210000,
        gross_gex: 55, gross_vanna: 280000, gross_charm: 130000, gross_vex: 220000, max_pain: 600, gamma_flip: 594,
        largest_gex_strike: 605, largest_gex_value: 13, strikes: c21,
      },
      "30": {
        dte_bucket: 30, expiry_dates: ["2027-01-24"], n_strikes: c30.length,
        total_oi_calls: 60000, total_oi_puts: 60000, pcr_oi: 1.0,
        net_gex_spotgamma: 5.5, net_gex_raw: 550, net_vanna: 240000, net_charm: -100000, net_dai: 450000, net_vex: 220000,
        gross_gex: 55, gross_vanna: 290000, gross_charm: 120000, gross_vex: 230000, max_pain: 600, gamma_flip: 593.5,
        largest_gex_strike: 605, largest_gex_value: 12, strikes: c30,
      },
      "45": {
        dte_bucket: 45, expiry_dates: ["2027-02-08"], n_strikes: c45.length,
        total_oi_calls: 60000, total_oi_puts: 60000, pcr_oi: 1.0,
        net_gex_spotgamma: 5, net_gex_raw: 500, net_vanna: 230000, net_charm: -100000, net_dai: 400000, net_vex: 220000,
        gross_gex: 50, gross_vanna: 270000, gross_charm: 110000, gross_vex: 210000, max_pain: 600, gamma_flip: 593,
        largest_gex_strike: 605, largest_gex_value: 11, strikes: c45,
      },
    },
  };
}

function makeYahooMock() {
  const ts = [];
  const closes = [];
  let px = 575;
  const start = Math.floor(Date.parse("2026-09-01T20:00:00Z") / 1000);
  for (let i = 0; i < 80; i++) {
    ts.push(start + i * 86400);
    // ~13% annualized realized vol (lower than ~18% ATM IV => positive VRP!)
    const ret = (i % 2 === 0 ? 1 : -1) * 0.0082 + 0.0004;
    px = Number((px * Math.exp(ret)).toFixed(2));
    closes.push(px);
  }
  return {
    chart: {
      result: [
        {
          timestamp: ts,
          indicators: { adjclose: [{ adjclose: closes }], quote: [{ close: closes }] },
        },
      ],
    },
  };
}

(async () => {
  const snap = makeVaySnapshot();
  const yahoo = makeYahooMock();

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

  await page.route("**/api/greeks*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(snap),
    });
  });

  await page.route("**/api/yahoo*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(yahoo),
    });
  });

  await page.goto(`${base}/?view=gex&ticker=SPY`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });

  // 1. Verify Overview shows 25Δ Strangle VAY
  await page.getByText("25Δ Strangle VAY").waitFor({ timeout: 20000 });

  // 2. Click Vol-Adj Yield tab
  await page.getByRole("tab", { name: "Vol-Adj Yield" }).click();
  await page.getByText("Volatility-Adjusted Yield (VAY & VRP Scanner)").waitFor({ timeout: 10000 });
  await page.waitForTimeout(550);

  // Verify KPI cards, VRP loaded, and scatter chart SVG rendered
  await page.getByText("Median VAY (Yield / IV)").waitFor({ timeout: 5000 });
  await page.getByText("Top VAY Picks").waitFor({ timeout: 5000 });
  const svgBox = await page.locator("svg.recharts-surface").first().boundingBox();
  assert.ok(svgBox && svgBox.width > 200 && svgBox.height > 150, "Yield vs Risk scatter SVG rendered");

  await page.screenshot({
    path: path.join(artifactDir, "vay-desktop.png"),
    fullPage: true,
  });

  // 3. Switch to By Expiry Sweet Spot
  await page.getByRole("tab", { name: "By Expiry Sweet Spot" }).click();
  await page.getByText("25Δ Put VAY").waitFor({ timeout: 5000 });
  await page.waitForTimeout(350);
  await page.screenshot({
    path: path.join(artifactDir, "vay-expiry.png"),
    fullPage: true,
  });

  // 4. Switch to By Strike Curve + toggle Panduan & Istilah
  await page.getByRole("tab", { name: "By Strike Curve" }).click();
  await page.getByText(/Expiry focus:/i).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: /Panduan & Istilah/i }).click();
  await page.getByRole("paragraph").filter({ hasText: "VAY Ratio (Yield / IV)" }).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: /Panduan & Istilah/i }).click();

  // 5. Return to Scatter and verify mobile 390x844 layout has zero overflow in #greeks-panel
  await page.getByRole("tab", { name: "Yield vs Risk (Scatter)" }).click();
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
    path: path.join(artifactDir, "vay-mobile.png"),
    fullPage: true,
  });

  assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join(" | ")}`);
  assert.equal(featureConsoleErrors.length, 0, `Unexpected console errors: ${featureConsoleErrors.join(" | ")}`);
  console.log("Volatility-Adjusted Yield Playwright visual verification PASSED cleanly!");
  await browser.close();
})();
