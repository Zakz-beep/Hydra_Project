import type { GreeksSnapshot, StrikeGreeks } from "./greeks";
import { expiryLabel } from "./optionExpiries";
import {
  screenLiveIvInput,
  type IvQualityMode,
  type IvQualityReport,
} from "./volatilitySurface";

export type SkewConvention = "put_minus_call" | "call_minus_put";

export type SkewRegime =
  | "STEEP_PUT_SKEW"
  | "NORMAL_PUT_SKEW"
  | "FLAT_BALANCED"
  | "CALL_SKEW_CHASING"
  | "UNAVAILABLE";

export interface DeltaWingQuote {
  targetDelta: number;
  optionType: "call" | "put";
  ivPct: number;
  strike: number;
  midPrice: number | null;
  method: "interpolated" | "nearest";
  actualDeltaDiff: number;
  nearestSymbol: string | null;
}

export interface DeltaSmilePoint {
  label: string;
  xAxis: number;
  strike: number;
  optionType: "put" | "call";
  absDelta: number;
  ivPct: number;
  midPrice: number | null;
  oi: number;
}

export interface ExpirySkewRow {
  expiry: string;
  label: string;
  dte: number;
  contractCount: number;
  totalOi: number;
  atmIv: number | null;
  wing25P: DeltaWingQuote | null;
  wing25C: DeltaWingQuote | null;
  wing10P: DeltaWingQuote | null;
  wing10C: DeltaWingQuote | null;
  rr25: number | null;
  rr10: number | null;
  bf25: number | null;
  bf10: number | null;
  normSkew25: number | null;
  putCallIvRatio25: number | null;
  skewSlope: number | null;
  strangle25Mid: number | null;
  rr25Mid: number | null;
  deltaSmile: DeltaSmilePoint[];
}

export interface SkewHistoryPoint {
  id?: number;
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
  createdAt: string;
}

export interface SkewHistoryStats {
  sampleCount: number;
  hasEnoughHistory: boolean;
  rr25Percentile: number | null;
  rr25ZScore: number | null;
  rr25Mean: number | null;
  rr25Min: number | null;
  rr25Max: number | null;
  rr10Percentile: number | null;
  bf25Percentile: number | null;
  atmIvPercentile: number | null;
}

export interface RiskReversalReport {
  ticker: string;
  spot: number;
  convention: SkewConvention;
  ivQuality: IvQualityMode;
  qualityReport: IvQualityReport;
  expiries: ExpirySkewRow[];
  benchmark: ExpirySkewRow | null;
  frontExpiry: ExpirySkewRow | null;
  backExpiry: ExpirySkewRow | null;
  termSkewSlope: number | null;
  tailRatio: number | null;
  regime: SkewRegime;
  regimeLabel: string;
  structureNote: string;
}

export interface RiskReversalOptions {
  convention?: SkewConvention;
  ivQuality?: IvQualityMode;
  minOi?: number;
}

interface QuoteWithAbsDelta extends StrikeGreeks {
  absDelta: number;
  optionType: "call" | "put";
}

const MAX_BRACKET_GAP = 0.25;
const MAX_NEAREST_DELTA_DIFF = 0.08;

function isValidQuote(s: StrikeGreeks): s is StrikeGreeks & { option_type: "call" | "put" } {
  const side = s.option_type?.toLowerCase();
  if (side !== "call" && side !== "put") return false;
  if (!Number.isFinite(s.strike) || s.strike <= 0) return false;
  if (!Number.isFinite(s.iv) || s.iv <= 0 || s.iv > 5.0) return false;
  if (!Number.isFinite(s.delta)) return false;
  const absD = Math.abs(s.delta);
  if (absD <= 0.005 || absD >= 0.995) return false;
  if (side === "call" && s.delta <= 0) return false;
  if (side === "put" && s.delta >= 0) return false;
  return true;
}

/**
 * Linearly interpolate IV, strike, and mid-price at a target |delta| within a single option side.
 * Falls back to the nearest strike only if within 0.08 delta; never extrapolates distant wings.
 */
