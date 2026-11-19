import { Hip3ContractMeta, RawAssetCtx } from "./scannerUniverse";
import {
  OrbSeedState,
  TickerOrbSnapshot,
  evaluateOrbSnapshot,
} from "./scannerOrb";
import {
  TickerVwapSnapshot,
  VwapSeedState,
  evaluateVwapSnapshot,
} from "./scannerVwap";

export type ScannerTimeframe = "5m" | "15m" | "1h" | "4h" | "1d";

export const SCANNER_TIMEFRAMES: { value: ScannerTimeframe; label: string; seconds: number }[] = [
  { value: "5m", label: "5m", seconds: 300 },
  { value: "15m", label: "15m", seconds: 900 },
  { value: "1h", label: "1h", seconds: 3600 },
  { value: "4h", label: "4h", seconds: 14400 },
  { value: "1d", label: "1D", seconds: 86400 },
];

export interface EmaConfig {
  fastPeriod: number;
  slowPeriod: number;
  trendPeriod: number;
}

export type EmaRegime = "bull_stack" | "bear_stack" | "mixed" | "pending";
export type EmaCrossSignal =
  | "golden_cross"
  | "death_cross"
  | "pullback_fast"
  | "pullback_slow"
  | "none";

export type ScannerPreset =
  | "all"
  | "bull_stack"
  | "bear_stack"
  | "fresh_cross"
  | "pullback_ema"
  | "above_trend"
  | "above_all_vwap"
  | "above_rth_vwap"
  | "below_all_vwap"
  | "orb_breakout_high"
  | "orb_breakdown_low"
  | "orb_above_mid"
  | "top_gainers"
  | "top_losers";

export type MoverHorizon = "24h" | "5m" | "1m";

export interface TopMoverEntry {
  row: ScannerTickerRow;
  changePct: number;
}

export interface TopMoversSummary {
  gainers: TopMoverEntry[];
  losers: TopMoverEntry[];
  gainersCount: number;
  losersCount: number;
  flatCount: number;
}

export interface ClosedCandleSummary {
  closes: number[];
  lastClosedTimeMs: number;
  currentBucketStartMs: number;
}

export interface TickerEmaSnapshot {
  fastEma: number | null;
  slowEma: number | null;
  trendEma: number | null;
  prevFastClosed: number | null;
  prevSlowClosed: number | null;
  distFastPct: number | null;
  distSlowPct: number | null;
  distTrendPct: number | null;
  fastSlowSpreadPct: number | null;
  regime: EmaRegime;
  crossSignal: EmaCrossSignal;
  barsCount: number;
}

export interface ScannerTickerRow {
  meta: Hip3ContractMeta;
  markPx: number;
  oraclePx: number;
  midPx: number | null;
  prevDayPx: number;
  change24hPct: number | null;
  delta1mPct: number | null;
  delta5mPct: number | null;
  fundingHrPct: number | null;
  fundingAprPct: number | null;
  premiumBps: number | null;
  spreadBps: number | null;
  oiUsd: number;
  dayNtlVlm: number;
  turnoverRatio: number | null;
  ema: TickerEmaSnapshot;
  vwap: TickerVwapSnapshot;
  orb: TickerOrbSnapshot;
  updatedAt: number;
  tickDirection: "up" | "down" | "flat";
}

export interface EmaSeedState {
  prevClosedFast: number | null;
  prevClosedSlow: number | null;
  prevClosedTrend: number | null;
  priorBarFast: number | null;
  priorBarSlow: number | null;
  activeBucketStartMs: number;
  lastTickPrice: number | null;
  barsCount: number;
}

export function timeframeSeconds(tf: ScannerTimeframe): number {
  return SCANNER_TIMEFRAMES.find((x) => x.value === tf)?.seconds ?? 900;
}

export function clampEmaPeriod(n: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.min(250, Math.max(2, Math.round(n)));
}

/**
 * Computes standard TradingView-style SMA-seeded Exponential Moving Average over ordered close prices.
 */
