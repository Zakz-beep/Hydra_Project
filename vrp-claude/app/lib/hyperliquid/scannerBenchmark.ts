import { ScannerTickerRow, ScannerTimeframe } from "./scannerEma";

export type BenchmarkFocus = "XYZ100" | "SP500";

export type BenchmarkLookback = 48 | 96 | 168;

export const BENCHMARK_LOOKBACKS: { value: BenchmarkLookback; label: string }[] = [
  { value: 48, label: "48 bars" },
  { value: 96, label: "96 bars" },
  { value: 168, label: "168 bars" },
];

export const BENCHMARK_TIMEFRAMES: { value: ScannerTimeframe; label: string }[] = [
  { value: "15m", label: "15m" },
  { value: "1h", label: "1h" },
  { value: "4h", label: "4h" },
  { value: "1d", label: "1D" },
];

export type BenchmarkRegime =
  | "rs_leader"
  | "emerging_rs"
  | "fading_rs"
  | "laggard"
  | "pending";

export type BenchmarkPreset =
  | "all"
  | "rs_leaders"
  | "high_beta_outperformers"
  | "defensive_alpha"
  | "positive_jensen_alpha"
  | "laggards"
  | "uncorrelated";

export interface SimpleCandle {
  t: number;
  c: number;
}

export interface PairBenchmarkStats {
  beta: number | null;
  corr: number | null;
  rSquaredPct: number | null;
  excess24hPct: number | null;
  windowExcessPct: number | null;
  jensenAlphaPct: number | null;
  rsRatio: number | null;
  mansfieldRsPct: number | null;
  rsRank: number | null;
  sampleCount: number;
  regime: BenchmarkRegime;
}

export interface StockBenchmarkRow {
  row: ScannerTickerRow;
  vsNdx: PairBenchmarkStats;
  vsSpx: PairBenchmarkStats;
}

const EMPTY_PAIR_STATS: PairBenchmarkStats = {
  beta: null,
  corr: null,
  rSquaredPct: null,
  excess24hPct: null,
  windowExcessPct: null,
  jensenAlphaPct: null,
  rsRatio: null,
  mansfieldRsPct: null,
  rsRank: null,
  sampleCount: 0,
  regime: "pending",
};

/**
 * Resolves the authoritative HIP-3 benchmark rows for Nasdaq-100 (`xyz:XYZ100`)
 * and S&P 500 (`xyz:SP500`) from active scanner rows.
 */
export function findBenchmarkRows(rows: ScannerTickerRow[]): {
  ndxRow: ScannerTickerRow | null;
  spxRow: ScannerTickerRow | null;
} {
  const pick = (base: string): ScannerTickerRow | null => {
    const exact = rows.find((r) => r.meta.symbol.toUpperCase() === `XYZ:${base}`);
    if (exact) return exact;
    const candidates = rows
      .filter((r) => r.meta.baseSymbol.toUpperCase() === base)
      .sort((a, b) => b.dayNtlVlm - a.dayNtlVlm);
    return candidates[0] ?? null;
  };

  return {
    ndxRow: pick("XYZ100"),
    spxRow: pick("SP500"),
  };
}

/**
 * Computes aligned Beta, Pearson correlation, R-squared, 24h & windowed Excess Return,
 * Jensen's Alpha, normalized Relative Strength Ratio, and Mansfield RS against a single benchmark.
 */
