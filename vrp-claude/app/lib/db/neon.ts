import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED;
  if (!url) {
    throw new Error(
      "Neon DATABASE_URL is not configured in process.env. Check .env.local"
    );
  }
  return url;
}

let cachedSql: NeonQueryFunction<false, false> | null = null;

export function getNeonSql(): NeonQueryFunction<false, false> {
  if (!cachedSql) {
    cachedSql = neon(getDatabaseUrl());
  }
  return cachedSql;
}

// ── Types ──────────────────────────────────────────────────────────

export interface GreeksSnapshotInsert {
  ticker: string;
  spot: number;
  dataSource?: string;
  totalNetGex: number;
  totalNetVanna: number;
  totalNetCharm: number;
  totalNetDai?: number;
  totalNetVex?: number;
  totalGrossGex?: number;
  gexRegime?: string;
  gammaFlip?: number | null;
  signals?: Record<string, unknown>;
  provenance?: Record<string, unknown>;
  expiryInventory?: OptionsInventoryInsert[];
}

export interface OptionsInventoryInsert {
  dteBucket: number;
  expiryDates?: string[];
  nStrikes?: number;
  totalOiCalls?: number;
  totalOiPuts?: number;
  pcrOi?: number;
  netGex?: number;
  netVanna?: number;
  netCharm?: number;
  netDai?: number;
  netVex?: number;
  grossGex?: number;
  grossVanna?: number;
  grossCharm?: number;
  grossVex?: number;
  maxPain?: number | null;
  gammaFlip?: number | null;
  largestGexStrike?: number | null;
  largestGexValue?: number | null;
}

export interface OptionsChainItemInsert {
  dteBucket: number;
  strike: number;
  callOi?: number;
  putOi?: number;
  callVol?: number;
  putVol?: number;
  callIv?: number | null;
  putIv?: number | null;
  netGex?: number;
  vanna?: number;
  charm?: number;
}

export interface GexSnapshotInsert {
  ticker: string;
  spot: number;
  gexRegime: string;
  gammaFlip?: number | null;
  callGex?: number;
  putGex?: number;
  netGex?: number;
  majorPosStrike?: number | null;
  majorNegStrike?: number | null;
  topStrikes?: Array<{ strike: number; netGex: number; callGex: number; putGex: number }>;
}

// ── Database Operations ────────────────────────────────────────────

/**
 * Saves a full Greeks & Options Inventory snapshot into Neon DB.
 */
