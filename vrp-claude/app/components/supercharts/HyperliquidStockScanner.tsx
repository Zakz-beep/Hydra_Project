"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowUpDown,
  ArrowUpRight,
  Flame,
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
  EmaConfig,
  MoverHorizon,
  ScannerPreset,
  ScannerTickerRow,
  ScannerTimeframe,
  SCANNER_TIMEFRAMES,
  clampEmaPeriod,
  computeTopMovers,
  matchesScannerRule,
} from "../../lib/hyperliquid/scannerEma";
import {
  ORB_WINDOWS,
  OrbWindowMinutes,
} from "../../lib/hyperliquid/scannerOrb";
import {
  Hip3AssetCategory,
  dedupeContractsByLiquidity,
} from "../../lib/hyperliquid/scannerUniverse";
import {
  HyperliquidScannerEngine,
  ScannerStreamEvent,
} from "../../lib/hyperliquid/scannerStream";

type SortColumn =
  | "dayNtlVlm"
  | "change24hPct"
  | "delta5mPct"
  | "markPx"
  | "oiUsd"
  | "distFastPct"
  | "distSlowPct"
  | "distGlobalVwapPct"
  | "distRthVwapPct"
  | "distOrHighPct"
  | "distOrMidPct"
  | "fundingAprPct"
  | "spreadBps"
  | "symbol";

const WATCHLIST_KEY = "vrp.hl.scanner.watchlist.v1";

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

function signalBadge(row: ScannerTickerRow): { text: string; cls: string } {
  const { regime, crossSignal } = row.ema;
  if (crossSignal === "golden_cross") {
    return {
      text: "GOLDEN ×",
      cls: "border-emerald-400/60 bg-emerald-500/20 text-emerald-200",
    };
  }
  if (crossSignal === "death_cross") {
    return {
      text: "DEATH ×",
      cls: "border-rose-400/60 bg-rose-500/20 text-rose-200",
    };
  }
  if (crossSignal === "pullback_fast" || crossSignal === "pullback_slow") {
    return {
      text: "NEAR EMA",
      cls: "border-amber-400/50 bg-amber-500/15 text-amber-200",
    };
  }
  if (regime === "bull_stack") {
    return {
      text: "BULL STACK",
      cls: "border-emerald-600/40 bg-emerald-950/50 text-emerald-300",
    };
  }
  if (regime === "bear_stack") {
    return {
      text: "BEAR STACK",
      cls: "border-rose-600/40 bg-rose-950/50 text-rose-300",
    };
  }
  if (regime === "pending") {
    return {
      text: "WARMING…",
      cls: "border-zinc-800 bg-zinc-900 text-zinc-500",
    };
  }
  return {
    text: "MIXED",
    cls: "border-zinc-700 bg-zinc-900 text-zinc-300",
  };
}

function vwapBiasBadge(row: ScannerTickerRow): { text: string; cls: string } {
  switch (row.vwap.vwapBias) {
    case "above_both":
      return {
        text: "> BOTH VWAP",
        cls: "border-emerald-600/50 bg-emerald-950/50 text-emerald-300",
      };
    case "below_both":
      return {
        text: "< BOTH VWAP",
        cls: "border-rose-600/50 bg-rose-950/50 text-rose-300",
      };
    case "above_global":
      return {
        text: "> GLOBAL",
        cls: "border-cyan-600/50 bg-cyan-950/40 text-cyan-300",
      };
    case "above_rth":
      return {
        text: "> RTH",
        cls: "border-amber-500/50 bg-amber-950/40 text-amber-200",
      };
    default:
      return {
        text: "WARMING…",
        cls: "border-zinc-800 bg-zinc-900 text-zinc-500",
      };
  }
}

function orbSignalBadge(row: ScannerTickerRow): { text: string; cls: string } {
  switch (row.orb.signal) {
    case "breakout_high":
      return {
        text: "ORB > HIGH",
        cls: "border-emerald-500/50 bg-emerald-950/60 text-emerald-300",
      };
    case "breakdown_low":
      return {
        text: "ORB < LOW",
        cls: "border-rose-500/50 bg-rose-950/60 text-rose-300",
      };
    case "upper_half":
      return {
        text: "ABOVE MID",
        cls: "border-cyan-500/40 bg-cyan-950/40 text-cyan-300",
      };
    case "lower_half":
      return {
        text: "BELOW MID",
        cls: "border-amber-500/40 bg-amber-950/40 text-amber-200",
      };
    default:
      return {
        text: row.orb.status === "unavailable" ? "≤15m TF" : "WARMING…",
        cls: "border-zinc-800 bg-zinc-900 text-zinc-500",
      };
  }
}

interface HyperliquidStockScannerProps {
  onOpenLayout?: (layout: ChartLayout) => void;
  desktop?: boolean;
}