export function computePairBenchmarkStats(
  stockCandles: SimpleCandle[],
  stockLivePx: number,
  stockChange24hPct: number | null,
  benchCandles: SimpleCandle[],
  benchLivePx: number,
  benchChange24hPct: number | null,
  lookbackBars = 96,
): PairBenchmarkStats {
  const excess24hPct =
    stockChange24hPct !== null &&
    benchChange24hPct !== null &&
    Number.isFinite(stockChange24hPct) &&
    Number.isFinite(benchChange24hPct)
      ? stockChange24hPct - benchChange24hPct
      : null;

  if (stockCandles.length < 11 || benchCandles.length < 11) {
    return {
      ...EMPTY_PAIR_STATS,
      excess24hPct,
    };
  }

  const benchMap = new Map<number, number>();
  for (const b of benchCandles) {
    if (Number.isFinite(b.t) && Number.isFinite(b.c) && b.c > 0) {
      benchMap.set(b.t, b.c);
    }
  }

  const aligned: Array<{ t: number; s: number; b: number }> = [];
  for (const sBar of stockCandles) {
    if (!Number.isFinite(sBar.t) || !Number.isFinite(sBar.c) || sBar.c <= 0) continue;
    const bPx = benchMap.get(sBar.t);
    if (bPx && bPx > 0) {
      aligned.push({ t: sBar.t, s: sBar.c, b: bPx });
    }
  }

  aligned.sort((a, b) => a.t - b.t);
  const sliced = aligned.slice(-Math.max(12, lookbackBars));

  if (sliced.length < 11) {
    return {
      ...EMPTY_PAIR_STATS,
      excess24hPct,
      sampleCount: sliced.length,
    };
  }

  // Apply live WS Mark prices to the most recent aligned bar so RS & Beta track live ticks
  if (stockLivePx > 0 && benchLivePx > 0) {
    const lastIdx = sliced.length - 1;
    sliced[lastIdx] = {
      ...sliced[lastIdx],
      s: stockLivePx,
      b: benchLivePx,
    };
  }

  const retS: number[] = [];
  const retB: number[] = [];
  for (let i = 1; i < sliced.length; i++) {
    const prevS = sliced[i - 1].s;
    const curS = sliced[i].s;
    const prevB = sliced[i - 1].b;
    const curB = sliced[i].b;
    if (prevS > 0 && curS > 0 && prevB > 0 && curB > 0) {
      retS.push((curS - prevS) / prevS);
      retB.push((curB - prevB) / prevB);
    }
  }

  const n = retS.length;
  if (n < 10) {
    return {
      ...EMPTY_PAIR_STATS,
      excess24hPct,
      sampleCount: sliced.length,
    };
  }

  let meanS = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) {
    meanS += retS[i];
    meanB += retB[i];
  }
  meanS /= n;
  meanB /= n;

  let cov = 0;
  let varB = 0;
  let varS = 0;
  for (let i = 0; i < n; i++) {
    const ds = retS[i] - meanS;
    const db = retB[i] - meanB;
    cov += ds * db;
    varB += db * db;
    varS += ds * ds;
  }

  const beta = varB > 1e-12 ? cov / varB : null;
  const denom = Math.sqrt(varB * varS);
  const corr = denom > 1e-12 ? Math.max(-1, Math.min(1, cov / denom)) : null;
  const rSquaredPct = corr !== null ? corr * corr * 100 : null;

  const first = sliced[0];
  const last = sliced[sliced.length - 1];
  const stockWinRetPct = first.s > 0 ? ((last.s - first.s) / first.s) * 100 : null;
  const benchWinRetPct = first.b > 0 ? ((last.b - first.b) / first.b) * 100 : null;
  const windowExcessPct =
    stockWinRetPct !== null && benchWinRetPct !== null
      ? stockWinRetPct - benchWinRetPct
      : null;

  const jensenAlphaPct =
    stockWinRetPct !== null && benchWinRetPct !== null && beta !== null
      ? stockWinRetPct - beta * benchWinRetPct
      : null;

  const rsSeries: number[] = [];
  for (const pt of sliced) {
    const sRel = pt.s / first.s;
    const bRel = pt.b / first.b;
    if (bRel > 0) rsSeries.push((sRel / bRel) * 100);
  }
  const rsRatio = rsSeries.at(-1) ?? null;
  const baselineLen = Math.min(30, rsSeries.length);
  const baselineSlice = rsSeries.slice(-baselineLen);
  const rsSma =
    baselineSlice.length > 0
      ? baselineSlice.reduce((acc, v) => acc + v, 0) / baselineSlice.length
      : 0;
  const mansfieldRsPct =
    rsRatio !== null && rsSma > 0 ? ((rsRatio - rsSma) / rsSma) * 100 : null;

  let regime: BenchmarkRegime = "pending";
  const primaryDay = excess24hPct ?? windowExcessPct;
  const primaryTrend = mansfieldRsPct ?? windowExcessPct;
  if (primaryDay !== null && primaryTrend !== null) {
    if (primaryDay > 0 && primaryTrend > 0) regime = "rs_leader";
    else if (primaryDay > 0 && primaryTrend <= 0) regime = "emerging_rs";
    else if (primaryDay <= 0 && primaryTrend > 0) regime = "fading_rs";
    else regime = "laggard";
  }

  return {
    beta,
    corr,
    rSquaredPct,
    excess24hPct,
    windowExcessPct,
    jensenAlphaPct,
    rsRatio,
    mansfieldRsPct,
    rsRank: null,
    sampleCount: sliced.length,
    regime,
  };
}