export async function insertGreeksSnapshot(data: GreeksSnapshotInsert): Promise<{ id: number }> {
  const sql = getNeonSql();
  const ticker = data.ticker.toUpperCase();
  const spot = Number(data.spot) || 0;
  const dataSource = data.dataSource || "live";
  const netGex = Number(data.totalNetGex) || 0;
  const netVanna = Number(data.totalNetVanna) || 0;
  const netCharm = Number(data.totalNetCharm) || 0;
  const netDai = Number(data.totalNetDai) || 0;
  const netVex = Number(data.totalNetVex) || 0;
  const grossGex = Number(data.totalGrossGex) || 0;
  const gexRegime = data.gexRegime || "neutral";
  const gammaFlip = data.gammaFlip !== undefined && data.gammaFlip !== null ? Number(data.gammaFlip) : null;
  const signalsJson = JSON.stringify(data.signals || {});
  const provenanceJson = JSON.stringify(data.provenance || {});

  const [inserted] = (await sql`
    INSERT INTO options_greeks_snapshots (
      ticker, spot, data_source, total_net_gex, total_net_vanna, total_net_charm,
      total_net_dai, total_net_vex, total_gross_gex, gex_regime, gamma_flip,
      signals_json, provenance_json
    ) VALUES (
      ${ticker}, ${spot}, ${dataSource}, ${netGex}, ${netVanna}, ${netCharm},
      ${netDai}, ${netVex}, ${grossGex}, ${gexRegime}, ${gammaFlip},
      ${signalsJson}::jsonb, ${provenanceJson}::jsonb
    )
    RETURNING id;
  `) as Array<{ id: number }>;

  const snapshotId = Number(inserted.id);

  if (data.expiryInventory && data.expiryInventory.length > 0) {
    for (const inv of data.expiryInventory) {
      await sql`
        INSERT INTO options_inventory (
          snapshot_id, ticker, dte_bucket, expiry_dates, n_strikes,
          total_oi_calls, total_oi_puts, pcr_oi, net_gex, net_vanna,
          net_charm, net_dai, net_vex, gross_gex, gross_vanna,
          gross_charm, gross_vex, max_pain, gamma_flip,
          largest_gex_strike, largest_gex_value
        ) VALUES (
          ${snapshotId}, ${ticker}, ${inv.dteBucket}, ${JSON.stringify(inv.expiryDates || [])}::jsonb,
          ${inv.nStrikes || 0}, ${inv.totalOiCalls || 0}, ${inv.totalOiPuts || 0}, ${inv.pcrOi || 0},
          ${inv.netGex || 0}, ${inv.netVanna || 0}, ${inv.netCharm || 0}, ${inv.netDai || 0},
          ${inv.netVex || 0}, ${inv.grossGex || 0}, ${inv.grossVanna || 0}, ${inv.grossCharm || 0},
          ${inv.grossVex || 0}, ${inv.maxPain ?? null}, ${inv.gammaFlip ?? null},
          ${inv.largestGexStrike ?? null}, ${inv.largestGexValue ?? null}
        );
      `;
    }
  }

  return { id: snapshotId };
}

/**
 * Saves a high-frequency GEX snapshot into Neon DB.
 */
export async function insertGexSnapshot(data: GexSnapshotInsert): Promise<{ id: number }> {
  const sql = getNeonSql();
  const ticker = data.ticker.toUpperCase();
  const spot = Number(data.spot) || 0;
  const gexRegime = data.gexRegime || "neutral";
  const gammaFlip = data.gammaFlip !== undefined && data.gammaFlip !== null ? Number(data.gammaFlip) : null;
  const callGex = Number(data.callGex) || 0;
  const putGex = Number(data.putGex) || 0;
  const netGex = Number(data.netGex) || 0;
  const majorPosStrike = data.majorPosStrike !== undefined && data.majorPosStrike !== null ? Number(data.majorPosStrike) : null;
  const majorNegStrike = data.majorNegStrike !== undefined && data.majorNegStrike !== null ? Number(data.majorNegStrike) : null;
  const topStrikesJson = JSON.stringify(data.topStrikes || []);

  const [inserted] = (await sql`
    INSERT INTO options_gex_snapshots (
      ticker, spot, gex_regime, gamma_flip, call_gex, put_gex,
      net_gex, major_pos_strike, major_neg_strike, top_strikes
    ) VALUES (
      ${ticker}, ${spot}, ${gexRegime}, ${gammaFlip}, ${callGex}, ${putGex},
      ${netGex}, ${majorPosStrike}, ${majorNegStrike}, ${topStrikesJson}::jsonb
    )
    RETURNING id;
  `) as Array<{ id: number }>;

  return { id: Number(inserted.id) };
}

/**
 * Batch saves options chain items for a snapshot.
 */
export async function insertOptionsChainBatch(
  snapshotId: number,
  ticker: string,
  items: OptionsChainItemInsert[]
): Promise<{ count: number }> {
  if (items.length === 0) return { count: 0 };
  const sql = getNeonSql();
  const t = ticker.toUpperCase();

  for (const it of items) {
    await sql`
      INSERT INTO options_chain_snapshots (
        snapshot_id, ticker, dte_bucket, strike, call_oi, put_oi,
        call_vol, put_vol, call_iv, put_iv, net_gex, vanna, charm
      ) VALUES (
        ${snapshotId}, ${t}, ${it.dteBucket}, ${it.strike}, ${it.callOi || 0}, ${it.putOi || 0},
        ${it.callVol || 0}, ${it.putVol || 0}, ${it.callIv ?? null}, ${it.putIv ?? null},
        ${it.netGex || 0}, ${it.vanna || 0}, ${it.charm || 0}
      );
    `;
  }

  return { count: items.length };
}