export function interpolateDeltaWing(
  quotes: QuoteWithAbsDelta[],
  optionType: "call" | "put",
  targetDelta: number,
): DeltaWingQuote | null {
  if (!quotes.length) return null;
  const sorted = [...quotes].sort((a, b) => a.absDelta - b.absDelta);

  // Exact match check first
  for (const q of sorted) {
    if (Math.abs(q.absDelta - targetDelta) < 1e-6) {
      return {
        targetDelta,
        optionType,
        ivPct: q.iv * 100,
        strike: q.strike,
        midPrice: Number.isFinite(q.mid_price) && q.mid_price > 0 ? q.mid_price : null,
        method: "interpolated",
        actualDeltaDiff: 0,
        nearestSymbol: q.contract_symbol || null,
      };
    }
  }

  // Find tightest bracketing pair around targetDelta
  let bestLo: QuoteWithAbsDelta | null = null;
  let bestHi: QuoteWithAbsDelta | null = null;
  let bestGap = Infinity;

  for (let i = 0; i < sorted.length - 1; i++) {
    const lo = sorted[i];
    const hi = sorted[i + 1];
    if (lo.absDelta <= targetDelta && hi.absDelta >= targetDelta) {
      const gap = hi.absDelta - lo.absDelta;
      if (gap < bestGap) {
        bestGap = gap;
        bestLo = lo;
        bestHi = hi;
      }
    }
  }

  if (bestLo && bestHi && bestGap <= MAX_BRACKET_GAP) {
    const t = bestGap > 1e-9 ? (targetDelta - bestLo.absDelta) / bestGap : 0;
    const ivPct = (bestLo.iv + t * (bestHi.iv - bestLo.iv)) * 100;
    const strike = bestLo.strike + t * (bestHi.strike - bestLo.strike);
    const hasMid =
      Number.isFinite(bestLo.mid_price) &&
      bestLo.mid_price > 0 &&
      Number.isFinite(bestHi.mid_price) &&
      bestHi.mid_price > 0;
    const midPrice = hasMid
      ? bestLo.mid_price + t * (bestHi.mid_price - bestLo.mid_price)
      : null;
    const nearest =
      Math.abs(bestLo.absDelta - targetDelta) <= Math.abs(bestHi.absDelta - targetDelta)
        ? bestLo
        : bestHi;

    return {
      targetDelta,
      optionType,
      ivPct,
      strike,
      midPrice,
      method: "interpolated",
      actualDeltaDiff: 0,
      nearestSymbol: nearest.contract_symbol || null,
    };
  }

  // Bounded nearest-quote fallback
  let nearest: QuoteWithAbsDelta | null = null;
  let minDiff = Infinity;
  for (const q of sorted) {
    const diff = Math.abs(q.absDelta - targetDelta);
    if (diff < minDiff) {
      minDiff = diff;
      nearest = q;
    }
  }

  if (!nearest || minDiff > MAX_NEAREST_DELTA_DIFF) {
    return null;
  }

  return {
    targetDelta,
    optionType,
    ivPct: nearest.iv * 100,
    strike: nearest.strike,
    midPrice: Number.isFinite(nearest.mid_price) && nearest.mid_price > 0 ? nearest.mid_price : null,
    method: "nearest",
    actualDeltaDiff: minDiff,
    nearestSymbol: nearest.contract_symbol || null,
  };
}

function computeAtmIv(
  calls: QuoteWithAbsDelta[],
  puts: QuoteWithAbsDelta[],
  spot: number,
): number | null {
  const c50 = interpolateDeltaWing(calls, "call", 0.5);
  const p50 = interpolateDeltaWing(puts, "put", 0.5);
  if (c50 && p50) return (c50.ivPct + p50.ivPct) / 2;
  if (c50) return c50.ivPct;
  if (p50) return p50.ivPct;

  if (!(spot > 0)) return null;
  const all = [...calls, ...puts];
  let bestDist = Infinity;
  let bestStrike: number | null = null;
  for (const q of all) {
    const rel = Math.abs(q.strike - spot) / spot;
    if (rel <= 0.03 && rel < bestDist) {
      bestDist = rel;
      bestStrike = q.strike;
    }
  }
  if (bestStrike === null) return null;
  const near = all.filter((q) => q.strike === bestStrike);
  if (!near.length) return null;
  return near.reduce((sum, q) => sum + q.iv * 100, 0) / near.length;
}

