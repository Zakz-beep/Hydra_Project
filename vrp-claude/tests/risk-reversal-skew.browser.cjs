const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

const base = process.env.RR_TEST_URL || "http://127.0.0.1:3006";
const artifactDir =
  "C:\\Users\\Akbar Alviansyah\\.gemini\\antigravity\\brain\\6c3dddb8-838d-457c-9f76-d273039e1a76";

function makeSkewFixture() {
  const spot = 600.0;
  const quoteTs = "2026-12-14T15:30:00Z";
  // Strikes spanning ~5Δ Put to ~5Δ Call
  const ladder = [
    { strike: 540, putDelta: -0.07, callDelta: 0.93, moneyness: -0.10 },
    { strike: 555, putDelta: -0.11, callDelta: 0.89, moneyness: -0.075 },
    { strike: 565, putDelta: -0.18, callDelta: 0.82, moneyness: -0.058 },
    { strike: 575, putDelta: -0.25, callDelta: 0.75, moneyness: -0.042 },
    { strike: 585, putDelta: -0.34, callDelta: 0.66, moneyness: -0.025 },
    { strike: 595, putDelta: -0.45, callDelta: 0.55, moneyness: -0.008 },
    { strike: 600, putDelta: -0.50, callDelta: 0.50, moneyness: 0.0 },
    { strike: 605, putDelta: -0.55, callDelta: 0.45, moneyness: 0.008 },
    { strike: 615, putDelta: -0.66, callDelta: 0.34, moneyness: 0.025 },
    { strike: 625, putDelta: -0.75, callDelta: 0.25, moneyness: 0.042 },
    { strike: 635, putDelta: -0.82, callDelta: 0.18, moneyness: 0.058 },
    { strike: 645, putDelta: -0.90, callDelta: 0.10, moneyness: 0.075 },
    { strike: 660, putDelta: -0.94, callDelta: 0.06, moneyness: 0.10 },
  ];

  const makeExpiryStrikes = (expiry, dte, baseAtmIv, putSkewBoost, wingCurve) => {
    const out = [];
    for (const row of ladder) {
      const m = row.moneyness;
      // Put-skewed volatility smile: higher on downside, modest convexity on upside tail
      const smileAdj = m < 0 ? -m * putSkewBoost * 10 + m * m * wingCurve : -m * 0.15 + m * m * wingCurve * 0.6;
      const ivPut = Number(Math.max(0.10, baseAtmIv + smileAdj).toFixed(4));
      const ivCall = Number(Math.max(0.10, baseAtmIv + smileAdj - 0.002).toFixed(4));
      const dist = Math.abs(m);
      const midCall = Number(Math.max(0.25, (spot - row.strike) * (row.strike < spot ? 1 : 0) + 8.5 * Math.exp(-dist * 14) * Math.sqrt(dte / 30)).toFixed(2));
      const midPut = Number(Math.max(0.25, (row.strike - spot) * (row.strike > spot ? 1 : 0) + 9.2 * Math.exp(-dist * 12) * Math.sqrt(dte / 30)).toFixed(2));

      out.push({
        strike: row.strike,
        expiry,
        dte,
        option_type: "call",
        contract_symbol: `SPY${expiry.replaceAll("-", "").slice(2)}C00${row.strike}000`,
        oi: Math.round(14000 * Math.exp(-dist * 8)),
        volume: Math.round(4500 * Math.exp(-dist * 8)),
        mid_price: midCall,
        quote_bid: Number((midCall * 0.96).toFixed(2)),
        quote_ask: Number((midCall * 1.04).toFixed(2)),
        quote_timestamp: quoteTs,
        iv: ivCall,
        delta: row.callDelta,
        gamma: 0.02,
        theta: -0.12,
        vega: 0.18,
        rho: 0.02,
        vanna: 0.1,
        charm: -0.04,
        gex_spotgamma: 1.5,
        gex_raw: 150,
        vanna_exp: 1000,
        charm_exp: -400,
        delta_exp: 2000,
        vega_exp: 1800,
      });

      out.push({
        strike: row.strike,
        expiry,
        dte,
        option_type: "put",
        contract_symbol: `SPY${expiry.replaceAll("-", "").slice(2)}P00${row.strike}000`,
        oi: Math.round(18000 * Math.exp(-dist * 7)),
        volume: Math.round(5200 * Math.exp(-dist * 7)),
        mid_price: midPut,
        quote_bid: Number((midPut * 0.96).toFixed(2)),
        quote_ask: Number((midPut * 1.04).toFixed(2)),
        quote_timestamp: quoteTs,
        iv: ivPut,
        delta: row.putDelta,
        gamma: 0.02,
        theta: -0.11,
        vega: 0.18,
        rho: -0.02,
        vanna: -0.1,
        charm: 0.04,
        gex_spotgamma: -1.8,
        gex_raw: -180,
        vanna_exp: -1000,
        charm_exp: 400,
        delta_exp: -2000,
        vega_exp: 1800,
      });
    }
    return out;
  };

  const c7 = makeExpiryStrikes("2026-12-21", 7, 0.205, 0.13, 3.8);
  const c21 = makeExpiryStrikes("2027-01-04", 21, 0.192, 0.11, 3.0);
  const c30 = makeExpiryStrikes("2027-01-13", 30, 0.186, 0.095, 2.6);
  const c60 = makeExpiryStrikes("2027-02-12", 60, 0.180, 0.075, 2.2);

  return {
    ticker: "SPY",
    timestamp: quoteTs,
    spot,
    data_source: "live",
    total_net_gex: 38.4,
    total_gross_gex: 295.0,
    total_net_vanna: 1400000,
    total_net_charm: -700000,
    total_net_dai: 3100000,
    total_net_vex: 1100000,
    gex_regime: "positive",
    gamma_flip: 593.5,
    signals: {
      gex_regime: "positive_gamma",
      gex_desc: "Dealers net long gamma above $593.50; intraday dips absorbed.",
      vanna_signal: "supportive_vanna",
      vanna_desc: "IV compression induces positive delta re-hedging.",
      charm_signal: "positive_charm_bid",
      charm_desc: "Time decay lifts dealer delta into close.",
      dai_bias: "balanced_long",
      dai_desc: "Moderate net dealer long delta exposure.",
      vex_signal: "moderate_vega",
      vex_desc: "Balanced vega inventory across expiries.",
      dgci: 35.0,
      dgci_desc: "Moderately positive dealer gamma cushioning volatility.",
    },
    provenance: {
      provider: "alpaca",
      feed: "indicative",
      symbol: "SPY",
      quote_newest: quoteTs,
      spot_basis: "last_trade",
      contract_count: c7.length + c21.length + c30.length + c60.length,
      snapshot_count: c7.length + c21.length + c30.length + c60.length,
      eligible_contracts: c7.length + c21.length + c30.length + c60.length,
      modeled_contracts: c7.length + c21.length + c30.length + c60.length,
      listed_expiries: ["2026-12-21", "2027-01-04", "2027-01-13", "2027-02-12"],
      oi_dates: ["2026-12-13"],
      volume_date: "2026-12-14",
    },
    by_expiry: {
      "7": {
        dte_bucket: 7,
        expiry_dates: ["2026-12-21"],
        n_strikes: c7.length,
        total_oi_calls: 85000,
        total_oi_puts: 110000,
        pcr_oi: 1.29,
        net_gex_spotgamma: 12.0,
        net_gex_raw: 1200,
        net_vanna: 400000,
        net_charm: -250000,
        net_dai: 900000,
        net_vex: 300000,
        gross_gex: 85.0,
        gross_vanna: 500000,
        gross_charm: 300000,
        gross_vex: 400000,
        max_pain: 600,
        gamma_flip: 594.0,
        largest_gex_strike: 600,
        largest_gex_value: 20.0,
        strikes: c7,
      },
      "21": {
        dte_bucket: 21,
        expiry_dates: ["2027-01-04"],
        n_strikes: c21.length,
        total_oi_calls: 72000,
        total_oi_puts: 92000,
        pcr_oi: 1.28,
        net_gex_spotgamma: 10.2,
        net_gex_raw: 1020,
        net_vanna: 350000,
        net_charm: -200000,
        net_dai: 800000,
        net_vex: 280000,
        gross_gex: 75.0,
        gross_vanna: 450000,
        gross_charm: 250000,
        gross_vex: 350000,
        max_pain: 600,
        gamma_flip: 593.5,
        largest_gex_strike: 600,
        largest_gex_value: 16.0,
        strikes: c21,
      },
      "30": {
        dte_bucket: 30,
        expiry_dates: ["2027-01-13"],
        n_strikes: c30.length,
        total_oi_calls: 95000,
        total_oi_puts: 115000,
        pcr_oi: 1.21,
        net_gex_spotgamma: 9.8,
        net_gex_raw: 980,
        net_vanna: 380000,
        net_charm: -150000,
        net_dai: 850000,
        net_vex: 320000,
        gross_gex: 80.0,
        gross_vanna: 480000,
        gross_charm: 220000,
        gross_vex: 380000,
        max_pain: 600,
        gamma_flip: 593.0,
        largest_gex_strike: 600,
        largest_gex_value: 18.0,
        strikes: c30,
      },
      "60": {
        dte_bucket: 60,
        expiry_dates: ["2027-02-12"],
        n_strikes: c60.length,
        total_oi_calls: 64000,
        total_oi_puts: 78000,
        pcr_oi: 1.22,
        net_gex_spotgamma: 6.4,
        net_gex_raw: 640,
        net_vanna: 270000,
        net_charm: -100000,
        net_dai: 550000,
        net_vex: 200000,
        gross_gex: 55.0,
        gross_vanna: 340000,
        gross_charm: 150000,
        gross_vex: 240000,
        max_pain: 600,
        gamma_flip: 592.0,
        largest_gex_strike: 600,
        largest_gex_value: 12.0,
        strikes: c60,
      },
    },
  };
}