/**
 * Fetches the latest Greeks & Inventory snapshot for a ticker from Neon DB.
 */
export async function getLatestGreeksSnapshot(ticker: string) {
  const sql = getNeonSql();
  const t = ticker.toUpperCase();

  const snapshots = await sql`
    SELECT * FROM options_greeks_snapshots
    WHERE ticker = ${t}
    ORDER BY created_at DESC
    LIMIT 1;
  `;

  if (snapshots.length === 0) return null;
  const snap = snapshots[0];

  const inventory = await sql`
    SELECT * FROM options_inventory
    WHERE snapshot_id = ${snap.id}
    ORDER BY dte_bucket ASC;
  `;

  return {
    ...snap,
    inventory,
  };
}

/**
 * Fetches unique historical dates with captured snapshots count for a ticker.
 */
export async function getHistoricalDates(ticker: string) {
  const sql = getNeonSql();
  const t = ticker.toUpperCase();

  return (await sql`
    SELECT 
      TO_CHAR(created_at, 'YYYY-MM-DD') as date_str,
      COUNT(*)::int as count,
      MIN(created_at) as earliest_time,
      MAX(created_at) as latest_time,
      AVG(spot)::numeric(10,2)::float as avg_spot,
      AVG(total_net_gex)::numeric(16,2)::float as avg_net_gex
    FROM options_greeks_snapshots
    WHERE ticker = ${t}
    GROUP BY TO_CHAR(created_at, 'YYYY-MM-DD')
    ORDER BY date_str DESC;
  `) as Array<{
    date_str: string;
    count: number;
    earliest_time: string;
    latest_time: string;
    avg_spot: number;
    avg_net_gex: number;
  }>;
}

/**
 * Fetches list of historical snapshots for a ticker with optional date range filters.
 */
export async function getHistoricalSnapshots(
  ticker: string,
  startDate?: string | null,
  endDate?: string | null,
  limit = 100
) {
  const sql = getNeonSql();
  const t = ticker.toUpperCase();
  const lim = Math.max(1, Math.min(500, limit));

  if (startDate && endDate) {
    const startIso = `${startDate}T00:00:00Z`;
    const endIso = `${endDate}T23:59:59Z`;
    return sql`
      SELECT 
        id, ticker, spot, data_source, total_net_gex, total_net_vanna,
        total_net_charm, total_net_dai, total_net_vex, total_gross_gex,
        gex_regime, gamma_flip, signals_json, created_at
      FROM options_greeks_snapshots
      WHERE ticker = ${t}
        AND created_at >= ${startIso}::timestamptz
        AND created_at <= ${endIso}::timestamptz
      ORDER BY created_at DESC
      LIMIT ${lim};
    `;
  }

  if (startDate) {
    const startIso = `${startDate}T00:00:00Z`;
    const endIso = `${startDate}T23:59:59Z`;
    return sql`
      SELECT 
        id, ticker, spot, data_source, total_net_gex, total_net_vanna,
        total_net_charm, total_net_dai, total_net_vex, total_gross_gex,
        gex_regime, gamma_flip, signals_json, created_at
      FROM options_greeks_snapshots
      WHERE ticker = ${t}
        AND created_at >= ${startIso}::timestamptz
        AND created_at <= ${endIso}::timestamptz
      ORDER BY created_at DESC
      LIMIT ${lim};
    `;
  }

  return sql`
    SELECT 
      id, ticker, spot, data_source, total_net_gex, total_net_vanna,
      total_net_charm, total_net_dai, total_net_vex, total_gross_gex,
      gex_regime, gamma_flip, signals_json, created_at
    FROM options_greeks_snapshots
    WHERE ticker = ${t}
    ORDER BY created_at DESC
    LIMIT ${lim};
  `;
}