/**
 * OLS slope of IV (vol pts) across OTM moneyness within +/-15% of spot.
 * Reported in vol points per 10% downside drop (positive = steeper put skew).
 */
function computeSkewSlope(
  calls: QuoteWithAbsDelta[],
  puts: QuoteWithAbsDelta[],
  spot: number,
): number | null {
  if (!(spot > 0)) return null;
  const points: Array<{ x: number; y: number }> = [];

  for (const p of puts) {
    if (p.strike <= spot * 1.005 && p.strike >= spot * 0.85) {
      points.push({ x: ((p.strike - spot) / spot) * 100, y: p.iv * 100 });
    }
  }
  for (const c of calls) {
    if (c.strike > spot * 1.005 && c.strike <= spot * 1.15) {
      points.push({ x: ((c.strike - spot) / spot) * 100, y: c.iv * 100 });
    }
  }

  if (points.length < 3) return null;

  const n = points.length;
  const meanX = points.reduce((s, p) => s + p.x, 0) / n;
  const meanY = points.reduce((s, p) => s + p.y, 0) / n;

  let cov = 0;
  let varX = 0;
  for (const p of points) {
    const dx = p.x - meanX;
    cov += dx * (p.y - meanY);
    varX += dx * dx;
  }

  if (varX <= 1e-6) return null;
  const slopePerPct = cov / varX;
  return -slopePerPct * 10;
}

function buildDeltaSmile(
  calls: QuoteWithAbsDelta[],
  puts: QuoteWithAbsDelta[],
): DeltaSmilePoint[] {
  const pts: DeltaSmilePoint[] = [];

  for (const p of puts) {
    if (p.absDelta <= 0.52) {
      const deltaPct = Math.round(p.absDelta * 100);
      pts.push({
        label: deltaPct >= 48 ? "50Δ ATM" : `${deltaPct}Δ P`,
        xAxis: Number(p.absDelta.toFixed(4)),
        strike: p.strike,
        optionType: "put",
        absDelta: p.absDelta,
        ivPct: p.iv * 100,
        midPrice: Number.isFinite(p.mid_price) && p.mid_price > 0 ? p.mid_price : null,
        oi: p.oi || 0,
      });
    }
  }

  for (const c of calls) {
    if (c.absDelta <= 0.52) {
      const deltaPct = Math.round(c.absDelta * 100);
      pts.push({
        label: deltaPct >= 48 ? "50Δ ATM" : `${deltaPct}Δ C`,
        xAxis: Number((1 - c.absDelta).toFixed(4)),
        strike: c.strike,
        optionType: "call",
        absDelta: c.absDelta,
        ivPct: c.iv * 100,
        midPrice: Number.isFinite(c.mid_price) && c.mid_price > 0 ? c.mid_price : null,
        oi: c.oi || 0,
      });
    }
  }

  return pts.sort((a, b) => a.xAxis - b.xAxis || a.strike - b.strike);
}

export function classifySkewRegime(
  rr25: number | null,
  atmIv: number | null,
  convention: SkewConvention,
): { regime: SkewRegime; label: string; note: string } {
  if (rr25 === null || !Number.isFinite(rr25)) {
    return {
      regime: "UNAVAILABLE",
      label: "Skew Unavailable",
      note: "Insufficient 25Δ call/put wing quotes in this expiry to compute risk reversal skew.",
    };
  }

  const putMinusCall = convention === "put_minus_call" ? rr25 : -rr25;
  const norm = atmIv && atmIv > 0 ? putMinusCall / atmIv : null;

  if (putMinusCall >= 5.0 || (norm !== null && norm >= 0.25)) {
    return {
      regime: "STEEP_PUT_SKEW",
      label: "Steep Put Skew · Crash Hedging",
      note: "Downside 25Δ puts trade at a heavy vol premium over 25Δ calls — heightened tail protection demand or collar overwriting.",
    };
  }
  if (putMinusCall >= 1.5) {
    return {
      regime: "NORMAL_PUT_SKEW",
      label: "Normal Put Skew · Structural Bid",
      note: "Healthy equity/index put-over-call skew within typical institutional hedging equilibrium.",
    };
  }
  if (putMinusCall > -1.0) {
    return {
      regime: "FLAT_BALANCED",
      label: "Flat / Balanced Skew",
      note: "25Δ put and call implied vols are nearly symmetric — balanced two-way positioning or low downside fear.",
    };
  }
  return {
    regime: "CALL_SKEW_CHASING",
    label: "Inverted Call Skew · Upside Chasing",
    note: "25Δ calls trade richer than 25Δ puts — speculative upside FOMO, squeeze hedging, or meme/momentum chasing.",
  };
}