export function computeEmaSeries(
  closes: number[],
  period: number,
): { finalEma: number | null; prevEma: number | null; count: number } {
  const clean = closes.filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0);
  const p = clampEmaPeriod(period, 9);
  if (clean.length === 0) return { finalEma: null, prevEma: null, count: 0 };

  if (clean.length < p) {
    // Insufficient full warmup: return running SMA until enough bars arrive
    const alpha = 2 / (p + 1);
    let ema = clean[0];
    let prev = clean[0];
    for (let i = 1; i < clean.length; i++) {
      prev = ema;
      ema = alpha * clean[i] + (1 - alpha) * ema;
    }
    return { finalEma: ema, prevEma: clean.length > 1 ? prev : null, count: clean.length };
  }

  let sma = 0;
  for (let i = 0; i < p; i++) sma += clean[i];
  let ema = sma / p;
  let prev = ema;
  const alpha = 2 / (p + 1);

  for (let i = p; i < clean.length; i++) {
    prev = ema;
    ema = alpha * clean[i] + (1 - alpha) * ema;
  }

  return {
    finalEma: ema,
    prevEma: clean.length > p ? prev : ema,
    count: clean.length,
  };
}

/**
 * Updates the active bar's forming EMA in O(1) for every incoming real-time WebSocket tick.
 */
export function updateLiveEma(
  prevClosedEma: number | null,
  livePrice: number,
  period: number,
): number | null {
  if (prevClosedEma === null || !Number.isFinite(prevClosedEma) || !Number.isFinite(livePrice) || livePrice <= 0) {
    return prevClosedEma;
  }
  const p = clampEmaPeriod(period, 9);
  const alpha = 2 / (p + 1);
  return alpha * livePrice + (1 - alpha) * prevClosedEma;
}

/**
 * Builds the closed-bar EMA seed state from historical Hyperliquid candles.
 * Excludes the currently forming candle when its timestamp equals the active interval bucket.
 */
export function buildEmaSeedState(
  candles: Array<{ t: number; c: number }>,
  config: EmaConfig,
  tf: ScannerTimeframe,
  nowMs = Date.now(),
): EmaSeedState {
  const intervalMs = timeframeSeconds(tf) * 1000;
  const activeBucketStartMs = Math.floor(nowMs / intervalMs) * intervalMs;

  const sorted = [...candles]
    .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c) && b.c > 0)
    .sort((a, b) => a.t - b.t);

  // Separate strictly closed candles from any currently open forming candle
  const closed = sorted.filter((b) => b.t + intervalMs <= nowMs);
  const baseCloses = (closed.length >= 2 ? closed : sorted).map((b) => b.c);

  const fastRes = computeEmaSeries(baseCloses, config.fastPeriod);
  const slowRes = computeEmaSeries(baseCloses, config.slowPeriod);
  const trendRes = computeEmaSeries(baseCloses, config.trendPeriod);

  return {
    prevClosedFast: fastRes.finalEma,
    prevClosedSlow: slowRes.finalEma,
    prevClosedTrend: trendRes.finalEma,
    priorBarFast: fastRes.prevEma,
    priorBarSlow: slowRes.prevEma,
    activeBucketStartMs,
    lastTickPrice: sorted.at(-1)?.c ?? null,
    barsCount: baseCloses.length,
  };
}

/**
 * Rolls closed EMA state cleanly if wall-clock crosses into a new timeframe candle boundary during a live WS session.
 */