/**
 * Fetches complete snapshot detail (overview, inventory, chain) by snapshot ID.
 */
export async function getSnapshotById(snapshotId: number) {
  const sql = getNeonSql();

  const [snap] = (await sql`
    SELECT * FROM options_greeks_snapshots
    WHERE id = ${snapshotId}
    LIMIT 1;
  `) as Array<Record<string, any>>;

  if (!snap) return null;

  const inventory = await sql`
    SELECT * FROM options_inventory
    WHERE snapshot_id = ${snapshotId}
    ORDER BY dte_bucket ASC;
  `;

  const chain = await sql`
    SELECT * FROM options_chain_snapshots
    WHERE snapshot_id = ${snapshotId}
    ORDER BY strike ASC;
  `;

  return {
    ...snap,
    inventory,
    chain,
  } as Record<string, any>;
}

/**
 * Compares two snapshots by ID and returns differences in spot, GEX, regime, and DTE buckets.
 */
export async function compareSnapshots(snapshotIdA: number, snapshotIdB: number) {
  const [a, b] = (await Promise.all([
    getSnapshotById(snapshotIdA),
    getSnapshotById(snapshotIdB),
  ])) as [Record<string, any> | null, Record<string, any> | null];

  if (!a || !b) return null;

  const spotA = Number(a.spot) || 0;
  const spotB = Number(b.spot) || 0;
  const gexA = Number(a.total_net_gex) || 0;
  const gexB = Number(b.total_net_gex) || 0;

  return {
    snapshotA: a,
    snapshotB: b,
    diff: {
      spotChange: spotB - spotA,
      spotChangePct: spotA > 0 ? ((spotB - spotA) / spotA) * 100 : 0,
      netGexChange: gexB - gexA,
      gexRegimeShift: a.gex_regime !== b.gex_regime,
      fromRegime: a.gex_regime,
      toRegime: b.gex_regime,
      timeDiffMs: new Date(String(b.created_at)).getTime() - new Date(String(a.created_at)).getTime(),
    },
  };
}

/**
 * Fetches recent GEX history for a ticker from Neon DB.
 */
export async function getGexHistory(ticker: string, limit = 50) {
  const sql = getNeonSql();
  const t = ticker.toUpperCase();
  const lim = Math.max(1, Math.min(200, limit));

  return sql`
    SELECT * FROM options_gex_snapshots
    WHERE ticker = ${t}
    ORDER BY created_at DESC
    LIMIT ${lim};
  `;
}

/**
 * Diagnostic and connection check for Neon DB.
 */
export async function getNeonDbHealth() {
  const start = Date.now();
  const sql = getNeonSql();

  const [dbInfo] = (await sql`
    SELECT 
      current_database() as database,
      version() as version,
      now() as server_time;
  `) as Array<{ database: string; version: string; server_time: string }>;

  const [counts] = (await sql`
    SELECT
      (SELECT COUNT(*) FROM options_greeks_snapshots) as greeks_count,
      (SELECT COUNT(*) FROM options_inventory) as inventory_count,
      (SELECT COUNT(*) FROM options_chain_snapshots) as chain_count,
      (SELECT COUNT(*) FROM options_gex_snapshots) as gex_count;
  `) as Array<{
    greeks_count: string;
    inventory_count: string;
    chain_count: string;
    gex_count: string;
  }>;

  const latencyMs = Date.now() - start;

  return {
    status: "connected",
    latencyMs,
    database: dbInfo.database,
    version: dbInfo.version,
    serverTime: dbInfo.server_time,
    tables: {
      options_greeks_snapshots: Number(counts.greeks_count),
      options_inventory: Number(counts.inventory_count),
      options_chain_snapshots: Number(counts.chain_count),
      options_gex_snapshots: Number(counts.gex_count),
    },
  };
}