export function buildRiskReversalReport(
  data: GreeksSnapshot,
  options: RiskReversalOptions = {},
): RiskReversalReport {
  const convention: SkewConvention = options.convention ?? "put_minus_call";
  const ivQuality: IvQualityMode = options.ivQuality ?? "screened";
  const minOi = Math.max(0, options.minOi ?? 0);
  const spot = Number.isFinite(data.spot) && data.spot > 0 ? data.spot : 0;

  const qualityReport = screenLiveIvInput(data, ivQuality);

  // Deduplicate across expiry buckets by expiry:option_type:strike
  const dedup = new Map<string, StrikeGreeks>();
  for (const bucket of Object.values(qualityReport.input.by_expiry || {})) {
    for (const rawStrike of (bucket.strikes || []) as StrikeGreeks[]) {
      const side = rawStrike.option_type?.toLowerCase() || "";
      const key = `${rawStrike.expiry}:${side}:${rawStrike.strike}`;
      const prev = dedup.get(key);
      if (
        !prev ||
        (rawStrike.oi || 0) > (prev.oi || 0) ||
        ((rawStrike.oi || 0) === (prev.oi || 0) &&
          (rawStrike.volume || 0) > (prev.volume || 0))
      ) {
        dedup.set(key, rawStrike);
      }
    }
  }

  // Group eligible quotes by actual expiry date
  const byExpiry = new Map<
    string,
    { dte: number; totalOi: number; calls: QuoteWithAbsDelta[]; puts: QuoteWithAbsDelta[] }
  >();

  for (const s of Array.from(dedup.values())) {
    if ((s.oi || 0) < minOi) continue;
    if (!isValidQuote(s)) continue;
    const optionType = s.option_type.toLowerCase() as "call" | "put";
    const quote: QuoteWithAbsDelta = {
      ...s,
      optionType,
      absDelta: Math.abs(s.delta),
    };
    const existing = byExpiry.get(s.expiry) || {
      dte: Number.isFinite(s.dte) ? s.dte : 0,
      totalOi: 0,
      calls: [],
      puts: [],
    };
    existing.dte = Math.min(existing.dte, Number.isFinite(s.dte) ? s.dte : existing.dte);
    existing.totalOi += s.oi || 0;
    if (optionType === "call") existing.calls.push(quote);
    else existing.puts.push(quote);
    byExpiry.set(s.expiry, existing);
  }

  const signMult = convention === "put_minus_call" ? 1 : -1;

  const expiries: ExpirySkewRow[] = Array.from(byExpiry.entries())
    .map(([expiry, group]) => {
      const atmIv = computeAtmIv(group.calls, group.puts, spot);
      const wing25P = interpolateDeltaWing(group.puts, "put", 0.25);
      const wing25C = interpolateDeltaWing(group.calls, "call", 0.25);
      const wing10P = interpolateDeltaWing(group.puts, "put", 0.1);
      const wing10C = interpolateDeltaWing(group.calls, "call", 0.1);

      const rr25 =
        wing25P && wing25C ? (wing25P.ivPct - wing25C.ivPct) * signMult : null;
      const rr10 =
        wing10P && wing10C ? (wing10P.ivPct - wing10C.ivPct) * signMult : null;

      const bf25 =
        wing25P && wing25C && atmIv !== null
          ? (wing25P.ivPct + wing25C.ivPct) / 2 - atmIv
          : null;
      const bf10 =
        wing10P && wing10C && atmIv !== null
          ? (wing10P.ivPct + wing10C.ivPct) / 2 - atmIv
          : null;

      const normSkew25 =
        rr25 !== null && atmIv !== null && atmIv > 1e-6 ? rr25 / atmIv : null;
      const putCallIvRatio25 =
        wing25P && wing25C && wing25C.ivPct > 1e-6
          ? wing25P.ivPct / wing25C.ivPct
          : null;
      const skewSlope = computeSkewSlope(group.calls, group.puts, spot);

      const strangle25Mid =
        wing25P?.midPrice && wing25C?.midPrice
          ? wing25P.midPrice + wing25C.midPrice
          : null;
      const rr25Mid =
        wing25P?.midPrice !== null &&
        wing25P?.midPrice !== undefined &&
        wing25C?.midPrice !== null &&
        wing25C?.midPrice !== undefined
          ? convention === "put_minus_call"
            ? wing25C.midPrice - wing25P.midPrice
            : wing25P.midPrice - wing25C.midPrice
          : null;

      return {
        expiry,
        label: expiryLabel(expiry),
        dte: group.dte,
        contractCount: group.calls.length + group.puts.length,
        totalOi: group.totalOi,
        atmIv,
        wing25P,
        wing25C,
        wing10P,
        wing10C,
        rr25,
        rr10,
        bf25,
        bf10,
        normSkew25,
        putCallIvRatio25,
        skewSlope,
        strangle25Mid,
        rr25Mid,
        deltaSmile: buildDeltaSmile(group.calls, group.puts),
      };
    })
    .sort((a, b) => a.dte - b.dte || a.expiry.localeCompare(b.expiry));

  const validRrExpiries = expiries.filter((e) => e.rr25 !== null);

  // Select ~30 DTE benchmark expiry (preferring >= 7 DTE if available)
  const pool =
    validRrExpiries.filter((e) => e.dte >= 7).length > 0
      ? validRrExpiries.filter((e) => e.dte >= 7)
      : validRrExpiries.length > 0
        ? validRrExpiries
        : expiries;

  let benchmark: ExpirySkewRow | null = null;
  let bestTargetDiff = Infinity;
  for (const row of pool) {
    const diff = Math.abs(row.dte - 30);
    if (diff < bestTargetDiff) {
      bestTargetDiff = diff;
      benchmark = row;
    }
  }

  const frontExpiry = validRrExpiries[0] ?? null;
  const backExpiry =
    validRrExpiries.length >= 2
      ? validRrExpiries[validRrExpiries.length - 1]
      : null;

  const termSkewSlope =
    frontExpiry &&
    backExpiry &&
    frontExpiry.expiry !== backExpiry.expiry &&
    frontExpiry.rr25 !== null &&
    backExpiry.rr25 !== null
      ? frontExpiry.rr25 - backExpiry.rr25
      : null;

  const tailRatio =
    benchmark &&
    benchmark.rr10 !== null &&
    benchmark.rr25 !== null &&
    Math.abs(benchmark.rr25) >= 0.25
      ? benchmark.rr10 / benchmark.rr25
      : null;

  const { regime, label: regimeLabel, note: structureNote } = classifySkewRegime(
    benchmark?.rr25 ?? null,
    benchmark?.atmIv ?? null,
    convention,
  );

  return {
    ticker: data.ticker,
    spot,
    convention,
    ivQuality,
    qualityReport,
    expiries,
    benchmark,
    frontExpiry,
    backExpiry,
    termSkewSlope,
    tailRatio,
    regime,
    regimeLabel,
    structureNote,
  };
}

