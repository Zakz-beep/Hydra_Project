"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowUpDown,
  ArrowUpRight,
  Compass,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  TrendingDown,
  TrendingUp,
  Wifi,
} from "lucide-react";
import type { ChartLayout } from "../../lib/supercharts";
import { layoutUrl, readLayouts, workspaceKey, writeLayouts } from "../../lib/supercharts";
import {
  BENCHMARK_LOOKBACKS,
  BENCHMARK_TIMEFRAMES,
  BenchmarkFocus,
  BenchmarkLookback,
  BenchmarkPreset,
  BenchmarkRegime,
  StockBenchmarkRow,
  buildBenchmarkRows,
  getFocusStats,
  matchesBenchmarkPreset,
} from "../../lib/hyperliquid/scannerBenchmark";
import { EmaConfig, ScannerTimeframe } from "../../lib/hyperliquid/scannerEma";
import {
  Hip3AssetCategory,
  dedupeContractsByLiquidity,
} from "../../lib/hyperliquid/scannerUniverse";
import {
  HyperliquidScannerEngine,
  ScannerStreamEvent,
} from "../../lib/hyperliquid/scannerStream";

type BenchmarkSortCol =
  | "rsRank"
  | "excess24hFocus"
  | "mansfieldFocus"
  | "jensenAlphaFocus"
  | "betaNdx"
  | "betaSpx"
  | "excessNdx"
  | "excessSpx"
  | "rSquared"
  | "dayNtlVlm"
  | "change24hPct"
  | "symbol";

const WATCHLIST_KEY = "vrp.hl.scanner.watchlist.v1";
const DEFAULT_EMA: EmaConfig = { fastPeriod: 9, slowPeriod: 21, trendPeriod: 50 };

const CATEGORY_LABEL: Record<Hip3AssetCategory, { text: string; cls: string }> = {
  us_stock: {
    text: "US Stock",
    cls: "border-cyan-500/30 bg-cyan-500/10 text-cyan-300",
  },
  global_stock: {
    text: "Global Stock",
    cls: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  },
  etf_index: {
    text: "ETF / Index",
    cls: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  },
  pre_ipo: {
    text: "Pre-IPO",
    cls: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  },
  macro_non_stock: {
    text: "FX / Macro",
    cls: "border-zinc-700 bg-zinc-800/70 text-zinc-300",
  },
};

const controlCls =
  "rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus-visible:outline focus-visible:outline-cyan-400";

function fmtUsdCompact(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return "$0";
  return `$${new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(v)}`;
}

function fmtPrice(v: number | null): string {
  if (v === null || !Number.isFinite(v) || v <= 0) return "—";
  if (v >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (v >= 10) return v.toFixed(2);
  return v.toFixed(4);
}

function fmtPct(v: number | null, decimals = 2): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(decimals)}%`;
}

function fmtBeta(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(2)}x`;
}

function regimeBadge(regime: BenchmarkRegime): { text: string; cls: string } {
  switch (regime) {
    case "rs_leader":
      return {
        text: "RS LEADER",
        cls: "border-emerald-500/50 bg-emerald-950/60 text-emerald-300",
      };
    case "emerging_rs":
      return {
        text: "EMERGING RS",
        cls: "border-cyan-500/50 bg-cyan-950/50 text-cyan-300",
      };
    case "fading_rs":
      return {
        text: "FADING RS",
        cls: "border-amber-500/50 bg-amber-950/40 text-amber-200",
      };
    case "laggard":
      return {
        text: "LAGGARD",
        cls: "border-rose-500/50 bg-rose-950/60 text-rose-300",
      };
    default:
      return {
        text: "WARMING…",
        cls: "border-zinc-800 bg-zinc-900 text-zinc-500",
      };
  }
}

interface ScatterPlotProps {
  items: StockBenchmarkRow[];
  focus: BenchmarkFocus;
  onSelectSymbol: (symbol: string) => void;
}