// ── Hyperliquid Alpha & Copy Trade Schema ──────────────────────────

export async function createHyperliquidTables() {
  const sql = getNeonSql();

  await sql`
    CREATE TABLE IF NOT EXISTS hl_tracked_wallets (
      id SERIAL PRIMARY KEY,
      address VARCHAR(66) NOT NULL UNIQUE,
      label VARCHAR(120) NOT NULL,
      notes TEXT,
      tags TEXT[],
      is_favorite BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS hl_copy_configs (
      id SERIAL PRIMARY KEY,
      leader_address VARCHAR(66) NOT NULL,
      name VARCHAR(120) NOT NULL,
      mode VARCHAR(20) DEFAULT 'paper',
      sizing_type VARCHAR(30) DEFAULT 'fixed_usd',
      sizing_value NUMERIC(14, 4) DEFAULT 100,
      max_position_usd NUMERIC(14, 2) DEFAULT 500,
      max_slippage_pct NUMERIC(6, 3) DEFAULT 0.3,
      allowed_coins TEXT[],
      blocked_coins TEXT[],
      direction_filter VARCHAR(20) DEFAULT 'all',
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS hl_copy_executions (
      id SERIAL PRIMARY KEY,
      config_id INTEGER,
      leader_address VARCHAR(66) NOT NULL,
      coin VARCHAR(30) NOT NULL,
      side VARCHAR(5) NOT NULL,
      leader_px NUMERIC(16, 6),
      executed_px NUMERIC(16, 6),
      size NUMERIC(16, 6),
      notional_usd NUMERIC(16, 2),
      slippage_pct NUMERIC(6, 3),
      status VARCHAR(30) NOT NULL,
      reason TEXT,
      is_simulated BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `;

  return { success: true };
}

export async function getTrackedWallets() {
  const sql = getNeonSql();
  try {
    return await sql`
      SELECT * FROM hl_tracked_wallets
      ORDER BY is_favorite DESC, updated_at DESC;
    `;
  } catch (err: any) {
    // If table doesn't exist yet, create it automatically
    if (err.message?.includes('does not exist')) {
      await createHyperliquidTables();
      return await sql`
        SELECT * FROM hl_tracked_wallets
        ORDER BY is_favorite DESC, updated_at DESC;
      `;
    }
    throw err;
  }
}

export async function saveTrackedWallet(wallet: {
  address: string;
  label: string;
  notes?: string;
  tags?: string[];
  isFavorite?: boolean;
}) {
  const sql = getNeonSql();
  const addr = wallet.address.toLowerCase().trim();
  const label = wallet.label.trim();
  const notes = wallet.notes || '';
  const tags = wallet.tags || [];
  const fav = Boolean(wallet.isFavorite);

  await createHyperliquidTables();

  const [row] = await sql`
    INSERT INTO hl_tracked_wallets (address, label, notes, tags, is_favorite, updated_at)
    VALUES (${addr}, ${label}, ${notes}, ${tags}, ${fav}, CURRENT_TIMESTAMP)
    ON CONFLICT (address) DO UPDATE SET
      label = EXCLUDED.label,
      notes = EXCLUDED.notes,
      tags = EXCLUDED.tags,
      is_favorite = EXCLUDED.is_favorite,
      updated_at = CURRENT_TIMESTAMP
    RETURNING *;
  `;
  return row;
}

export async function deleteTrackedWallet(address: string) {
  const sql = getNeonSql();
  const addr = address.toLowerCase().trim();
  return await sql`
    DELETE FROM hl_tracked_wallets WHERE address = ${addr};
  `;
}

export async function getCopyConfigs() {
  const sql = getNeonSql();
  try {
    return await sql`
      SELECT * FROM hl_copy_configs ORDER BY created_at DESC;
    `;
  } catch (err: any) {
    if (err.message?.includes('does not exist')) {
      await createHyperliquidTables();
      return await sql`SELECT * FROM hl_copy_configs ORDER BY created_at DESC;`;
    }
    throw err;
  }
}