function makeSkewHistoryMock() {
  const series = [
    { d: "2026-12-03T15:00:00Z", spot: 591, rr25: 3.8, rr10: 7.4, bf25: 0.72, atmIv: 17.2 },
    { d: "2026-12-04T15:00:00Z", spot: 593, rr25: 4.1, rr10: 8.1, bf25: 0.80, atmIv: 17.6 },
    { d: "2026-12-05T15:00:00Z", spot: 590, rr25: 4.6, rr10: 9.0, bf25: 0.92, atmIv: 18.4 },
    { d: "2026-12-08T15:00:00Z", spot: 595, rr25: 4.2, rr10: 8.3, bf25: 0.85, atmIv: 18.0 },
    { d: "2026-12-09T15:00:00Z", spot: 597, rr25: 3.9, rr10: 7.8, bf25: 0.75, atmIv: 17.5 },
    { d: "2026-12-10T15:00:00Z", spot: 594, rr25: 4.9, rr10: 9.8, bf25: 1.05, atmIv: 19.1 },
    { d: "2026-12-11T15:00:00Z", spot: 596, rr25: 5.2, rr10: 10.4, bf25: 1.12, atmIv: 19.4 },
    { d: "2026-12-12T15:00:00Z", spot: 598, rr25: 4.8, rr10: 9.5, bf25: 1.02, atmIv: 18.8 },
    { d: "2026-12-13T15:00:00Z", spot: 599, rr25: 4.7, rr10: 9.2, bf25: 0.98, atmIv: 18.7 },
    { d: "2026-12-14T10:00:00Z", spot: 600, rr25: 5.0, rr10: 9.9, bf25: 1.08, atmIv: 18.6 },
  ];
  return series.map((s, i) => ({
    id: i + 1,
    ticker: "SPY",
    spot: s.spot,
    benchmarkExpiry: "2027-01-13",
    benchmarkDte: 30,
    atmIv: s.atmIv,
    rr25: s.rr25,
    rr10: s.rr10,
    bf25: s.bf25,
    bf10: Number((s.bf25 * 2.1).toFixed(2)),
    normSkew25: Number((s.rr25 / s.atmIv).toFixed(4)),
    skewSlope: Number((s.rr25 * 0.65).toFixed(2)),
    skewRegime: s.rr25 >= 5 ? "STEEP_PUT_SKEW" : "NORMAL_PUT_SKEW",
    dataSource: "live",
    createdAt: s.d,
  }));
}