export function rollEmaSeedIfBoundaryCrossed(
  seed: EmaSeedState,
  livePrice: number,
  config: EmaConfig,
  tf: ScannerTimeframe,
  nowMs = Date.now(),
): EmaSeedState {
  const intervalMs = timeframeSeconds(tf) * 1000;
  const curBucket = Math.floor(nowMs / intervalMs) * intervalMs;
  if (curBucket <= seed.activeBucketStartMs) {
    return { ...seed, lastTickPrice: livePrice };
  }

  const carryPrice = seed.lastTickPrice ?? livePrice;
  const rolledFast = updateLiveEma(seed.prevClosedFast, carryPrice, config.fastPeriod);
  const rolledSlow = updateLiveEma(seed.prevClosedSlow, carryPrice, config.slowPeriod);
  const rolledTrend = updateLiveEma(seed.prevClosedTrend, carryPrice, config.trendPeriod);

  return {
    prevClosedFast: rolledFast,
    prevClosedSlow: rolledSlow,
    prevClosedTrend: rolledTrend,
    priorBarFast: seed.prevClosedFast,
    priorBarSlow: seed.prevClosedSlow,
    activeBucketStartMs: curBucket,
    lastTickPrice: livePrice,
    barsCount: seed.barsCount + 1,
  };
}