export async function saveCopyConfig(config: {
  leaderAddress: string;
  name: string;
  mode?: string;
  sizingType?: string;
  sizingValue?: number;
  maxPositionUsd?: number;
  maxSlippagePct?: number;
  allowedCoins?: string[];
  blockedCoins?: string[];
  directionFilter?: string;
  isActive?: boolean;
}) {
  const sql = getNeonSql();
  await createHyperliquidTables();

  const [row] = await sql`
    INSERT INTO hl_copy_configs (
      leader_address, name, mode, sizing_type, sizing_value,
      max_position_usd, max_slippage_pct, allowed_coins, blocked_coins,
      direction_filter, is_active
    ) VALUES (
      ${config.leaderAddress.toLowerCase().trim()},
      ${config.name},
      ${config.mode || 'paper'},
      ${config.sizingType || 'fixed_usd'},
      ${config.sizingValue ?? 100},
      ${config.maxPositionUsd ?? 500},
      ${config.maxSlippagePct ?? 0.3},
      ${config.allowedCoins || []},
      ${config.blockedCoins || []},
      ${config.directionFilter || 'all'},
      ${config.isActive ?? true}
    ) RETURNING *;
  `;
  return row;
}

export async function logCopyExecution(log: {
  configId?: number;
  leaderAddress: string;
  coin: string;
  side: string;
  leaderPx?: number;
  executedPx?: number;
  size?: number;
  notionalUsd?: number;
  slippagePct?: number;
  status: string;
  reason?: string;
  isSimulated?: boolean;
}) {
  const sql = getNeonSql();
  await createHyperliquidTables();

  const [row] = await sql`
    INSERT INTO hl_copy_executions (
      config_id, leader_address, coin, side, leader_px, executed_px,
      size, notional_usd, slippage_pct, status, reason, is_simulated
    ) VALUES (
      ${log.configId || null},
      ${log.leaderAddress.toLowerCase().trim()},
      ${log.coin},
      ${log.side},
      ${log.leaderPx || null},
      ${log.executedPx || null},
      ${log.size || null},
      ${log.notionalUsd || null},
      ${log.slippagePct || null},
      ${log.status},
      ${log.reason || null},
      ${log.isSimulated ?? true}
    ) RETURNING *;
  `;
  return row;
}

export async function getCopyExecutionLogs(limit = 100) {
  const sql = getNeonSql();
  const lim = Math.max(1, Math.min(500, limit));
  try {
    return await sql`
      SELECT * FROM hl_copy_executions ORDER BY created_at DESC LIMIT ${lim};
    `;
  } catch (err: any) {
    if (err.message?.includes('does not exist')) {
      await createHyperliquidTables();
      return [];
    }
    throw err;
  }
}

// ── Risk Reversal Skew History ─────────────────────────────────────

export interface SkewSnapshotInsert {
  ticker: string;
  spot: number;
  benchmarkExpiry: string;
  benchmarkDte: number;
  atmIv?: number | null;
  rr25?: number | null;
  rr10?: number | null;
  bf25?: number | null;
  bf10?: number | null;
  normSkew25?: number | null;
  skewSlope?: number | null;
  skewRegime?: string;
  dataSource?: string;
}

export interface SkewHistoryRecord {
  id: number;
  ticker: string;
  spot: number;
  benchmarkExpiry: string;
  benchmarkDte: number;
  atmIv: number | null;
  rr25: number | null;
  rr10: number | null;
  bf25: number | null;
  bf10: number | null;
  normSkew25: number | null;
  skewSlope: number | null;
  skewRegime: string;
  dataSource: string;
  createdAt: string;
}