(async () => {
  const fixture = makeSkewFixture();
  const historyRows = makeSkewHistoryMock();
  let postCount = 0;

  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  const featureConsoleErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      // Ignore third-party WalletConnect/Reown origin allowlist and unmocked unrelated Neon/Greeks background pings
      if (!text.includes("reown.com") && !text.includes("Failed to load resource")) {
        featureConsoleErrors.push(text);
      }
    }
  });

  await page.route("**/api/greeks*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(fixture),
    });
  });

  await page.route("**/api/neon/skew*", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      postCount++;
      const payload = JSON.parse(req.postData() || "{}");
      const saved = {
        id: historyRows.length + postCount,
        ticker: payload.ticker || "SPY",
        spot: payload.spot || 600,
        benchmarkExpiry: payload.benchmarkExpiry || "2027-01-13",
        benchmarkDte: payload.benchmarkDte || 30,
        atmIv: payload.atmIv ?? 18.6,
        rr25: payload.rr25 ?? 5.0,
        rr10: payload.rr10 ?? 9.9,
        bf25: payload.bf25 ?? 1.0,
        bf10: payload.bf10 ?? 2.2,
        normSkew25: payload.normSkew25 ?? 0.27,
        skewSlope: payload.skewSlope ?? 3.1,
        skewRegime: payload.skewRegime || "STEEP_PUT_SKEW",
        dataSource: "live",
        createdAt: "2026-12-14T15:35:00Z",
      };
      historyRows.push(saved);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ success: true, record: saved }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ticker: "SPY",
        count: historyRows.length,
        history: historyRows,
        unavailable: false,
      }),
    });
  });

  await page.goto(`${base}/?view=gex&ticker=SPY`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });

  // 1. Verify Overview has 25Δ RR Skew row
  await page.getByText("25Δ RR Skew").waitFor({ timeout: 20000 });

  // 2. Click Risk Reversal Skew tab
  await page.getByRole("tab", { name: "Risk Reversal Skew" }).click();
  await page
    .getByText("25Δ & 10Δ Risk Reversal Skew & Butterfly Monitor")
    .waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);

  // Verify KPIs, Term Structure SVG & 4 expiry rows in matrix
  await page.getByText("Vol-Norm Skew (RR25/ATM)").waitFor({ timeout: 5000 });
  const termSvgBox = await page.locator("svg.recharts-surface").first().boundingBox();
  assert.ok(termSvgBox && termSvgBox.width > 200 && termSvgBox.height > 150, "Term Structure chart SVG rendered");
  const matrixRowsCount = await page.locator("table tbody tr").count();
  assert.equal(matrixRowsCount, 4, `Expected 4 expiry rows in skew matrix, got ${matrixRowsCount}`);

  // Screenshot 1: Desktop Term Structure & Matrix
  await page.screenshot({
    path: path.join(artifactDir, "risk-reversal-skew-desktop.png"),
    fullPage: true,
  });

  // 3. Switch to Delta Smile Inspector sub-tab
  await page.getByRole("tab", { name: "Delta Smile Inspector" }).click();
  await page.getByText("Constant-Delta Wing Pricing").waitFor({ timeout: 5000 });
  await page.waitForTimeout(450);
  const smileSvgBox = await page.locator("svg.recharts-surface").first().boundingBox();
  assert.ok(smileSvgBox && smileSvgBox.width > 200 && smileSvgBox.height > 150, "Delta Smile chart SVG rendered");
  await page.screenshot({
    path: path.join(artifactDir, "risk-reversal-skew-smile.png"),
    fullPage: true,
  });

  // 4. Switch to Historical Skew & Percentiles sub-tab + test Save to Neon
  await page.getByRole("tab", { name: "Historical Skew & Percentiles" }).click();
  await page.getByText("Neon Skew Percentiles").waitFor({ timeout: 5000 });
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Save to Neon" }).click();
  await page.getByText(/Saved 2027-01-13/i).waitFor({ timeout: 5000 });
  assert.equal(postCount, 1, "Expected 1 POST to /api/neon/skew");
  await page.waitForTimeout(300);
  await page.screenshot({
    path: path.join(artifactDir, "risk-reversal-skew-history.png"),
    fullPage: true,
  });

  // 5. Switch convention toggle Call - Put (FX) and verify sign flips negative
  await page.getByRole("tab", { name: "Term Structure (RR & BF)" }).click();
  await page.getByRole("button", { name: "Call − Put (FX)" }).click();
  await page.getByText("Inverted Call Skew · Upside Chasing").or(page.getByText(/-\d+\.\d+ pts/)).first().waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Put − Call (Equity)" }).click();
  await page.waitForTimeout(300);

  // 6. Mobile viewport check (390x844) + zero overflow + zero non-empty alerts
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(450);
  const overflow = await page.evaluate(() => {
    const panel = document.getElementById("greeks-panel");
    const offenders = Array.from(panel ? panel.querySelectorAll("*") : [])
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return (
          rect.width > 0 &&
          rect.right > (panel ? panel.getBoundingClientRect().right + 1 : 391) &&
          style.overflowX !== "auto" &&
          style.overflowX !== "scroll"
        );
      })
      .slice(0, 10)
      .map((el) => ({
        tag: el.tagName,
        id: el.id || null,
        cls: String(el.className).slice(0, 50),
        right: Math.round(el.getBoundingClientRect().right),
        width: Math.round(el.getBoundingClientRect().width),
        text: (el.innerText || "").replace(/\s+/g, " ").slice(0, 40),
      }));
    return {
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      panelScrollWidth: panel ? panel.scrollWidth : null,
      panelClientWidth: panel ? panel.clientWidth : null,
      offenders,
    };
  });
  console.log("Mobile layout diagnostics:", JSON.stringify(overflow));
  assert.ok(
    overflow.panelScrollWidth !== null && overflow.panelScrollWidth <= overflow.panelClientWidth + 2,
    `Horizontal overflow inside #greeks-panel: ${JSON.stringify(overflow)}`,
  );
  assert.ok(
    overflow.docScrollWidth <= overflow.innerWidth + 2,
    `Horizontal overflow detected on mobile: ${JSON.stringify(overflow)}`,
  );

  const nonEmptyAlerts = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[role="alert"]'))
      .map((el) => el.innerText.trim())
      .filter((t) => t.length > 0),
  );
  assert.equal(nonEmptyAlerts.length, 0, `Unexpected alerts: ${nonEmptyAlerts.join(" | ")}`);

  await page.screenshot({
    path: path.join(artifactDir, "risk-reversal-skew-mobile.png"),
    fullPage: true,
  });

  assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join(" | ")}`);
  assert.equal(featureConsoleErrors.length, 0, `Unexpected console errors: ${featureConsoleErrors.join(" | ")}`);
  console.log("Risk Reversal Skew Playwright verification PASSED cleanly!");
  await browser.close();
})();