function assignPercentileRanks(
  items: StockBenchmarkRow[],
  selector: (item: StockBenchmarkRow) => PairBenchmarkStats,
): void {
  const scored: Array<{ stats: PairBenchmarkStats; score: number }> = [];

  for (const item of items) {
    const st = selector(item);
    if (st.mansfieldRsPct === null && st.excess24hPct === null && st.windowExcessPct === null) {
      continue;
    }
    const score =
      (st.mansfieldRsPct ?? 0) * 0.45 +
      (st.excess24hPct ?? 0) * 0.35 +
      (st.windowExcessPct ?? 0) * 0.2;
    scored.push({ stats: st, score });
  }

  if (scored.length === 0) return;
  scored.sort((a, b) => a.score - b.score);

  if (scored.length === 1) {
    scored[0].stats.rsRank = 99;
    return;
  }

  for (let i = 0; i < scored.length; i++) {
    const pct = Math.round(1 + (i / (scored.length - 1)) * 98);
    scored[i].stats.rsRank = Math.max(1, Math.min(99, pct));
  }
}

/**
 * Evaluates all HIP-3 stocks against both Nasdaq (`xyz:XYZ100`) and S&P 500 (`xyz:SP500`)
 * and assigns cross-sectional 1-99 RS percentile ranks.
 */
export function buildBenchmarkRows(
  rows: ScannerTickerRow[],
  getCandles: (symbol: string) => SimpleCandle[],
  lookbackBars: BenchmarkLookback = 96,
): {
  ndxRow: ScannerTickerRow | null;
  spxRow: ScannerTickerRow | null;
  items: StockBenchmarkRow[];
} {
  const { ndxRow, spxRow } = findBenchmarkRows(rows);
  const ndxCandles = ndxRow ? getCandles(ndxRow.meta.symbol) : [];
  const spxCandles = spxRow ? getCandles(spxRow.meta.symbol) : [];

  const items: StockBenchmarkRow[] = [];
  for (const row of rows) {
    const base = row.meta.baseSymbol.toUpperCase();
    // Skip benchmarks themselves from stock rankings
    if (base === "XYZ100" || base === "SP500") continue;

    const stockCandles = getCandles(row.meta.symbol);
    const vsNdx = ndxRow
      ? computePairBenchmarkStats(
          stockCandles,
          row.markPx,
          row.change24hPct,
          ndxCandles,
          ndxRow.markPx,
          ndxRow.change24hPct,
          lookbackBars,
        )
      : { ...EMPTY_PAIR_STATS };
    const vsSpx = spxRow
      ? computePairBenchmarkStats(
          stockCandles,
          row.markPx,
          row.change24hPct,
          spxCandles,
          spxRow.markPx,
          spxRow.change24hPct,
          lookbackBars,
        )
      : { ...EMPTY_PAIR_STATS };

    items.push({ row, vsNdx, vsSpx });
  }

  assignPercentileRanks(items, (it) => it.vsNdx);
  assignPercentileRanks(items, (it) => it.vsSpx);

  return { ndxRow, spxRow, items };
}

export function getFocusStats(
  item: StockBenchmarkRow,
  focus: BenchmarkFocus,
): PairBenchmarkStats {
  return focus === "SP500" ? item.vsSpx : item.vsNdx;
}

export function matchesBenchmarkPreset(
  item: StockBenchmarkRow,
  preset: BenchmarkPreset,
  focus: BenchmarkFocus,
  minVolumeUsd: number,
  query: string,
): boolean {
  if (item.row.dayNtlVlm < minVolumeUsd) return false;

  const q = query.trim().toLowerCase();
  if (q) {
    const hay = `${item.row.meta.symbol} ${item.row.meta.baseSymbol} ${item.row.meta.dex}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }

  const st = getFocusStats(item, focus);
  switch (preset) {
    case "rs_leaders":
      return (
        st.regime === "rs_leader" ||
        ((st.rsRank ?? 0) >= 75 && (st.excess24hPct ?? 0) > 0)
      );
    case "high_beta_outperformers":
      return (
        st.beta !== null &&
        st.beta > 1.15 &&
        (st.excess24hPct ?? st.windowExcessPct ?? 0) > 0
      );
    case "defensive_alpha":
      return (
        st.beta !== null &&
        st.beta >= 0 &&
        st.beta <= 0.9 &&
        (st.excess24hPct ?? st.windowExcessPct ?? 0) > 0
      );
    case "positive_jensen_alpha":
      return (
        st.jensenAlphaPct !== null &&
        st.jensenAlphaPct > 0 &&
        (st.excess24hPct ?? 0) > 0
      );
    case "laggards":
      return st.regime === "laggard";
    case "uncorrelated":
      return st.rSquaredPct !== null && st.rSquaredPct < 25;
    default:
      return true;
  }
}