function mapSkewRow(row: any): SkewHistoryRecord {
  const numOrNull = (v: unknown) =>
    v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null;
  return {
    id: Number(row.id),
    ticker: String(row.ticker),
    spot: Number(row.spot),
    benchmarkExpiry: String(row.benchmark_expiry),
    benchmarkDte: Number(row.benchmark_dte),
    atmIv: numOrNull(row.atm_iv),
    rr25: numOrNull(row.rr25),
    rr10: numOrNull(row.rr10),
    bf25: numOrNull(row.bf25),
    bf10: numOrNull(row.bf10),
    normSkew25: numOrNull(row.norm_skew25),
    skewSlope: numOrNull(row.skew_slope),
    skewRegime: String(row.skew_regime || "UNAVAILABLE"),
    dataSource: String(row.data_source || "live"),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at || new Date().toISOString()),
  };
}

export async function ensureSkewHistoryTable() {
  const sql = getNeonSql();
  await sql`
    CREATE TABLE IF NOT EXISTS options_skew_history (
      id SERIAL PRIMARY KEY,
      ticker VARCHAR(24) NOT NULL,
      spot NUMERIC(16, 4) NOT NULL,
      benchmark_expiry VARCHAR(16) NOT NULL,
      benchmark_dte INTEGER NOT NULL,
      atm_iv NUMERIC(10, 4),
      rr25 NUMERIC(10, 4),
      rr10 NUMERIC(10, 4),
      bf25 NUMERIC(10, 4),
      bf10 NUMERIC(10, 4),
      norm_skew25 NUMERIC(10, 4),
      skew_slope NUMERIC(10, 4),
      skew_regime VARCHAR(32) NOT NULL DEFAULT 'UNAVAILABLE',
      data_source VARCHAR(32) NOT NULL DEFAULT 'live',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_options_skew_history_ticker_created
      ON options_skew_history (ticker, created_at DESC);
  `;
}

export async function insertSkewSnapshot(data: SkewSnapshotInsert): Promise<SkewHistoryRecord> {
  const sql = getNeonSql();
  await ensureSkewHistoryTable();
  const ticker = data.ticker.toUpperCase().trim();
  const spot = Number(data.spot) || 0;
  const benchmarkExpiry = String(data.benchmarkExpiry || "").slice(0, 16);
  const benchmarkDte = Math.max(0, Math.round(Number(data.benchmarkDte) || 0));
  const optNum = (v: number | null | undefined) =>
    v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : null;

  const [row] = await sql`
    INSERT INTO options_skew_history (
      ticker, spot, benchmark_expiry, benchmark_dte,
      atm_iv, rr25, rr10, bf25, bf10, norm_skew25, skew_slope,
      skew_regime, data_source
    ) VALUES (
      ${ticker}, ${spot}, ${benchmarkExpiry}, ${benchmarkDte},
      ${optNum(data.atmIv)}, ${optNum(data.rr25)}, ${optNum(data.rr10)},
      ${optNum(data.bf25)}, ${optNum(data.bf10)}, ${optNum(data.normSkew25)},
      ${optNum(data.skewSlope)},
      ${String(data.skewRegime || "UNAVAILABLE").slice(0, 32)},
      ${String(data.dataSource || "live").slice(0, 32)}
    )
    RETURNING *;
  `;
  return mapSkewRow(row);
}

export async function getSkewHistory(ticker: string, limit = 90): Promise<SkewHistoryRecord[]> {
  const sql = getNeonSql();
  const upper = ticker.toUpperCase().trim();
  const lim = Math.max(1, Math.min(365, Math.round(limit)));
  try {
    const rows = await sql`
      SELECT * FROM options_skew_history
      WHERE ticker = ${upper}
      ORDER BY created_at DESC
      LIMIT ${lim};
    `;
    return rows.map(mapSkewRow).reverse();
  } catch (err: any) {
    if (err.message?.includes("does not exist")) {
      await ensureSkewHistoryTable();
      return [];
    }
    throw err;
  }
}