function percentileRank(values: number[], current: number | null): number | null {
  if (current === null || !Number.isFinite(current) || values.length < 3) return null;
  const leCount = values.filter((v) => v <= current).length;
  return Math.max(0, Math.min(100, (leCount / values.length) * 100));
}

export function computeHistoricalSkewStats(
  current: ExpirySkewRow | null,
  history: SkewHistoryPoint[],
  convention: SkewConvention = "put_minus_call",
): SkewHistoryStats {
  const signMult = convention === "put_minus_call" ? 1 : -1;
  const rr25Vals = history
    .map((h) => (h.rr25 !== null && Number.isFinite(h.rr25) ? h.rr25 * signMult : null))
    .filter((v): v is number => v !== null);
  const rr10Vals = history
    .map((h) => (h.rr10 !== null && Number.isFinite(h.rr10) ? h.rr10 * signMult : null))
    .filter((v): v is number => v !== null);
  const bf25Vals = history
    .map((h) => h.bf25)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const atmIvVals = history
    .map((h) => h.atmIv)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const sampleCount = rr25Vals.length;
  const hasEnoughHistory = sampleCount >= 3;

  if (!sampleCount) {
    return {
      sampleCount: 0,
      hasEnoughHistory: false,
      rr25Percentile: null,
      rr25ZScore: null,
      rr25Mean: null,
      rr25Min: null,
      rr25Max: null,
      rr10Percentile: null,
      bf25Percentile: null,
      atmIvPercentile: null,
    };
  }

  const rr25Mean = rr25Vals.reduce((s, v) => s + v, 0) / rr25Vals.length;
  const rr25Min = Math.min(...rr25Vals);
  const rr25Max = Math.max(...rr25Vals);

  let rr25ZScore: number | null = null;
  if (hasEnoughHistory && current?.rr25 !== null && current?.rr25 !== undefined) {
    const variance =
      rr25Vals.reduce((s, v) => s + (v - rr25Mean) ** 2, 0) / rr25Vals.length;
    const stdev = Math.sqrt(variance);
    if (stdev > 1e-6) {
      rr25ZScore = (current.rr25 - rr25Mean) / stdev;
    }
  }

  return {
    sampleCount,
    hasEnoughHistory,
    rr25Percentile: percentileRank(rr25Vals, current?.rr25 ?? null),
    rr25ZScore,
    rr25Mean,
    rr25Min,
    rr25Max,
    rr10Percentile: percentileRank(rr10Vals, current?.rr10 ?? null),
    bf25Percentile: percentileRank(bf25Vals, current?.bf25 ?? null),
    atmIvPercentile: percentileRank(atmIvVals, current?.atmIv ?? null),
  };
}