export function evaluateEmaSnapshot(
  livePrice: number,
  seed: EmaSeedState | null,
  config: EmaConfig,
): TickerEmaSnapshot {
  if (!seed || seed.prevClosedFast === null || seed.prevClosedSlow === null || livePrice <= 0) {
    return {
      fastEma: null,
      slowEma: null,
      trendEma: null,
      prevFastClosed: null,
      prevSlowClosed: null,
      distFastPct: null,
      distSlowPct: null,
      distTrendPct: null,
      fastSlowSpreadPct: null,
      regime: "pending",
      crossSignal: "none",
      barsCount: seed?.barsCount ?? 0,
    };
  }

  const fastEma = updateLiveEma(seed.prevClosedFast, livePrice, config.fastPeriod);
  const slowEma = updateLiveEma(seed.prevClosedSlow, livePrice, config.slowPeriod);
  const trendEma = updateLiveEma(seed.prevClosedTrend, livePrice, config.trendPeriod);

  const distFastPct = fastEma ? ((livePrice - fastEma) / fastEma) * 100 : null;
  const distSlowPct = slowEma ? ((livePrice - slowEma) / slowEma) * 100 : null;
  const distTrendPct = trendEma ? ((livePrice - trendEma) / trendEma) * 100 : null;
  const fastSlowSpreadPct =
    fastEma && slowEma ? ((fastEma - slowEma) / slowEma) * 100 : null;

  let regime: EmaRegime = "mixed";
  if (fastEma !== null && slowEma !== null) {
    if (livePrice > fastEma && fastEma > slowEma) regime = "bull_stack";
    else if (livePrice < fastEma && fastEma < slowEma) regime = "bear_stack";
  }

  let crossSignal: EmaCrossSignal = "none";
  if (
    fastEma !== null &&
    slowEma !== null &&
    seed.prevClosedFast !== null &&
    seed.prevClosedSlow !== null
  ) {
    const crossedUpNow = seed.prevClosedFast <= seed.prevClosedSlow && fastEma > slowEma;
    const crossedUpClosed =
      seed.priorBarFast !== null &&
      seed.priorBarSlow !== null &&
      seed.priorBarFast <= seed.priorBarSlow &&
      seed.prevClosedFast > seed.prevClosedSlow;
    const crossedDownNow = seed.prevClosedFast >= seed.prevClosedSlow && fastEma < slowEma;
    const crossedDownClosed =
      seed.priorBarFast !== null &&
      seed.priorBarSlow !== null &&
      seed.priorBarFast >= seed.priorBarSlow &&
      seed.prevClosedFast < seed.prevClosedSlow;

    if (crossedUpNow || crossedUpClosed) crossSignal = "golden_cross";
    else if (crossedDownNow || crossedDownClosed) crossSignal = "death_cross";
    else if (distFastPct !== null && Math.abs(distFastPct) <= 0.35) {
      crossSignal = "pullback_fast";
    } else if (distSlowPct !== null && Math.abs(distSlowPct) <= 0.45) {
      crossSignal = "pullback_slow";
    }
  }

  return {
    fastEma,
    slowEma,
    trendEma,
    prevFastClosed: seed.prevClosedFast,
    prevSlowClosed: seed.prevClosedSlow,
    distFastPct,
    distSlowPct,
    distTrendPct,
    fastSlowSpreadPct,
    regime,
    crossSignal,
    barsCount: seed.barsCount,
  };
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Combines HIP-3 asset metadata, incoming WebSocket/REST context, and EMA seed state
 * into a typed scanner row ready for rule evaluation and table rendering.
 */
export function buildScannerRow(
  meta: Hip3ContractMeta,
  ctx: RawAssetCtx,
  emaSeed: EmaSeedState | null,
  config: EmaConfig,
  delta1mPct: number | null,
  delta5mPct: number | null,
  prevMarkPx: number | null,
  nowMs = Date.now(),
  vwapSeed: VwapSeedState | null = null,
  orbSeed: OrbSeedState | null = null,
): ScannerTickerRow {
  const markPx = toNum(ctx.markPx) ?? toNum(ctx.oraclePx) ?? 0;
  const oraclePx = toNum(ctx.oraclePx) ?? markPx;
  const midPx = toNum(ctx.midPx);
  const prevDayPx = toNum(ctx.prevDayPx) ?? 0;
  const change24hPct =
    prevDayPx > 0 && markPx > 0 ? ((markPx - prevDayPx) / prevDayPx) * 100 : null;

  const fundingHr = toNum(ctx.funding);
  const fundingHrPct = fundingHr !== null ? fundingHr * 100 : null;
  const fundingAprPct = fundingHr !== null ? fundingHr * 24 * 365 * 100 : null;

  const premiumRaw = toNum(ctx.premium);
  const premiumBps =
    premiumRaw !== null
      ? premiumRaw * 10000
      : oraclePx > 0 && markPx > 0
        ? ((markPx - oraclePx) / oraclePx) * 10000
        : null;

  let spreadBps: number | null = null;
  if (Array.isArray(ctx.impactPxs) && ctx.impactPxs.length >= 2) {
    const bidImp = toNum(ctx.impactPxs[0]);
    const askImp = toNum(ctx.impactPxs[1]);
    if (bidImp !== null && askImp !== null && bidImp > 0 && askImp >= bidImp) {
      const impMid = 0.5 * (bidImp + askImp);
      spreadBps = impMid > 0 ? ((askImp - bidImp) / impMid) * 10000 : null;
    }
  }

  const openInterestBase = toNum(ctx.openInterest) ?? 0;
  const oiUsd = markPx > 0 ? openInterestBase * markPx : 0;
  const dayNtlVlm = toNum(ctx.dayNtlVlm) ?? 0;
  const turnoverRatio = oiUsd > 0 ? dayNtlVlm / oiUsd : null;

  const ema = evaluateEmaSnapshot(markPx, emaSeed, config);
  const vwap = evaluateVwapSnapshot(markPx, vwapSeed);
  const orb = evaluateOrbSnapshot(markPx, orbSeed);
  const tickDirection =
    prevMarkPx === null || markPx === prevMarkPx
      ? "flat"
      : markPx > prevMarkPx
        ? "up"
        : "down";

  return {
    meta,
    markPx,
    oraclePx,
    midPx,
    prevDayPx,
    change24hPct,
    delta1mPct,
    delta5mPct,
    fundingHrPct,
    fundingAprPct,
    premiumBps,
    spreadBps,
    oiUsd,
    dayNtlVlm,
    turnoverRatio,
    ema,
    vwap,
    orb,
    updatedAt: nowMs,
    tickDirection,
  };
}

export interface ScannerRuleFilter {
  preset: ScannerPreset;
  minVolumeUsd: number;
  minAbsChange24hPct: number;
  maxSpreadBps: number | null;
  query: string;
}

export function matchesScannerRule(row: ScannerTickerRow, rule: ScannerRuleFilter): boolean {
  if (row.dayNtlVlm < rule.minVolumeUsd) return false;
  if (
    rule.minAbsChange24hPct > 0 &&
    (row.change24hPct === null || Math.abs(row.change24hPct) < rule.minAbsChange24hPct)
  ) {
    return false;
  }
  if (
    rule.maxSpreadBps !== null &&
    rule.maxSpreadBps > 0 &&
    row.spreadBps !== null &&
    row.spreadBps > rule.maxSpreadBps
  ) {
    return false;
  }

  const q = rule.query.trim().toLowerCase();
  if (q) {
    const hay = `${row.meta.symbol} ${row.meta.baseSymbol} ${row.meta.dex}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }

  switch (rule.preset) {
    case "bull_stack":
      return row.ema.regime === "bull_stack";
    case "bear_stack":
      return row.ema.regime === "bear_stack";
    case "fresh_cross":
      return (
        row.ema.crossSignal === "golden_cross" || row.ema.crossSignal === "death_cross"
      );
    case "pullback_ema":
      return (
        row.ema.crossSignal === "pullback_fast" || row.ema.crossSignal === "pullback_slow"
      );
    case "above_trend":
      return row.ema.distTrendPct !== null && row.ema.distTrendPct > 0;
    case "above_all_vwap":
      return (
        row.vwap.distGlobalVwapPct !== null &&
        row.vwap.distGlobalVwapPct > 0 &&
        row.vwap.distRthVwapPct !== null &&
        row.vwap.distRthVwapPct > 0
      );
    case "above_rth_vwap":
      return row.vwap.distRthVwapPct !== null && row.vwap.distRthVwapPct > 0;
    case "below_all_vwap":
      return (
        row.vwap.distGlobalVwapPct !== null &&
        row.vwap.distGlobalVwapPct < 0 &&
        (row.vwap.distRthVwapPct === null || row.vwap.distRthVwapPct < 0)
      );
    case "orb_breakout_high":
      return row.orb.signal === "breakout_high";
    case "orb_breakdown_low":
      return row.orb.signal === "breakdown_low";
    case "orb_above_mid":
      return row.orb.distOrMidPct !== null && row.orb.distOrMidPct > 0;
    case "top_gainers":
      return row.change24hPct !== null && row.change24hPct > 0;
    case "top_losers":
      return row.change24hPct !== null && row.change24hPct < 0;
    default:
      return true;
  }
}

export function getRowHorizonChangePct(
  row: ScannerTickerRow,
  horizon: MoverHorizon,
): number | null {
  switch (horizon) {
    case "5m":
      return row.delta5mPct;
    case "1m":
      return row.delta1mPct;
    default:
      return row.change24hPct;
  }
}

/**
 * Ranks real-time HIP-3 Top Gainers and Top Losers over `24h`, `5m`, or `1m` horizons
 * while computing advance/decline breadth counts.
 */
export function computeTopMovers(
  rows: ScannerTickerRow[],
  horizon: MoverHorizon = "24h",
  limit = 5,
  minVolumeUsd = 0,
): TopMoversSummary {
  const gainersAll: TopMoverEntry[] = [];
  const losersAll: TopMoverEntry[] = [];
  let flatCount = 0;

  for (const row of rows) {
    if (row.dayNtlVlm < minVolumeUsd) continue;
    const pct = getRowHorizonChangePct(row, horizon);
    if (pct === null || !Number.isFinite(pct)) continue;
    if (pct > 0) gainersAll.push({ row, changePct: pct });
    else if (pct < 0) losersAll.push({ row, changePct: pct });
    else flatCount += 1;
  }

  gainersAll.sort(
    (a, b) => b.changePct - a.changePct || b.row.dayNtlVlm - a.row.dayNtlVlm,
  );
  losersAll.sort(
    (a, b) => a.changePct - b.changePct || b.row.dayNtlVlm - a.row.dayNtlVlm,
  );

  const safeLimit = Math.max(1, Math.min(20, Math.round(limit)));
  return {
    gainers: gainersAll.slice(0, safeLimit),
    losers: losersAll.slice(0, safeLimit),
    gainersCount: gainersAll.length,
    losersCount: losersAll.length,
    flatCount,
  };
}