function HyperliquidStockScanner({
  onOpenLayout,
  desktop = false,
}: HyperliquidStockScannerProps) {
  const router = useRouter();
  const engineRef = useRef<HyperliquidScannerEngine | null>(null);

  const [timeframe, setTimeframe] = useState<ScannerTimeframe>("15m");
  const [orbMinutes, setOrbMinutes] = useState<OrbWindowMinutes>(30);
  const [fastPeriod, setFastPeriod] = useState(9);
  const [slowPeriod, setSlowPeriod] = useState(21);
  const [trendPeriod, setTrendPeriod] = useState(50);

  const [dexFilter, setDexFilter] = useState<string>("all");
  const [includeMacro, setIncludeMacro] = useState(false);
  const [dedupeVenues, setDedupeVenues] = useState(true);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [watchlist, setWatchlist] = useState<string[]>([
    "xyz:NVDA",
    "xyz:TSLA",
    "xyz:AAPL",
    "xyz:SPY",
    "xyz:SP500",
    "xyz:XYZ100",
  ]);

  const [preset, setPreset] = useState<ScannerPreset>("all");
  const [moverHorizon, setMoverHorizon] = useState<MoverHorizon>("24h");
  const [minVolumeUsd, setMinVolumeUsd] = useState<number>(0);
  const [minAbsChange24hPct, setMinAbsChange24hPct] = useState<number>(0);
  const [query, setQuery] = useState("");
  const [sortCol, setSortCol] = useState<SortColumn>("dayNtlVlm");
  const [sortAsc, setSortAsc] = useState(false);
  const [reloading, setReloading] = useState(false);

  const [streamState, setStreamState] = useState<ScannerStreamEvent>({
    status: "Connecting",
    universe: null,
    rows: [],
    emaReadyCount: 0,
    vwapReadyCount: 0,
    emaTargetCount: 0,
    lastTickAt: null,
    error: null,
  });

  // Load saved watchlist once on mount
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

  const emaConfig: EmaConfig = useMemo(
    () => ({
      fastPeriod: clampEmaPeriod(fastPeriod, 9),
      slowPeriod: clampEmaPeriod(slowPeriod, 21),
      trendPeriod: clampEmaPeriod(trendPeriod, 50),
    }),
    [fastPeriod, slowPeriod, trendPeriod],
  );

  // Start WebSocket + EMA engine
  useEffect(() => {
    const engine = new HyperliquidScannerEngine(timeframe, emaConfig, orbMinutes);
    engineRef.current = engine;
    const unsub = engine.subscribe((ev) => setStreamState(ev));
    return () => {
      unsub();
      engineRef.current = null;
    };
    // Run lifecycle once per mount; parameter edits route via setParameters below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setParameters(timeframe, emaConfig, watchlist, orbMinutes);
  }, [timeframe, emaConfig, watchlist, orbMinutes]);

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
    (row: ScannerTickerRow) => {
      const { symbol, dex, collateral, category } = row.meta;
      const chartInterval = timeframe === "1d" ? "1d" : timeframe;
      const layoutName = `${symbol} · EMA(${emaConfig.fastPeriod}/${emaConfig.slowPeriod})`;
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
        const workspacePayload = {
          version: 1,
          name: newLayout.name,
          instrument: {
            provider: "hyperliquid",
            symbol,
            name: `${row.meta.baseSymbol} perpetual · ${dex.toUpperCase()} / ${CATEGORY_LABEL[category].text}`,
            venue: dex,
            collateral,
          },
          interval: chartInterval,
        };
        localStorage.setItem(workspaceKey(newId), JSON.stringify(workspacePayload));
        writeLayouts([newLayout, ...layouts]);
        if (onOpenLayout) onOpenLayout(newLayout);
        else router.push(layoutUrl(newLayout));
      } catch {
        router.push(`/?view=gp&ticker=${encodeURIComponent(symbol)}`);
      }
    },
    [emaConfig.fastPeriod, emaConfig.slowPeriod, onOpenLayout, router, timeframe],
  );

  // Scoped rows: filter macro if toggled off, filter DEX, optional cross-DEX dedup
  const scopedRows = useMemo(() => {
    const baseFiltered = streamState.rows.filter((r) => {
      if (!includeMacro && r.meta.category === "macro_non_stock") return false;
      if (dexFilter !== "all" && r.meta.dex !== dexFilter) return false;
      return true;
    });

    if (!dedupeVenues || dexFilter !== "all") return baseFiltered;

    const volMap = new Map<string, number>();
    const bySym = new Map<string, ScannerTickerRow>();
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

  // Apply rule & watchlist filters + sort
  const filteredRows = useMemo(() => {
    const watchSet = new Set(watchlist);
    const list = scopedRows.filter((row) => {
      if (watchlistOnly && !watchSet.has(row.meta.symbol)) return false;
      return matchesScannerRule(row, {
        preset,
        minVolumeUsd,
        minAbsChange24hPct,
        maxSpreadBps: null,
        query,
      });
    });

    const getVal = (r: ScannerTickerRow): number | string | null => {
      switch (sortCol) {
        case "symbol":
          return r.meta.baseSymbol;
        case "markPx":
          return r.markPx;
        case "change24hPct":
          return r.change24hPct;
        case "delta5mPct":
          return r.delta5mPct;
        case "dayNtlVlm":
          return r.dayNtlVlm;
        case "oiUsd":
          return r.oiUsd;
        case "distFastPct":
          return r.ema.distFastPct;
        case "distSlowPct":
          return r.ema.distSlowPct;
        case "distGlobalVwapPct":
          return r.vwap.distGlobalVwapPct;
        case "distRthVwapPct":
          return r.vwap.distRthVwapPct;
        case "distOrHighPct":
          return r.orb.distOrHighPct;
        case "distOrMidPct":
          return r.orb.distOrMidPct;
        case "fundingAprPct":
          return r.fundingAprPct;
        case "spreadBps":
          return r.spreadBps;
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
    scopedRows,
    watchlist,
    watchlistOnly,
    preset,
    minVolumeUsd,
    minAbsChange24hPct,
    query,
    sortCol,
    sortAsc,
  ]);

  // Breadth & highlights across scoped stock universe
  const stats = useMemo(() => {
    let totalVol = 0;
    let totalOi = 0;
    let bullCount = 0;
    let bearCount = 0;
    let emaLoaded = 0;
    let crossCount = 0;
    let pullbackCount = 0;
    let vwapLoaded = 0;
    let aboveGlobalVwap = 0;
    let aboveRthVwap = 0;
    let rthLive = false;
    let orbLoaded = 0;
    let orbBreakHigh = 0;
    let orbBreakLow = 0;
    let orbPhaseLabel = "PREV";
    let topGainer: ScannerTickerRow | null = null;

    for (const r of scopedRows) {
      totalVol += r.dayNtlVlm;
      totalOi += r.oiUsd;
      if (r.ema.regime !== "pending") {
        emaLoaded += 1;
        if (r.ema.regime === "bull_stack") bullCount += 1;
        else if (r.ema.regime === "bear_stack") bearCount += 1;
      }
      if (
        r.ema.crossSignal === "golden_cross" ||
        r.ema.crossSignal === "death_cross"
      ) {
        crossCount += 1;
      } else if (
        r.ema.crossSignal === "pullback_fast" ||
        r.ema.crossSignal === "pullback_slow"
      ) {
        pullbackCount += 1;
      }
      if (r.vwap.globalVwap !== null || r.vwap.rthVwap !== null) {
        vwapLoaded += 1;
        if ((r.vwap.distGlobalVwapPct ?? 0) > 0) aboveGlobalVwap += 1;
        if ((r.vwap.distRthVwapPct ?? 0) > 0) aboveRthVwap += 1;
        if (r.vwap.rthSessionState === "live_rth") rthLive = true;
      }
      if (r.orb.orHigh !== null && r.orb.orLow !== null) {
        orbLoaded += 1;
        if (r.orb.signal === "breakout_high") orbBreakHigh += 1;
        else if (r.orb.signal === "breakdown_low") orbBreakLow += 1;
        if (r.orb.status === "forming") orbPhaseLabel = "FORMING";
        else if (r.orb.status === "locked" && orbPhaseLabel !== "FORMING") {
          orbPhaseLabel = "LOCKED";
        }
      }
      if (
        r.change24hPct !== null &&
        (!topGainer ||
          Math.abs(r.change24hPct) > Math.abs(topGainer.change24hPct ?? 0))
      ) {
        topGainer = r;
      }
    }

    return {
      totalVol,
      totalOi,
      bullCount,
      bearCount,
      emaLoaded,
      crossCount,
      pullbackCount,
      vwapLoaded,
      aboveGlobalVwap,
      aboveRthVwap,
      rthLive,
      orbLoaded,
      orbBreakHigh,
      orbBreakLow,
      orbPhaseLabel,
      topGainer,
    };
  }, [scopedRows]);

  const toggleSort = (col: SortColumn) => {
    if (sortCol === col) setSortAsc((p) => !p);
    else {
      setSortCol(col);
      setSortAsc(col === "symbol" || col === "spreadBps");
    }
  };

  const applyPreset = (next: ScannerPreset) => {
    setPreset(next);
    if (next === "top_gainers") {
      setSortCol("change24hPct");
      setSortAsc(false);
    } else if (next === "top_losers") {
      setSortCol("change24hPct");
      setSortAsc(true);
    }
  };

  const movers = useMemo(
    () => computeTopMovers(scopedRows, moverHorizon, 5, minVolumeUsd),
    [scopedRows, moverHorizon, minVolumeUsd],
  );

  const activeDexs = streamState.universe?.activeDexs ?? ["xyz", "para", "io"];
  const watchSet = new Set(watchlist);

  const handleRefresh = async () => {
    if (!engineRef.current) return;
    setReloading(true);
    try {
      await engineRef.current.refreshAll();
    } finally {
      setReloading(false);
    }
  };

  return (
    <section
      aria-label="Hyperliquid HIP-3 Stock Perpetuals Scanner"
      className={`min-w-0 space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 font-mono sm:p-5 ${
        desktop ? "" : ""
      }`}
    >
      {/* Header + WebSocket Status */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-cyan-400">
            <Activity size={13} />
            Hyperliquid HIP-3 · Real-Time WebSocket + EMA, VWAP &amp; ORB Scanner
          </p>
          <h2 className="mt-1 text-lg font-semibold text-zinc-100 sm:text-xl">
            Perpetual Stock Screener
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Stream live <code>allDexsAssetCtxs</code> ·{" "}
            <strong>
              EMA ({emaConfig.fastPeriod} / {emaConfig.slowPeriod} / {emaConfig.trendPeriod})
            </strong>
            , <strong>Global &amp; RTH VWAP</strong>, &amp;{" "}
            <strong>ORB {orbMinutes}m (High / Mid / Low)</strong> secara real-time.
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
            EMA Ready: {stats.emaLoaded} / {scopedRows.length}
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

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Active Stock Perps
          </p>
          <p className="mt-1 text-xl font-semibold text-zinc-100">
            {scopedRows.length}
          </p>
          <p className="mt-1 truncate text-[11px] text-zinc-400">
            24h Vol {fmtUsdCompact(stats.totalVol)} · OI {fmtUsdCompact(stats.totalOi)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-400">
            <TrendingUp size={12} className="text-emerald-400" />
            EMA Trend Breadth ({timeframe})
          </p>
          <p className="mt-1 text-xl font-semibold text-emerald-300">
            {stats.emaLoaded > 0
              ? `${Math.round((stats.bullCount / stats.emaLoaded) * 100)}% Bull`
              : "—"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            <span className="text-emerald-400">{stats.bullCount} Bull</span> ·{" "}
            <span className="text-rose-400">{stats.bearCount} Bear</span> Stack
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-400">
            <Activity size={12} className="text-cyan-400" />
            Global &amp; RTH VWAP
          </p>
          <p className="mt-1 text-xl font-semibold text-cyan-300">
            {stats.vwapLoaded > 0
              ? `${Math.round((stats.aboveGlobalVwap / stats.vwapLoaded) * 100)}% > G-VWAP`
              : "—"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {stats.aboveRthVwap} &gt; RTH ·{" "}
            <span className={stats.rthLive ? "text-emerald-400" : "text-zinc-400"}>
              {stats.rthLive ? "RTH LIVE" : "PREV RTH"}
            </span>
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-400">
            <TrendingUp size={12} className="text-amber-300" />
            ORB {orbMinutes}m Open
          </p>
          <p className="mt-1 text-xl font-semibold text-zinc-100">
            {stats.orbLoaded > 0 ? `${stats.orbBreakHigh} > High` : "—"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            <span className="text-rose-400">{stats.orbBreakLow} &lt; Low</span> ·{" "}
            {stats.orbPhaseLabel}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-400">
            <Flame size={12} className="text-amber-300" />
            EMA Cross &amp; Pullbacks
          </p>
          <p className="mt-1 text-xl font-semibold text-amber-300">
            {stats.crossCount} Crosses
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {stats.pullbackCount} near EMA {emaConfig.fastPeriod}/{emaConfig.slowPeriod}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Top 24h Mover
          </p>
          <p className="mt-1 truncate text-xl font-semibold text-zinc-100">
            {stats.topGainer ? stats.topGainer.meta.symbol : "—"}
          </p>
          <p
            className={`mt-1 text-[11px] ${
              (stats.topGainer?.change24hPct ?? 0) >= 0
                ? "text-emerald-400"
                : "text-rose-400"
            }`}
          >
            {stats.topGainer
              ? `${fmtPct(stats.topGainer.change24hPct)} · $${fmtPrice(stats.topGainer.markPx)}`
              : "Menunggu data…"}
          </p>
        </div>
      </div>

      {/* Top Gainers & Top Losers Leaderboard */}
      <div
        aria-label="Top Gainers and Top Losers"
        className="rounded-xl border border-zinc-800 bg-zinc-900/35 p-3.5 sm:p-4"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Top Gainers &amp; Top Losers
            </h3>
            <span className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-400">
              <span className="text-emerald-400">{movers.gainersCount} Up</span> ·{" "}
              <span className="text-rose-400">{movers.losersCount} Down</span>
            </span>
          </div>

          <div
            className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]"
            role="group"
            aria-label="Movers horizon"
          >
            {(
              [
                ["24h", "24h"],
                ["5m", "5m Δ"],
                ["1m", "1m Δ"],
              ] as [MoverHorizon, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={moverHorizon === key}
                onClick={() => setMoverHorizon(key)}
                className={`rounded px-2 py-1 cursor-pointer ${
                  moverHorizon === key
                    ? "bg-zinc-800 text-cyan-300"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {/* Top Gainers Card */}
          <div className="min-w-0 rounded-lg border border-emerald-900/50 bg-zinc-950/70 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                <TrendingUp size={13} />
                Top Gainers ({moverHorizon})
              </span>
              <button
                type="button"
                onClick={() => applyPreset("top_gainers")}
                className={`rounded border px-2 py-0.5 text-[10px] cursor-pointer ${
                  preset === "top_gainers"
                    ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                    : "border-zinc-800 text-zinc-400 hover:text-emerald-300"
                }`}
              >
                Filter Gainers
              </button>
            </div>

            {movers.gainers.length === 0 ? (
              <p className="py-4 text-center text-[11px] text-zinc-500">
                {moverHorizon === "24h"
                  ? "Belum ada stock perp yang menguat pada filter saat ini."
                  : `Menunggu sampel WS ${moverHorizon} masuk (≈15–60 detik)…`}
              </p>
            ) : (
              <div className="space-y-1.5">
                {movers.gainers.map(({ row, changePct }, idx) => (
                  <div
                    key={row.meta.symbol}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-900/40 px-2.5 py-1.5 text-xs hover:border-emerald-700/50"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-4 text-[10px] text-zinc-500">#{idx + 1}</span>
                      <span className="font-semibold text-zinc-100">
                        {row.meta.baseSymbol}
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-950 px-1 py-0.5 text-[10px] text-zinc-400">
                        {row.meta.dex}
                      </span>
                      {row.ema.regime === "bull_stack" && (
                        <span className="hidden rounded border border-emerald-700/50 bg-emerald-950/40 px-1 py-0.5 text-[9px] text-emerald-300 sm:inline">
                          BULL
                        </span>
                      )}
                      {row.orb.signal === "breakout_high" && (
                        <span className="hidden rounded border border-cyan-700/50 bg-cyan-950/40 px-1 py-0.5 text-[9px] text-cyan-300 sm:inline">
                          ORB&gt;H
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="text-zinc-300">${fmtPrice(row.markPx)}</span>
                      <span className="min-w-[62px] text-right font-semibold text-emerald-400">
                        {fmtPct(changePct)}
                      </span>
                      <span className="hidden text-[10px] text-zinc-500 sm:inline">
                        {fmtUsdCompact(row.dayNtlVlm)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Open chart for gainer ${row.meta.symbol}`}
                        onClick={() => openStockChart(row)}
                        className="inline-flex items-center gap-0.5 rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-cyan-300 hover:border-cyan-500 cursor-pointer"
                      >
                        Chart
                        <ArrowUpRight size={10} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Top Losers Card */}
          <div className="min-w-0 rounded-lg border border-rose-900/50 bg-zinc-950/70 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-300">
                <TrendingDown size={13} />
                Top Losers ({moverHorizon})
              </span>
              <button
                type="button"
                onClick={() => applyPreset("top_losers")}
                className={`rounded border px-2 py-0.5 text-[10px] cursor-pointer ${
                  preset === "top_losers"
                    ? "border-rose-500/60 bg-rose-500/15 text-rose-200"
                    : "border-zinc-800 text-zinc-400 hover:text-rose-300"
                }`}
              >
                Filter Losers
              </button>
            </div>

            {movers.losers.length === 0 ? (
              <p className="py-4 text-center text-[11px] text-zinc-500">
                {moverHorizon === "24h"
                  ? "Belum ada stock perp yang melemah pada filter saat ini."
                  : `Menunggu sampel WS ${moverHorizon} masuk (≈15–60 detik)…`}
              </p>
            ) : (
              <div className="space-y-1.5">
                {movers.losers.map(({ row, changePct }, idx) => (
                  <div
                    key={row.meta.symbol}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-900/40 px-2.5 py-1.5 text-xs hover:border-rose-700/50"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-4 text-[10px] text-zinc-500">#{idx + 1}</span>
                      <span className="font-semibold text-zinc-100">
                        {row.meta.baseSymbol}
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-950 px-1 py-0.5 text-[10px] text-zinc-400">
                        {row.meta.dex}
                      </span>
                      {row.ema.regime === "bear_stack" && (
                        <span className="hidden rounded border border-rose-700/50 bg-rose-950/40 px-1 py-0.5 text-[9px] text-rose-300 sm:inline">
                          BEAR
                        </span>
                      )}
                      {row.orb.signal === "breakdown_low" && (
                        <span className="hidden rounded border border-amber-700/50 bg-amber-950/40 px-1 py-0.5 text-[9px] text-amber-300 sm:inline">
                          ORB&lt;L
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="text-zinc-300">${fmtPrice(row.markPx)}</span>
                      <span className="min-w-[62px] text-right font-semibold text-rose-400">
                        {fmtPct(changePct)}
                      </span>
                      <span className="hidden text-[10px] text-zinc-500 sm:inline">
                        {fmtUsdCompact(row.dayNtlVlm)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Open chart for loser ${row.meta.symbol}`}
                        onClick={() => openStockChart(row)}
                        className="inline-flex items-center gap-0.5 rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-cyan-300 hover:border-cyan-500 cursor-pointer"
                      >
                        Chart
                        <ArrowUpRight size={10} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* EMA Config + Filters Toolbar */}
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Timeframe Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 text-[11px] text-zinc-400">
              <SlidersHorizontal size={12} className="text-cyan-400" />
              TF
            </span>
            <div
              className="flex gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5"
              role="group"
              aria-label="Scanner EMA timeframe"
            >
              {SCANNER_TIMEFRAMES.map((tf) => (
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

            {/* Editable EMA Lengths */}
            <label className="flex items-center gap-1 text-[11px] text-zinc-400">
              Fast
              <input
                aria-label="Fast EMA period"
                type="number"
                min={2}
                max={250}
                value={fastPeriod}
                onChange={(e) => setFastPeriod(Number(e.target.value))}
                className={`${controlCls} w-14 text-center`}
              />
            </label>
            <label className="flex items-center gap-1 text-[11px] text-zinc-400">
              Slow
              <input
                aria-label="Slow EMA period"
                type="number"
                min={2}
                max={250}
                value={slowPeriod}
                onChange={(e) => setSlowPeriod(Number(e.target.value))}
                className={`${controlCls} w-14 text-center`}
              />
            </label>
            <label className="flex items-center gap-1 text-[11px] text-zinc-400">
              Trend
              <input
                aria-label="Trend EMA period"
                type="number"
                min={2}
                max={250}
                value={trendPeriod}
                onChange={(e) => setTrendPeriod(Number(e.target.value))}
                className={`${controlCls} w-14 text-center`}
              />
            </label>

            <label className="flex items-center gap-1 text-[11px] text-zinc-400">
              ORB
              <select
                aria-label="ORB opening range window"
                value={String(orbMinutes)}
                onChange={(e) => setOrbMinutes(Number(e.target.value) as OrbWindowMinutes)}
                className={controlCls}
              >
                {ORB_WINDOWS.map((w) => (
                  <option key={w.value} value={w.value}>
                    {w.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Search & Venue Toggles */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative flex items-center">
              <Search size={13} className="pointer-events-none absolute left-2.5 text-zinc-500" />
              <input
                aria-label="Filter stock ticker"
                type="search"
                placeholder="Cari NVDA, TSLA, SOXL…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className={`${controlCls} w-44 pl-7`}
              />
            </div>

            <select
              aria-label="HIP-3 DEX filter"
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
              aria-label="Minimum 24h volume filter"
              value={String(minVolumeUsd)}
              onChange={(e) => setMinVolumeUsd(Number(e.target.value))}
              className={controlCls}
            >
              <option value="0">Vol: All</option>
              <option value="100000">Vol &ge; $100K</option>
              <option value="1000000">Vol &ge; $1M</option>
              <option value="10000000">Vol &ge; $10M</option>
              <option value="50000000">Vol &ge; $50M</option>
            </select>

            <select
              aria-label="Minimum 24h move filter"
              value={String(minAbsChange24hPct)}
              onChange={(e) => setMinAbsChange24hPct(Number(e.target.value))}
              className={controlCls}
            >
              <option value="0">|24h%| All</option>
              <option value="1">|24h%| &ge; 1%</option>
              <option value="3">|24h%| &ge; 3%</option>
              <option value="5">|24h%| &ge; 5%</option>
            </select>
          </div>
        </div>

        {/* Preset Filter Pills + Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="EMA scanner presets">
            {(
              [
                ["all", "All Stocks"],
                ["top_gainers", "Top Gainers"],
                ["top_losers", "Top Losers"],
                ["bull_stack", "Bull Stack (Px > Fast > Slow)"],
                ["fresh_cross", "Fresh Cross (Golden/Death)"],
                ["pullback_ema", "Pullback Near EMA"],
                ["bear_stack", "Bear Stack (Px < Fast < Slow)"],
                ["above_trend", `Above EMA ${emaConfig.trendPeriod}`],
                ["above_all_vwap", "Above Global & RTH VWAP"],
                ["above_rth_vwap", "Above RTH VWAP"],
                ["below_all_vwap", "Below Both VWAP"],
                ["orb_breakout_high", "ORB Breakout (> High)"],
                ["orb_above_mid", "Above ORB Mid"],
                ["orb_breakdown_low", "ORB Breakdown (< Low)"],
              ] as [ScannerPreset, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={preset === key}
                onClick={() => applyPreset(key)}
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

      {/* Real-Time Screener Table */}
      <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/30">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2.5 text-[11px] text-zinc-400">
          <span>
            Menampilkan <strong className="text-zinc-200">{filteredRows.length}</strong>{" "}
            dari {scopedRows.length} perpetual stocks aktif
          </span>
          <span>
            Live WS tick &rarr; O(1) EMA({emaConfig.fastPeriod}/{emaConfig.slowPeriod}/
            {emaConfig.trendPeriod}) ·{" "}
            {streamState.lastTickAt
              ? `Last tick ${new Date(streamState.lastTickAt).toLocaleTimeString()}`
              : "Waiting first WS frame…"}
          </span>
        </div>

        <div className="overflow-x-auto" tabIndex={0} aria-label="Hyperliquid stock scanner results">
          <table className="w-full whitespace-nowrap text-right text-xs">
            <thead className="bg-zinc-950/80 text-zinc-400">
              <tr>
                <th scope="col" className="px-2.5 py-2.5 text-center font-medium">
                  ★
                </th>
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
                <th scope="col" className="px-2.5 py-2.5 text-left font-medium">
                  Type
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("markPx")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Mark
                    <ArrowUpDown size={11} />
                  </button>
                </th>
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
                <th scope="col" className="px-2.5 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("delta5mPct")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    5m Δ
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  EMA {emaConfig.fastPeriod}
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  EMA {emaConfig.slowPeriod}
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  EMA {emaConfig.trendPeriod}
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("distFastPct")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Dist Fast
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 text-center font-medium">
                  EMA Signal
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("distGlobalVwapPct")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    title="Global/Main VWAP (00:00 UTC) + jarak % dari Mark"
                  >
                    G-VWAP
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("distRthVwapPct")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    title="US RTH Session VWAP (09:30–16:00 ET) + jarak % dari Mark"
                  >
                    RTH VWAP
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 text-center font-medium">
                  VWAP Bias
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("distOrHighPct")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    title={`Opening Range High / Low (${orbMinutes}m from 09:30 ET)`}
                  >
                    ORB L / H ({orbMinutes}m)
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("distOrMidPct")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                    title="Opening Range Midpoint = (ORH + ORL) / 2"
                  >
                    ORB Mid
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 text-center font-medium">
                  ORB Signal
                </th>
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
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("oiUsd")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    OI ($)
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("fundingAprPct")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Fund APR
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-2.5 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("spreadBps")}
                    className="inline-flex items-center gap-1 hover:text-zinc-100 cursor-pointer"
                  >
                    Sprd
                    <ArrowUpDown size={11} />
                  </button>
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Chart
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => {
                const cat = CATEGORY_LABEL[row.meta.category];
                const sig = signalBadge(row);
                const vBadge = vwapBiasBadge(row);
                const oBadge = orbSignalBadge(row);
                const pinned = watchSet.has(row.meta.symbol);
                const priceColor =
                  row.tickDirection === "up"
                    ? "text-emerald-300"
                    : row.tickDirection === "down"
                      ? "text-rose-300"
                      : "text-zinc-100";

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
                          pinned
                            ? "text-amber-300"
                            : "text-zinc-600 hover:text-zinc-300"
                        }`}
                      >
                        <Star size={13} fill={pinned ? "currentColor" : "none"} />
                      </button>
                    </td>
                    <td className="px-3 py-2 text-left">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-zinc-100">
                          {row.meta.baseSymbol}
                        </span>
                        <span className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400">
                          {row.meta.dex} · {row.meta.maxLeverage}x
                        </span>
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-left">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 text-[10px] ${cat.cls}`}
                      >
                        {cat.text}
                      </span>
                    </td>
                    <td className={`px-3 py-2 font-semibold ${priceColor}`}>
                      ${fmtPrice(row.markPx)}
                    </td>
                    <td
                      className={`px-3 py-2 font-medium ${
                        (row.change24hPct ?? 0) >= 0
                          ? "text-emerald-400"
                          : "text-rose-400"
                      }`}
                    >
                      {fmtPct(row.change24hPct)}
                    </td>
                    <td
                      className={`px-2.5 py-2 ${
                        row.delta5mPct === null
                          ? "text-zinc-500"
                          : row.delta5mPct >= 0
                            ? "text-emerald-300"
                            : "text-rose-300"
                      }`}
                    >
                      {fmtPct(row.delta5mPct)}
                    </td>
                    <td className="px-3 py-2 text-zinc-300">
                      ${fmtPrice(row.ema.fastEma)}
                    </td>
                    <td className="px-3 py-2 text-zinc-300">
                      ${fmtPrice(row.ema.slowEma)}
                    </td>
                    <td className="px-3 py-2 text-zinc-400">
                      ${fmtPrice(row.ema.trendEma)}
                    </td>
                    <td
                      className={`px-3 py-2 font-medium ${
                        row.ema.distFastPct === null
                          ? "text-zinc-500"
                          : row.ema.distFastPct >= 0
                            ? "text-cyan-300"
                            : "text-rose-300"
                      }`}
                    >
                      {fmtPct(row.ema.distFastPct)}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${sig.cls}`}
                      >
                        {row.ema.regime === "bull_stack" && (
                          <TrendingUp size={10} />
                        )}
                        {row.ema.regime === "bear_stack" && (
                          <TrendingDown size={10} />
                        )}
                        {sig.text}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {row.vwap.globalVwap !== null ? (
                        <div className="flex flex-col items-end leading-tight">
                          <span className="text-zinc-200">
                            ${fmtPrice(row.vwap.globalVwap)}
                          </span>
                          <span
                            className={`text-[10px] ${
                              (row.vwap.distGlobalVwapPct ?? 0) >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }`}
                          >
                            {fmtPct(row.vwap.distGlobalVwapPct)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {row.vwap.rthVwap !== null ? (
                        <div className="flex flex-col items-end leading-tight">
                          <span className="inline-flex items-center gap-1 text-zinc-200">
                            <span
                              className={`rounded px-1 text-[9px] font-semibold ${
                                row.vwap.rthSessionState === "live_rth"
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-zinc-800 text-zinc-400"
                              }`}
                            >
                              {row.vwap.rthSessionState === "live_rth" ? "LIVE" : "PREV"}
                            </span>
                            ${fmtPrice(row.vwap.rthVwap)}
                          </span>
                          <span
                            className={`text-[10px] ${
                              (row.vwap.distRthVwapPct ?? 0) >= 0
                                ? "text-cyan-300"
                                : "text-rose-400"
                            }`}
                          >
                            {fmtPct(row.vwap.distRthVwapPct)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${vBadge.cls}`}
                      >
                        {vBadge.text}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {row.orb.orHigh !== null && row.orb.orLow !== null ? (
                        <div className="flex flex-col items-end leading-tight">
                          <span className="inline-flex items-center gap-1 text-zinc-200">
                            <span
                              className={`rounded px-1 text-[9px] font-semibold ${
                                row.orb.status === "forming"
                                  ? "bg-amber-500/20 text-amber-300"
                                  : row.orb.status === "locked"
                                    ? "bg-emerald-500/20 text-emerald-300"
                                    : "bg-zinc-800 text-zinc-400"
                              }`}
                            >
                              {row.orb.status === "forming"
                                ? "FORM"
                                : row.orb.status === "locked"
                                  ? "OPEN"
                                  : "PREV"}
                            </span>
                            H ${fmtPrice(row.orb.orHigh)}
                          </span>
                          <span className="text-[10px] text-zinc-400">
                            L ${fmtPrice(row.orb.orLow)}
                            {row.orb.orRangePct !== null ? ` · ${row.orb.orRangePct.toFixed(2)}%` : ""}
                          </span>
                        </div>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {row.orb.orMid !== null ? (
                        <div className="flex flex-col items-end leading-tight">
                          <span className="text-zinc-200">
                            ${fmtPrice(row.orb.orMid)}
                          </span>
                          <span
                            className={`text-[10px] ${
                              (row.orb.distOrMidPct ?? 0) >= 0
                                ? "text-cyan-300"
                                : "text-rose-400"
                            }`}
                          >
                            {fmtPct(row.orb.distOrMidPct)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${oBadge.cls}`}
                      >
                        {oBadge.text}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-zinc-200">
                      {fmtUsdCompact(row.dayNtlVlm)}
                    </td>
                    <td className="px-3 py-2 text-zinc-300">
                      {fmtUsdCompact(row.oiUsd)}
                    </td>
                    <td
                      className={`px-3 py-2 ${
                        row.fundingAprPct === null
                          ? "text-zinc-500"
                          : row.fundingAprPct >= 0
                            ? "text-emerald-300"
                            : "text-rose-300"
                      }`}
                    >
                      {fmtPct(row.fundingAprPct, 1)}
                    </td>
                    <td className="px-2.5 py-2 text-zinc-400">
                      {row.spreadBps !== null ? `${row.spreadBps.toFixed(1)}bp` : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => openStockChart(row)}
                        className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-cyan-300 hover:border-cyan-500 hover:bg-cyan-950/40 cursor-pointer"
                      >
                        Chart
                        <ArrowUpRight size={11} />
                      </button>
                    </td>
                  </tr>
                );
              })}

              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={22} className="p-8 text-center text-xs text-zinc-400">
                    {streamState.universe
                      ? "Tidak ada saham HIP-3 yang cocok dengan filter scanner / EMA / VWAP / ORB saat ini."
                      : "Menghubungkan ke Hyperliquid HIP-3 WebSocket & katalog pasar…"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Honest Data Semantics Footer */}
      <p className="text-[11px] leading-relaxed text-zinc-500">
        Universe diambil dari Hyperliquid <code>allPerpMetas</code> +{" "}
        <code>perpDexs</code> (<code>isDelisted</code> dikecualikan). Harga real-time dari
        WebSocket <code>allDexsAssetCtxs</code>; EMA, <strong>Global VWAP</strong> (reset
        harian 00:00 UTC), <strong>RTH Session VWAP</strong> (09:30–16:00{" "}
        <code>America/New_York</code>), dan <strong>ORB {orbMinutes}m</strong> (Opening
        Range Low / Midpoint / High mulai 09:30 ET) dihitung dari candle OHLCV{" "}
        <code>candleSnapshot</code> dengan update O(1) setiap tick baru.
      </p>
    </section>
  );
}

export default memo(HyperliquidStockScanner);