function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function riskReversalSkewCsv(
  ticker: string,
  convention: SkewConvention,
  rows: ExpirySkewRow[],
): string {
  const header = [
    "Ticker",
    "Expiry",
    "DTE",
    "Convention",
    "ATM_IV_Pct",
    "Put25D_Strike",
    "Put25D_IV_Pct",
    "Call25D_Strike",
    "Call25D_IV_Pct",
    "RR25_Pts",
    "RR10_Pts",
    "BF25_Pts",
    "BF10_Pts",
    "Norm_Skew_25",
    "Skew_Slope_10Pct",
    "Strangle25_Mid",
    "RR25_Mid",
    "Contracts",
    "Total_OI",
  ].join(",");

  const fmt = (v: number | null | undefined, digits = 3) =>
    v === null || v === undefined || !Number.isFinite(v) ? "" : v.toFixed(digits);

  const lines = rows.map((r) =>
    [
      csvCell(ticker),
      csvCell(r.expiry),
      csvCell(r.dte),
      csvCell(convention),
      csvCell(fmt(r.atmIv, 2)),
      csvCell(fmt(r.wing25P?.strike, 2)),
      csvCell(fmt(r.wing25P?.ivPct, 2)),
      csvCell(fmt(r.wing25C?.strike, 2)),
      csvCell(fmt(r.wing25C?.ivPct, 2)),
      csvCell(fmt(r.rr25, 2)),
      csvCell(fmt(r.rr10, 2)),
      csvCell(fmt(r.bf25, 2)),
      csvCell(fmt(r.bf10, 2)),
      csvCell(fmt(r.normSkew25, 4)),
      csvCell(fmt(r.skewSlope, 2)),
      csvCell(fmt(r.strangle25Mid, 2)),
      csvCell(fmt(r.rr25Mid, 2)),
      csvCell(r.contractCount),
      csvCell(r.totalOi),
    ].join(","),
  );

  return [header, ...lines].join("\n");
}