function BetaVsRsScatter({ items, focus, onSelectSymbol }: ScatterPlotProps) {
  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null);

  const points = useMemo(() => {
    const valid: Array<{
      item: StockBenchmarkRow;
      beta: number;
      excess: number;
      rsRank: number;
    }> = [];
    for (const it of items) {
      const st = getFocusStats(it, focus);
      const excess = st.excess24hPct ?? st.windowExcessPct;
      if (st.beta === null || excess === null) continue;
      valid.push({
        item: it,
        beta: Math.max(-0.5, Math.min(3.0, st.beta)),
        excess: Math.max(-15, Math.min(15, excess)),
        rsRank: st.rsRank ?? 50,
      });
    }
    return valid.slice(0, 40);
  }, [items, focus]);

  const W = 720;
  const H = 250;
  const padL = 48;
  const padR = 22;
  const padT = 22;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const { minB, maxB, maxAbsE } = useMemo(() => {
    let mnB = 0;
    let mxB = 2.0;
    let mxE = 3.0;
    for (const p of points) {
      if (p.beta < mnB) mnB = Math.floor(p.beta * 2) / 2;
      if (p.beta > mxB) mxB = Math.min(3.0, Math.ceil(p.beta * 2) / 2);
      if (Math.abs(p.excess) > mxE) mxE = Math.min(15, Math.ceil(Math.abs(p.excess)));
    }
    if (mnB > 0.5) mnB = 0;
    return { minB: mnB, maxB: Math.max(1.5, mxB), maxAbsE: Math.max(2, mxE) };
  }, [points]);

  const xFor = (b: number) => padL + ((b - minB) / Math.max(0.1, maxB - minB)) * plotW;
  const yFor = (e: number) => padT + ((maxAbsE - e) / (2 * maxAbsE)) * plotH;

  const xUnity = xFor(1.0);
  const yZero = yFor(0);

  const hovered = useMemo(() => {
    if (!points.length) return null;
    if (hoveredSymbol) {
      return points.find((p) => p.item.row.meta.symbol === hoveredSymbol) ?? points[0];
    }
    return points[0];
  }, [points, hoveredSymbol]);

  const benchTitle = focus === "SP500" ? "xyz:SP500 (S&P 500)" : "xyz:XYZ100 (Nasdaq-100)";

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/35 p-3.5 sm:p-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
            Beta vs Excess Return Quadrant ({benchTitle})
          </h3>
          <p className="text-[11px] text-zinc-400">
            Sumbu X = Sensitivitas Beta (β = 1.0 garis netral) · Sumbu Y = Outperformance vs Indeks (%)
          </p>
        </div>

        {hovered && (
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-300">
            <strong className="text-cyan-300">{hovered.item.row.meta.baseSymbol}</strong> · β{" "}
            {hovered.beta.toFixed(2)}x · Excess{" "}
            <span className={hovered.excess >= 0 ? "text-emerald-400" : "text-rose-400"}>
              {fmtPct(hovered.excess)}
            </span>{" "}
            · RS Rank {hovered.rsRank}
          </div>
        )}
      </div>

      {points.length === 0 ? (
        <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-zinc-800 text-xs text-zinc-500">
          Menghitung regresi Beta &amp; Relative Strength terhadap {benchTitle}…
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`Beta versus Excess Return scatter plot benchmarked against ${benchTitle}`}
            className="h-auto w-full min-w-[460px]"
          >
            {/* Subtle quadrant tints */}
            <rect
              x={xUnity}
              y={padT}
              width={Math.max(0, padL + plotW - xUnity)}
              height={Math.max(0, yZero - padT)}
              fill="rgba(16, 185, 129, 0.05)"
            />
            <rect
              x={padL}
              y={padT}
              width={Math.max(0, xUnity - padL)}
              height={Math.max(0, yZero - padT)}
              fill="rgba(6, 182, 212, 0.04)"
            />
            <rect
              x={xUnity}
              y={yZero}
              width={Math.max(0, padL + plotW - xUnity)}
              height={Math.max(0, padT + plotH - yZero)}
              fill="rgba(244, 63, 94, 0.05)"
            />

            {/* Outer plot box */}
            <rect
              x={padL}
              y={padT}
              width={plotW}
              height={plotH}
              fill="none"
              stroke="#27272a"
              strokeWidth={1}
            />

            {/* Reference axes: Beta = 1.0 & Excess = 0% */}
            <line
              x1={xUnity}
              y1={padT}
              x2={xUnity}
              y2={padT + plotH}
              stroke="#52525b"
              strokeDasharray="4 4"
            />
            <line
              x1={padL}
              y1={yZero}
              x2={padL + plotW}
              y2={yZero}
              stroke="#52525b"
              strokeDasharray="4 4"
            />

            {/* Quadrant tags */}
            <text x={padL + 8} y={padT + 14} fill="#67e8f9" fontSize={9}>
              DEFENSIVE ALPHA (Low β, +Alpha)
            </text>
            <text x={padL + plotW - 8} y={padT + 14} textAnchor="end" fill="#6ee7b7" fontSize={9}>
              HIGH-β LEADERS (β&gt;1, +Alpha)
            </text>
            <text x={padL + 8} y={padT + plotH - 8} fill="#a1a1aa" fontSize={9}>
              LAGGARDS (Low β, −Alpha)
            </text>
            <text x={padL + plotW - 8} y={padT + plotH - 8} textAnchor="end" fill="#fda4af" fontSize={9}>
              HIGH-β DRAG (β&gt;1, −Alpha)
            </text>

            {/* Axis labels */}
            <text x={padL - 6} y={yZero + 3} textAnchor="end" fill="#a1a1aa" fontSize={9}>
              0%
            </text>
            <text x={padL - 6} y={padT + 8} textAnchor="end" fill="#6ee7b7" fontSize={9}>
              +{maxAbsE}%
            </text>
            <text x={padL - 6} y={padT + plotH} textAnchor="end" fill="#fda4af" fontSize={9}>
              -{maxAbsE}%
            </text>
            <text x={xUnity} y={H - 8} textAnchor="middle" fill="#a1a1aa" fontSize={9}>
              β = 1.00x
            </text>
            <text x={padL} y={H - 8} textAnchor="start" fill="#71717a" fontSize={9}>
              β {minB.toFixed(1)}x
            </text>
            <text x={padL + plotW} y={H - 8} textAnchor="end" fill="#71717a" fontSize={9}>
              β {maxB.toFixed(1)}x
            </text>

            {/* Stock points */}
            {points.map((pt, idx) => {
              const cx = xFor(pt.beta);
              const cy = yFor(pt.excess);
              const sym = pt.item.row.meta.baseSymbol;
              const isHover = hovered?.item.row.meta.symbol === pt.item.row.meta.symbol;
              const dotColor =
                pt.excess >= 0
                  ? pt.beta > 1
                    ? "#34d399"
                    : "#22d3ee"
                  : pt.beta > 1
                    ? "#fb7185"
                    : "#f59e0b";
              const showLabel = isHover || idx < 12;

              return (
                <g
                  key={pt.item.row.meta.symbol}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredSymbol(pt.item.row.meta.symbol)}
                  onClick={() => onSelectSymbol(pt.item.row.meta.baseSymbol)}
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isHover ? 6.5 : 4.5}
                    fill={dotColor}
                    fillOpacity={isHover ? 0.95 : 0.78}
                    stroke={isHover ? "#ffffff" : "#09090b"}
                    strokeWidth={1.2}
                  />
                  {showLabel && (
                    <text
                      x={cx}
                      y={cy - 8}
                      textAnchor="middle"
                      fill={isHover ? "#f4f4f5" : "#d4d4d8"}
                      fontSize={9}
                      fontWeight={isHover ? 700 : 500}
                    >
                      {sym}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}

interface HyperliquidBenchmarkScannerProps {
  onOpenLayout?: (layout: ChartLayout) => void;
}

function HyperliquidBenchmarkScanner({
  onOpenLayout,
}: HyperliquidBenchmarkScannerProps) {
  const router = useRouter();
  const engineRef = useRef<HyperliquidScannerEngine | null>(null);

  const [focusBenchmark, setFocusBenchmark] = useState<BenchmarkFocus>("XYZ100");
  const [timeframe, setTimeframe] = useState<ScannerTimeframe>("1h");
  const [lookbackBars, setLookbackBars] = useState<BenchmarkLookback>(96);

  const [dexFilter, setDexFilter] = useState<string>("all");
  const [includeMacro, setIncludeMacro] = useState(false);
  const [dedupeVenues, setDedupeVenues] = useState(true);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [watchlist, setWatchlist] = useState<string[]>([
    "xyz:XYZ100",
    "xyz:SP500",
    "xyz:NVDA",
    "xyz:TSLA",
    "xyz:AAPL",
    "xyz:MSFT",
  ]);

  const [preset, setPreset] = useState<BenchmarkPreset>("all");
  const [minVolumeUsd, setMinVolumeUsd] = useState<number>(0);
  const [query, setQuery] = useState("");
  const [sortCol, setSortCol] = useState<BenchmarkSortCol>("rsRank");
  const [sortAsc, setSortAsc] = useState(false);
  const [reloading, setReloading] = useState(false);

  const [streamState, setStreamState] = useState<ScannerStreamEvent>({
    status: "Connecting",
    universe: null,
    rows: [],
    emaReadyCount: 0,
    vwapReadyCount: 0,
    emaTargetCount: 0,
    candleRevision: 0,
    lastTickAt: null,
    error: null,
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(WATCHLIST_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) {
          setWatchlist(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Priority ensures xyz:XYZ100 and xyz:SP500 always warm up in the very first batch
  const prioritySymbols = useMemo(() => {
    const merged = ["xyz:XYZ100", "xyz:SP500", ...watchlist];
    return Array.from(new Set(merged));
  }, [watchlist]);

  useEffect(() => {
    const engine = new HyperliquidScannerEngine(timeframe, DEFAULT_EMA);
    engineRef.current = engine;
    const unsub = engine.subscribe((ev) => setStreamState(ev));
    return () => {
      unsub();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setParameters(timeframe, DEFAULT_EMA, prioritySymbols);
  }, [timeframe, prioritySymbols]);

  const toggleWatch = useCallback((symbol: string) => {
    setWatchlist((prev) => {
      const next = prev.includes(symbol)
        ? prev.filter((s) => s !== symbol)
        : [symbol, ...prev];
      try {
        localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const openStockChart = useCallback(
    (item: StockBenchmarkRow) => {
      const { symbol, dex, collateral, category } = item.row.meta;
      const chartInterval = timeframe === "1d" ? "1d" : timeframe;
      const layoutName = `${symbol} · RS/${focusBenchmark}`;
      try {
        const layouts = readLayouts();
        const existing = layouts.find((l) => l.ticker === symbol);
        if (existing) {
          const updated = layouts.map((l) =>
            l.id === existing.id
              ? { ...l, interval: chartInterval, updatedAt: Date.now() }
              : l,
          );
          writeLayouts(updated);
          if (onOpenLayout) onOpenLayout({ ...existing, interval: chartInterval });
          else router.push(layoutUrl({ ...existing, interval: chartInterval }));
          return;
        }
        const newId = crypto.randomUUID();
        const newLayout: ChartLayout = {
          id: newId,
          name: layoutName.slice(0, 75),
          ticker: symbol,
          interval: chartInterval,
          updatedAt: Date.now(),
          favorite: false,
        };
        localStorage.setItem(
          workspaceKey(newId),
          JSON.stringify({
            version: 1,
            name: newLayout.name,
            instrument: {
              provider: "hyperliquid",
              symbol,
              name: `${item.row.meta.baseSymbol} perpetual · ${dex.toUpperCase()} / ${CATEGORY_LABEL[category].text}`,
              venue: dex,
              collateral,
            },
            interval: chartInterval,
          }),
        );
        writeLayouts([newLayout, ...layouts]);
        if (onOpenLayout) onOpenLayout(newLayout);
        else router.push(layoutUrl(newLayout));
      } catch {
        router.push(`/?view=gp&ticker=${encodeURIComponent(symbol)}`);
      }
    },
    [focusBenchmark, onOpenLayout, router, timeframe],
  );

  // Scoped rows keeping benchmark indices intact before separation inside buildBenchmarkRows
  const scopedRows = useMemo(() => {
    const baseFiltered = streamState.rows.filter((r) => {
      const base = r.meta.baseSymbol.toUpperCase();
      if (base === "XYZ100" || base === "SP500") return true;
      if (!includeMacro && r.meta.category === "macro_non_stock") return false;
      if (dexFilter !== "all" && r.meta.dex !== dexFilter) return false;
      return true;
    });

    if (!dedupeVenues || dexFilter !== "all") return baseFiltered;

    const volMap = new Map<string, number>();
    const bySym = new Map<string, (typeof baseFiltered)[number]>();
    for (const r of baseFiltered) {
      volMap.set(r.meta.symbol, r.dayNtlVlm);
      bySym.set(r.meta.symbol, r);
    }
    const kept = dedupeContractsByLiquidity(
      baseFiltered.map((r) => r.meta),
      volMap,
    );
    return kept.map((m) => bySym.get(m.symbol)!).filter(Boolean);
  }, [streamState.rows, includeMacro, dexFilter, dedupeVenues]);

  // Recompute Relative Strength & Beta vs xyz:XYZ100 and xyz:SP500
  const benchmarkData = useMemo(() => {
    // Depend explicitly on candleRevision so new candle batches re-trigger regression cleanly
    const _rev = streamState.candleRevision ?? 0;
    void _rev;
    return buildBenchmarkRows(
      scopedRows,
      (sym) => engineRef.current?.getCandles(sym, timeframe) ?? [],
      lookbackBars,
    );
  }, [scopedRows, timeframe, lookbackBars, streamState.candleRevision]);

  const filteredItems = useMemo(() => {
    const watchSet = new Set(watchlist);
    const list = benchmarkData.items.filter((item) => {
      if (watchlistOnly && !watchSet.has(item.row.meta.symbol)) return false;
      return matchesBenchmarkPreset(item, preset, focusBenchmark, minVolumeUsd, query);
    });

    const getVal = (it: StockBenchmarkRow): number | string | null => {
      const st = getFocusStats(it, focusBenchmark);
      switch (sortCol) {
        case "symbol":
          return it.row.meta.baseSymbol;
        case "rsRank":
          return st.rsRank;
        case "excess24hFocus":
          return st.excess24hPct;
        case "mansfieldFocus":
          return st.mansfieldRsPct;
        case "jensenAlphaFocus":
          return st.jensenAlphaPct;
        case "betaNdx":
          return it.vsNdx.beta;
        case "betaSpx":
          return it.vsSpx.beta;
        case "excessNdx":
          return it.vsNdx.excess24hPct;
        case "excessSpx":
          return it.vsSpx.excess24hPct;
        case "rSquared":
          return st.rSquaredPct;
        case "dayNtlVlm":
          return it.row.dayNtlVlm;
        case "change24hPct":
          return it.row.change24hPct;
      }
    };

    return [...list].sort((a, b) => {
      const av = getVal(a);
      const bv = getVal(b);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === "string" && typeof bv === "string") {
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      const diff = Number(av) - Number(bv);
      return sortAsc ? diff : -diff;
    });
  }, [
    benchmarkData.items,
    watchlist,
    watchlistOnly,
    preset,
    focusBenchmark,
    minVolumeUsd,
    query,
    sortCol,
    sortAsc,
  ]);

  const summary = useMemo(() => {
    let alignedCount = 0;
    let outperformingDay = 0;
    let highBetaLeaders = 0;
    let topRsItem: StockBenchmarkRow | null = null;

    for (const it of benchmarkData.items) {
      const st = getFocusStats(it, focusBenchmark);
      if (st.beta !== null) alignedCount += 1;
      if ((st.excess24hPct ?? 0) > 0) outperformingDay += 1;
      if (st.beta !== null && st.beta > 1.15 && (st.excess24hPct ?? 0) > 0) {
        highBetaLeaders += 1;
      }
      const score = st.rsRank ?? -1;
      const topScore = topRsItem ? (getFocusStats(topRsItem, focusBenchmark).rsRank ?? -1) : -1;
      if (score > topScore) topRsItem = it;
    }

    return { alignedCount, outperformingDay, highBetaLeaders, topRsItem };
  }, [benchmarkData.items, focusBenchmark]);

  const toggleSort = (col: BenchmarkSortCol) => {
    if (sortCol === col) setSortAsc((p) => !p);
    else {
      setSortCol(col);
      setSortAsc(col === "symbol");
    }
  };

  const handleRefresh = async () => {
    if (!engineRef.current) return;
    setReloading(true);
    try {
      await engineRef.current.refreshAll();
    } finally {
      setReloading(false);
    }
  };

  const activeDexs = streamState.universe?.activeDexs ?? ["xyz", "para", "io"];
  const watchSet = new Set(watchlist);
  const ndxRow = benchmarkData.ndxRow;
  const spxRow = benchmarkData.spxRow;

  return (
    <section
      aria-label="Hyperliquid HIP-3 Relative Strength and Beta Benchmark Screener"
      className="min-w-0 space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 font-mono sm:p-5"
    >
      {/* Header + WebSocket Status */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-cyan-400">
            <Compass size={13} />
            Hyperliquid HIP-3 · Cross-Sectional Relative Strength &amp; Beta
          </p>
          <h2 className="mt-1 text-lg font-semibold text-zinc-100 sm:text-xl">
            RS &amp; Beta Index Benchmark Screener
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Ukur <strong>Beta (β)</strong>, <strong>Mansfield RS</strong>,{" "}
            <strong>RS Rank (1–99)</strong>, <strong>Excess Return</strong>, &amp;{" "}
            <strong>Jensen α</strong> seluruh stock perpetual HIP-3 terhadap{" "}
            <strong>xyz:XYZ100 (Nasdaq-100)</strong> &amp; <strong>xyz:SP500 (S&amp;P 500)</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span
            role="status"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 ${
              streamState.status === "Live"
                ? "border-emerald-700/70 bg-emerald-950/40 text-emerald-300"
                : streamState.status === "Error"
                  ? "border-rose-700/70 bg-rose-950/40 text-rose-300"
                  : "border-amber-700/70 bg-amber-950/40 text-amber-300"
            }`}
          >
            <Wifi size={12} />
            WS: {streamState.status}
          </span>
          <span className="rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-zinc-300">
            Aligned: {summary.alignedCount} / {benchmarkData.items.length}
          </span>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={reloading}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-zinc-200 hover:border-cyan-500/60 hover:text-cyan-300 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={12} className={reloading ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>
      </div>

      {streamState.error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-800/70 bg-rose-950/30 p-3 text-xs text-rose-200"
        >
          {streamState.error}
        </div>
      )}

      {/* Benchmark Live Cards + Breadth Summary */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div
          className={`min-w-0 rounded-lg border p-3.5 ${
            focusBenchmark === "XYZ100"
              ? "border-cyan-500/50 bg-cyan-950/20"
              : "border-zinc-800 bg-zinc-900/50"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wider text-cyan-300">
              xyz:XYZ100 · Nasdaq-100
            </span>
            {focusBenchmark === "XYZ100" && (
              <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] text-cyan-200">
                ACTIVE
              </span>
            )}
          </div>
          <p className="mt-1 text-xl font-semibold text-zinc-100">
            {ndxRow ? `$${fmtPrice(ndxRow.markPx)}` : "—"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            <span
              className={
                (ndxRow?.change24hPct ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
              }
            >
              {fmtPct(ndxRow?.change24hPct ?? null)} 24h
            </span>{" "}
            · Vol {fmtUsdCompact(ndxRow?.dayNtlVlm ?? 0)}
          </p>
        </div>

        <div
          className={`min-w-0 rounded-lg border p-3.5 ${
            focusBenchmark === "SP500"
              ? "border-cyan-500/50 bg-cyan-950/20"
              : "border-zinc-800 bg-zinc-900/50"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wider text-violet-300">
              xyz:SP500 · S&amp;P 500
            </span>
            {focusBenchmark === "SP500" && (
              <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] text-cyan-200">
                ACTIVE
              </span>
            )}
          </div>
          <p className="mt-1 text-xl font-semibold text-zinc-100">
            {spxRow ? `$${fmtPrice(spxRow.markPx)}` : "—"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            <span
              className={
                (spxRow?.change24hPct ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
              }
            >
              {fmtPct(spxRow?.change24hPct ?? null)} 24h
            </span>{" "}
            · Vol {fmtUsdCompact(spxRow?.dayNtlVlm ?? 0)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-400">
            <TrendingUp size={12} className="text-emerald-400" />
            Beat {focusBenchmark} (24h)
          </p>
          <p className="mt-1 text-xl font-semibold text-emerald-300">
            {benchmarkData.items.length > 0
              ? `${Math.round((summary.outperformingDay / benchmarkData.items.length) * 100)}% Outperf`
              : "—"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {summary.outperformingDay} beat · {summary.highBetaLeaders} High-β leaders
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-400">
            <Activity size={12} className="text-amber-300" />
            Top RS Leader ({focusBenchmark})
          </p>
          <p className="mt-1 truncate text-xl font-semibold text-zinc-100">
            {summary.topRsItem ? summary.topRsItem.row.meta.symbol : "—"}
          </p>
          <p className="mt-1 text-[11px] text-emerald-400">
            {summary.topRsItem
              ? `RS ${getFocusStats(summary.topRsItem, focusBenchmark).rsRank ?? "—"} · ${fmtPct(
                  getFocusStats(summary.topRsItem, focusBenchmark).excess24hPct,
                )} · β ${fmtBeta(getFocusStats(summary.topRsItem, focusBenchmark).beta)}`
              : "Menunggu kalkulasi…"}
          </p>
        </div>
      </div>

      {/* Beta vs Relative Strength Quadrant Plot */}
      <BetaVsRsScatter
        items={filteredItems}
        focus={focusBenchmark}
        onSelectSymbol={(base) => setQuery(base)}
      />

      {/* Benchmark Controls & Presets */}
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 text-[11px] text-zinc-400">
              <SlidersHorizontal size={12} className="text-cyan-400" />
              Index
            </span>
            <div
              className="flex gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5"
              role="group"
              aria-label="Primary benchmark index"
            >
              {(
                [
                  ["XYZ100", "XYZ100 (Nasdaq)"],
                  ["SP500", "SP500 (S&P 500)"],
                ] as [BenchmarkFocus, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={focusBenchmark === key}
                  onClick={() => setFocusBenchmark(key)}
                  className={`rounded px-2.5 py-1 text-xs cursor-pointer ${
                    focusBenchmark === key
                      ? "bg-zinc-800 text-cyan-300"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              className="flex gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5"
              role="group"
              aria-label="Benchmark regression timeframe"
            >
              {BENCHMARK_TIMEFRAMES.map((tf) => (
                <button
                  key={tf.value}
                  type="button"
                  aria-pressed={timeframe === tf.value}
                  onClick={() => setTimeframe(tf.value)}
                  className={`rounded px-2 py-1 text-xs cursor-pointer ${
                    timeframe === tf.value
                      ? "bg-zinc-800 text-cyan-300"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-1 text-[11px] text-zinc-400">
              Window
              <select
                aria-label="Regression lookback bars"
                value={String(lookbackBars)}
                onChange={(e) => setLookbackBars(Number(e.target.value) as BenchmarkLookback)}
                className={controlCls}
              >
                {BENCHMARK_LOOKBACKS.map((w) => (
                  <option key={w.value} value={w.value}>
                    {w.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative flex items-center">
              <Search size={13} className="pointer-events-none absolute left-2.5 text-zinc-500" />
              <input
                aria-label="Filter benchmarked stock"
                type="search"
                placeholder="Cari NVDA, TSLA, AAPL…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className={`${controlCls} w-44 pl-7`}
              />
            </div>

            <select
              aria-label="Benchmark DEX filter"
              value={dexFilter}
              onChange={(e) => setDexFilter(e.target.value)}
              className={controlCls}
            >
              <option value="all">All HIP-3 DEXs</option>
              {activeDexs.map((d) => (
                <option key={d} value={d}>
                  DEX: {d}
                </option>
              ))}
            </select>

            <select
              aria-label="Benchmark minimum volume"
              value={String(minVolumeUsd)}
              onChange={(e) => setMinVolumeUsd(Number(e.target.value))}
              className={controlCls}
            >
              <option value="0">Vol: All</option>
              <option value="100000">Vol &ge; $100K</option>
              <option value="1000000">Vol &ge; $1M</option>
              <option value="10000000">Vol &ge; $10M</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="RS and Beta presets">
            {(
              [
                ["all", "All Stocks"],
                ["rs_leaders", "RS Leaders"],
                ["high_beta_outperformers", "High-β Outperformers (β>1.15)"],
                ["defensive_alpha", "Defensive Alpha (β≤0.90)"],
                ["positive_jensen_alpha", "True Jensen α > 0"],
                ["laggards", "RS Laggards"],
                ["uncorrelated", "Low Corr (R²<25%)"],
              ] as [BenchmarkPreset, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={preset === key}
                onClick={() => setPreset(key)}
                className={`rounded border px-2.5 py-1 cursor-pointer ${
                  preset === key
                    ? "border-cyan-500/60 bg-cyan-500/15 text-cyan-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-zinc-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={watchlistOnly}
                onChange={(e) => setWatchlistOnly(e.target.checked)}
                className="accent-cyan-400"
              />
              Watchlist ({watchlist.length})
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={dedupeVenues}
                onChange={(e) => setDedupeVenues(e.target.checked)}
                className="accent-cyan-400"
              />
              Best venue/ticker
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeMacro}
                onChange={(e) => setIncludeMacro(e.target.checked)}
                className="accent-cyan-400"
              />
              +FX/Cmdty
            </label>
          </div>
        </div>
      </div>

      {/* Benchmark Comparison Table */}
      <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/30">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2.5 text-[11px] text-zinc-400">
          <span>
            Menampilkan <strong className="text-zinc-200">{filteredItems.length}</strong> dari{" "}
            {benchmarkData.items.length} saham dibanding{" "}
            <strong className="text-cyan-300">{focusBenchmark}</strong>
          </span>
          <span>
            TF {timeframe} · Window {lookbackBars} bars ·{" "}
            {streamState.lastTickAt
              ? `Last tick ${new Date(streamState.lastTickAt).toLocaleTimeString()}`
              : "Waiting first WS frame…"}
          </span>
        </div>

        <div className="overflow-x-auto" tabIndex={0} aria-label="RS and Beta benchmark table">
          <table className="w-full whitespace-nowrap text-right text-xs">
            <thead className="bg-zinc-950/80 text-zinc-400">
              <tr>
                <th scope="col" className="px-2.5 py-2.5 text-center font-medium">★</th>
                <th scope="col" className="px-3 py-2.5 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("symbol")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Ticker
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-2.5 py-2.5 text-left font-medium">Type</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Mark</th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("change24hPct")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    24h %
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 text-center font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("rsRank")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    RS Rank ({focusBenchmark})
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("betaNdx")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    β vs NDX
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("betaSpx")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    β vs SPX
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("excessNdx")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Excess vs NDX
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("excessSpx")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Excess vs SPX
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("mansfieldFocus")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Mansfield RS
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("jensenAlphaFocus")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Jensen α
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-2.5 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("rSquared")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    R²
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 text-center font-medium">RS Regime</th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("dayNtlVlm")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    24h Vol
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">Chart</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((item) => {
                const { row, vsNdx, vsSpx } = item;
                const focusSt = getFocusStats(item, focusBenchmark);
                const cat = CATEGORY_LABEL[row.meta.category];
                const badge = regimeBadge(focusSt.regime);
                const pinned = watchSet.has(row.meta.symbol);

                return (
                  <tr
                    key={row.meta.symbol}
                    className="border-t border-zinc-800/80 text-zinc-200 hover:bg-zinc-800/35"
                  >
                    <td className="px-2.5 py-2 text-center">
                      <button
                        type="button"
                        aria-label={`Watchlist ${row.meta.symbol}`}
                        aria-pressed={pinned}
                        onClick={() => toggleWatch(row.meta.symbol)}
                        className={`cursor-pointer ${
                          pinned ? "text-amber-300" : "text-zinc-600 hover:text-zinc-300"
                        }`}
                      >
                        <Star size={13} fill={pinned ? "currentColor" : "none"} />
                      </button>
                    </td>
                    <td className="px-3 py-2 text-left">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-zinc-100">{row.meta.baseSymbol}</span>
                        <span className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400">
                          {row.meta.dex} · {row.meta.maxLeverage}x
                        </span>
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-left">
                      <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] ${cat.cls}`}>
                        {cat.text}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-semibold text-zinc-100">
                      ${fmtPrice(row.markPx)}
                    </td>
                    <td
                      className={`px-3 py-2 font-medium ${
                        (row.change24hPct ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {fmtPct(row.change24hPct)}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {focusSt.rsRank !== null ? (
                        <span
                          className={`inline-block min-w-[34px] rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                            focusSt.rsRank >= 80
                              ? "border-emerald-500/50 bg-emerald-950/60 text-emerald-300"
                              : focusSt.rsRank >= 50
                                ? "border-cyan-500/40 bg-cyan-950/40 text-cyan-300"
                                : "border-rose-500/40 bg-rose-950/40 text-rose-300"
                          }`}
                        >
                          {focusSt.rsRank}
                        </span>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col items-end leading-tight">
                        <span className="text-zinc-200">{fmtBeta(vsNdx.beta)}</span>
                        <span className="text-[10px] text-zinc-500">
                          {vsNdx.corr !== null ? `r ${vsNdx.corr.toFixed(2)}` : "—"}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col items-end leading-tight">
                        <span className="text-zinc-200">{fmtBeta(vsSpx.beta)}</span>
                        <span className="text-[10px] text-zinc-500">
                          {vsSpx.corr !== null ? `r ${vsSpx.corr.toFixed(2)}` : "—"}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col items-end leading-tight">
                        <span
                          className={`font-medium ${
                            vsNdx.excess24hPct === null
                              ? "text-zinc-500"
                              : vsNdx.excess24hPct >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                          }`}
                        >
                          {fmtPct(vsNdx.excess24hPct)}
                        </span>
                        <span className="text-[10px] text-zinc-500">
                          W {fmtPct(vsNdx.windowExcessPct)}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col items-end leading-tight">
                        <span
                          className={`font-medium ${
                            vsSpx.excess24hPct === null
                              ? "text-zinc-500"
                              : vsSpx.excess24hPct >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                          }`}
                        >
                          {fmtPct(vsSpx.excess24hPct)}
                        </span>
                        <span className="text-[10px] text-zinc-500">
                          W {fmtPct(vsSpx.windowExcessPct)}
                        </span>
                      </div>
                    </td>
                    <td
                      className={`px-3 py-2 font-medium ${
                        focusSt.mansfieldRsPct === null
                          ? "text-zinc-500"
                          : focusSt.mansfieldRsPct >= 0
                            ? "text-cyan-300"
                            : "text-rose-300"
                      }`}
                    >
                      {fmtPct(focusSt.mansfieldRsPct)}
                    </td>
                    <td
                      className={`px-3 py-2 font-medium ${
                        focusSt.jensenAlphaPct === null
                          ? "text-zinc-500"
                          : focusSt.jensenAlphaPct >= 0
                            ? "text-emerald-300"
                            : "text-rose-300"
                      }`}
                    >
                      {fmtPct(focusSt.jensenAlphaPct)}
                    </td>
                    <td className="px-2.5 py-2 text-zinc-400">
                      {focusSt.rSquaredPct !== null ? `${focusSt.rSquaredPct.toFixed(0)}%` : "—"}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                      >
                        {focusSt.regime === "rs_leader" && <TrendingUp size={10} />}
                        {focusSt.regime === "laggard" && <TrendingDown size={10} />}
                        {badge.text}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-zinc-200">{fmtUsdCompact(row.dayNtlVlm)}</td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => openStockChart(item)}
                        className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-cyan-300 hover:border-cyan-500 hover:bg-cyan-950/40 cursor-pointer"
                      >
                        Chart
                        <ArrowUpRight size={11} />
                      </button>
                    </td>
                  </tr>
                );
              })}

              {filteredItems.length === 0 && (
                <tr>
                  <td colSpan={16} className="p-8 text-center text-xs text-zinc-400">
                    {streamState.universe
                      ? "Tidak ada saham HIP-3 yang cocok dengan filter RS & Beta saat ini."
                      : "Menghubungkan ke Hyperliquid HIP-3 WebSocket & benchmark xyz:XYZ100 / xyz:SP500…"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-zinc-500">
        Benchmark otomatis memakai kontrak aktif paling likuid untuk{" "}
        <code>xyz:XYZ100</code> (Nasdaq-100) dan <code>xyz:SP500</code> (S&amp;P 500).
        Beta, Korelasi (r), R², Mansfield RS, dan Jensen α dihitung secara live dari return
        candle historis <code>candleSnapshot</code> yang disejajarkan waktunya + update{" "}
        <code>markPx</code> real-time WebSocket <code>allDexsAssetCtxs</code>.
      </p>
    </section>
  );
}

export default memo(HyperliquidBenchmarkScanner);

