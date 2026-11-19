const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

// Register ts transpiler for CommonJS node:test runner
require.extensions[".ts"] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename,
  );

// Load environment variables from .env.local
const envFile = fs.readFileSync(".env.local", "utf8");
for (const line of envFile.split("\n")) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const match = trimmed.match(/^([^=]+)=(.*)$/);
  if (match) {
    const key = match[1].trim();
    let val = match[2].trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    process.env[key] = val;
  }
}

const {
  getNeonDbHealth,
  insertGreeksSnapshot,
  insertOptionsChainBatch,
  insertGexSnapshot,
  getLatestGreeksSnapshot,
  getGexHistory,
  getHistoricalDates,
  getHistoricalSnapshots,
  getSnapshotById,
  compareSnapshots,
} = require("../app/lib/db/neon.ts");

test("Neon DB: health check connects to Postgres and returns table statistics", async () => {
  const health = await getNeonDbHealth();
  assert.equal(health.status, "connected");
  assert.equal(health.database, "neondb");
  assert.ok(health.latencyMs > 0);
  assert.ok(typeof health.tables.options_greeks_snapshots === "number");
  assert.ok(typeof health.tables.options_inventory === "number");
  assert.ok(typeof health.tables.options_chain_snapshots === "number");
  assert.ok(typeof health.tables.options_gex_snapshots === "number");
});

test("Neon DB: inserts and retrieves real-time options greeks, inventory, and chain snapshots", async () => {
  const testTicker = "TEST_SPY_" + Date.now();
  const testSpot = 595.50;

  // 1. Insert Greeks & Inventory snapshot
  const { id: snapshotId } = await insertGreeksSnapshot({
    ticker: testTicker,
    spot: testSpot,
    dataSource: "live_test",
    totalNetGex: 1250000.5,
    totalNetVanna: -450000.2,
    totalNetCharm: 85000.0,
    totalNetDai: 32000.0,
    totalNetVex: 15000.0,
    totalGrossGex: 2800000.0,
    gexRegime: "positive_gamma",
    gammaFlip: 590.0,
    signals: { regime: "POSITIVE_GAMMA", vannaBias: "CALL_DOMINANT" },
    expiryInventory: [
      {
        dteBucket: 0,
        expiryDates: ["2026-11-14"],
        nStrikes: 42,
        totalOiCalls: 120000,
        totalOiPuts: 95000,
        pcrOi: 0.79,
        netGex: 850000.0,
        netVanna: -220000.0,
        netCharm: 45000.0,
        maxPain: 594.0,
        gammaFlip: 589.5,
      },
      {
        dteBucket: 7,
        expiryDates: ["2026-11-21"],
        nStrikes: 68,
        totalOiCalls: 210000,
        totalOiPuts: 180000,
        pcrOi: 0.85,
        netGex: 400000.5,
        maxPain: 592.0,
      },
    ],
  });

  assert.ok(snapshotId > 0, "snapshotId must be a positive integer");

  // 2. Insert Options Chain batch
  const chainResult = await insertOptionsChainBatch(snapshotId, testTicker, [
    {
      dteBucket: 0,
      strike: 595.0,
      callOi: 15000,
      putOi: 12000,
      callVol: 45000,
      putVol: 38000,
      callIv: 0.165,
      putIv: 0.172,
      netGex: 120000.0,
      vanna: -32000.0,
      charm: 5400.0,
    },
    {
      dteBucket: 0,
      strike: 600.0,
      callOi: 25000,
      putOi: 8000,
      callVol: 65000,
      putVol: 15000,
      callIv: 0.158,
      putIv: 0.185,
      netGex: 280000.0,
      vanna: -58000.0,
      charm: 8200.0,
    },
  ]);

  assert.equal(chainResult.count, 2);

  // 3. Insert real-time GEX snapshot
  const gexResult = await insertGexSnapshot({
    ticker: testTicker,
    spot: testSpot,
    gexRegime: "positive_gamma",
    gammaFlip: 590.0,
    callGex: 1800000.0,
    putGex: -550000.0,
    netGex: 1250000.0,
    majorPosStrike: 600.0,
    majorNegStrike: 585.0,
    topStrikes: [
      { strike: 600.0, netGex: 280000.0, callGex: 290000.0, putGex: -10000.0 },
      { strike: 595.0, netGex: 120000.0, callGex: 150000.0, putGex: -30000.0 },
    ],
  });

  assert.ok(gexResult.id > 0);

  // 4. Retrieve latest snapshot and verify
  const latest = await getLatestGreeksSnapshot(testTicker);
  assert.ok(latest !== null, "latest snapshot should exist");
  assert.equal(latest.ticker, testTicker);
  assert.equal(latest.spot, testSpot);
  assert.equal(latest.gex_regime, "positive_gamma");
  assert.equal(latest.inventory.length, 2, "must retrieve 2 inventory buckets");
  assert.equal(latest.inventory[0].dte_bucket, 0);
  assert.equal(latest.inventory[0].pcr_oi, 0.79);
  assert.equal(latest.inventory[1].dte_bucket, 7);

  // 5. Retrieve GEX history
  const gexHistory = await getGexHistory(testTicker, 10);
  assert.ok(gexHistory.length >= 1);
  assert.equal(gexHistory[0].ticker, testTicker);
  assert.equal(gexHistory[0].major_pos_strike, 600.0);

  // 6. Test historical dates calendar lookup
  const dates = await getHistoricalDates(testTicker);
  assert.ok(dates.length >= 1);
  const todayStr = new Date().toISOString().slice(0, 10);
  assert.ok(dates.some((d) => d.date_str === todayStr));

  // 7. Test historical snapshots range query
  const rangeSnaps = await getHistoricalSnapshots(testTicker, todayStr, todayStr);
  assert.ok(rangeSnaps.length >= 1);
  assert.equal(rangeSnaps[0].ticker, testTicker);

  // 8. Test getSnapshotById (with inventory and strike chain)
  const detail = await getSnapshotById(snapshotId);
  assert.ok(detail !== null);
  assert.equal(detail.ticker, testTicker);
  assert.equal(detail.inventory.length, 2);
  assert.equal(detail.chain.length, 2);
  assert.equal(detail.chain[0].strike, 595.0);
  assert.equal(detail.chain[1].strike, 600.0);

  // 9. Insert second snapshot for comparison
  const { id: snapshotIdB } = await insertGreeksSnapshot({
    ticker: testTicker,
    spot: 602.0,
    totalNetGex: 1850000.0,
    totalNetVanna: -390000.0,
    totalNetCharm: 92000.0,
    gexRegime: "positive_gamma",
    gammaFlip: 593.0,
  });

  const comparison = await compareSnapshots(snapshotId, snapshotIdB);
  assert.ok(comparison !== null);
  assert.equal(comparison.diff.spotChange, 6.5);
  assert.equal(comparison.diff.netGexChange, 599999.5);
  assert.equal(comparison.diff.gexRegimeShift, false);
});

