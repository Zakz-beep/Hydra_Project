"use client";

import React, { memo, useEffect, useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import {
  ArrowUpRight,
  BookOpen,
  Download,
  Layers,
  Percent,
  SlidersHorizontal,
  Target,
} from "lucide-react";
import type { GreeksSnapshot } from "../../lib/greeks";
import {
  buildVolatilityAdjustedYieldReport,
  computeRealizedVolFromCloses,
  sortVayContracts,
  vayCsv,
  yahooProxySymbol,
  type RealizedVolSnapshot,
  type VayCollateralBasis,
  type VayContractRow,
  type VayPriceMode,
  type VaySideFilter,
  type VaySortKey,
} from "../../lib/volatilityAdjustedYield";
import type { IvQualityMode } from "../../lib/volatilitySurface";

const control =
  "rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400";

const fmtPct = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined || !Number.isFinite(v) ? "N/A" : `${v.toFixed(digits)}%`;

const fmtRatio = (v: number | null | undefined, digits = 2, suffix = "×") =>
  v === null || v === undefined || !Number.isFinite(v) ? "N/A" : `${v.toFixed(digits)}${suffix}`;

const fmtStrike = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "N/A"
    : `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

function regimeBadgeClasses(regime: string): string {
  switch (regime) {
    case "RICH_VRP_INCOME":
    case "ATTRACTIVE_YIELD":
      return "border-emerald-500/40 bg-emerald-950/50 text-emerald-300";
    case "FAIR_EQUILIBRIUM":
      return "border-amber-500/40 bg-amber-950/50 text-amber-300";
    case "THIN_YIELD_HIGH_VOL":
      return "border-rose-500/40 bg-rose-950/50 text-rose-300";
    default:
      return "border-zinc-700 bg-zinc-900 text-zinc-400";
  }
}

interface VolatilityAdjustedYieldPanelProps {
  data: GreeksSnapshot;
  onOpenContract?: (contractSymbol: string) => void;
}

function VolatilityAdjustedYieldPanel({
  data,
  onOpenContract,
}: VolatilityAdjustedYieldPanelProps) {
  const defaultRf =
    typeof data.provenance?.risk_free_rate === "number" &&
    Number.isFinite(data.provenance.risk_free_rate)
      ? Number((data.provenance.risk_free_rate * 100).toFixed(2))
      : 4.5;

  const [collateralBasis, setCollateralBasis] = useState<VayCollateralBasis>("secured");
  const [priceMode, setPriceMode] = useState<VayPriceMode>("mid");
  const [ivQuality, setIvQuality] = useState<IvQualityMode>("screened");
  const [side, setSide] = useState<VaySideFilter>("all");
  const [expiry, setExpiry] = useState<string>("all");
  const [minDte, setMinDte] = useState<number>(1);
  const [maxDte, setMaxDte] = useState<number>(90);
  const [deltaBand, setDeltaBand] = useState<"all" | "income" | "conservative">("income");
  const [otmOnly, setOtmOnly] = useState<boolean>(true);
  const [minOi, setMinOi] = useState<number>(10);
  const [riskFreePct, setRiskFreePct] = useState<number>(defaultRf);
  const [rvWindow, setRvWindow] = useState<"rv20" | "rv60">("rv20");
  const [scatterX, setScatterX] = useState<"ivPct" | "absDelta">("ivPct");
  const [chartView, setChartView] = useState<"scatter" | "expiry" | "strike">("scatter");
  const [sortKey, setSortKey] = useState<VaySortKey>("vayScore");
  const [showGuide, setShowGuide] = useState<boolean>(false);

  const [rvSnap, setRvSnap] = useState<RealizedVolSnapshot | null>(null);
  const [rvLoading, setRvLoading] = useState<boolean>(false);

  // Fetch trailing realized volatility (20d/60d) from existing /api/yahoo endpoint
  useEffect(() => {
    if (!data.ticker) return;
    const controller = new AbortController();
    const yahooSym = yahooProxySymbol(data.ticker);
    setRvLoading(true);
    setRvSnap(null);

    fetch(`/api/yahoo?ticker=${encodeURIComponent(yahooSym)}&range=6mo&interval=1d`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        const result = json?.chart?.result?.[0];
        const timestamps: number[] = Array.isArray(result?.timestamp) ? result.timestamp : [];
        const adjCloses = result?.indicators?.adjclose?.[0]?.adjclose;
        const rawCloses = result?.indicators?.quote?.[0]?.close;
        const closes = Array.isArray(adjCloses)
          ? adjCloses
          : Array.isArray(rawCloses)
            ? rawCloses
            : [];
        if (timestamps.length && closes.length) {
          setRvSnap(computeRealizedVolFromCloses(data.ticker, yahooSym, timestamps, closes));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setRvSnap(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setRvLoading(false);
      });

    return () => controller.abort();
  }, [data.ticker]);

  const activeRvPct =
    rvSnap ? (rvWindow === "rv60" ? rvSnap.rv60Pct ?? rvSnap.rv20Pct : rvSnap.rv20Pct ?? rvSnap.rv60Pct) : null;

  const deltaBounds =
    deltaBand === "conservative"
      ? { min: 0.08, max: 0.25 }
      : deltaBand === "income"
        ? { min: 0.12, max: 0.42 }
        : { min: 0.02, max: 0.98 };

  const report = useMemo(
    () =>
      buildVolatilityAdjustedYieldReport(data, {
        side,
        collateralBasis,
        priceMode,
        ivQuality,
        expiry,
        minDte,
        maxDte,
        minDelta: deltaBounds.min,
        maxDelta: deltaBounds.max,
        minOi,
        otmOnly,
        riskFreePct,
        rvPct: activeRvPct,
        maxSpreadPct: ivQuality === "screened" ? 35 : 0,
      }),
    [
      data,
      side,
      collateralBasis,
      priceMode,
      ivQuality,
      expiry,
      minDte,
      maxDte,
      deltaBounds.min,
      deltaBounds.max,
      minOi,
      otmOnly,
      riskFreePct,
      activeRvPct,
    ],
  );

  const selectedExpiry =
    expiry === "all" || report.availableExpiries.includes(expiry) ? expiry : "all";

  const sortedContracts = useMemo(
    () => sortVayContracts(report.contracts, sortKey),
    [report.contracts, sortKey],
  );
  const visibleContracts = sortedContracts.slice(0, 100);

  const scatterCalls = useMemo(
    () =>
      sortedContracts
        .filter((r) => r.optionType === "call")
        .slice(0, 120)
        .map((r) => ({
          ...r,
          xVal: scatterX === "ivPct" ? Number(r.ivPct.toFixed(2)) : Number((r.absDelta * 100).toFixed(1)),
          yVal: Number(r.annualizedYieldPct.toFixed(2)),
          zVal: Math.max(40, Math.min(400, r.vayScore * 4)),
        })),
    [sortedContracts, scatterX],
  );

  const scatterPuts = useMemo(
    () =>
      sortedContracts
        .filter((r) => r.optionType === "put")
        .slice(0, 120)
        .map((r) => ({
          ...r,
          xVal: scatterX === "ivPct" ? Number(r.ivPct.toFixed(2)) : Number((r.absDelta * 100).toFixed(1)),
          yVal: Number(r.annualizedYieldPct.toFixed(2)),
          zVal: Math.max(40, Math.min(400, r.vayScore * 4)),
        })),
    [sortedContracts, scatterX],
  );

  const strikeCurveExpiry = useMemo(() => {
    if (selectedExpiry !== "all") return selectedExpiry;
    if (report.bestExpirySweetSpot) return report.bestExpirySweetSpot.expiry;
    return report.byExpiry[0]?.expiry ?? "";
  }, [selectedExpiry, report.bestExpirySweetSpot, report.byExpiry]);

  const strikeCurveData = useMemo(() => {
    const filtered = strikeCurveExpiry
      ? report.contracts.filter((r) => r.expiry === strikeCurveExpiry)
      : report.contracts;
    return [...filtered]
      .sort((a, b) => a.strike - b.strike || a.optionType.localeCompare(b.optionType))
      .map((r) => ({
        strikeLabel: `$${r.strike}`,
        strike: r.strike,
        optionType: r.optionType,
        annYield: Number(r.annualizedYieldPct.toFixed(2)),
        vay: Number(r.volAdjYield.toFixed(3)),
        cushion: Number(r.breakevenPct.toFixed(2)),
      }));
  }, [report.contracts, strikeCurveExpiry]);

  const handleDownloadCsv = () => {
    const csv = vayCsv(data, sortedContracts);
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data.ticker.replace(/[^a-z0-9.-]/gi, "_")}-volatility-adjusted-yield.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section
      aria-label="Volatility-Adjusted Yield analytics"
      className="min-w-0 space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 font-mono sm:p-6"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-cyan-400">
            <Percent size={13} />
            Options Income &amp; VRP Desk · Risk-Normalized Carry
          </p>
          <h3 className="mt-1.5 text-lg font-semibold text-zinc-100">
            Volatility-Adjusted Yield (VAY &amp; VRP Scanner)
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            {report.structureNote}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span
            className={`rounded-md border px-2.5 py-1 font-semibold ${regimeBadgeClasses(report.regime)}`}
          >
            {report.regimeLabel}
          </span>
          <button
            type="button"
            aria-expanded={showGuide}
            onClick={() => setShowGuide((prev) => !prev)}
            className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
              showGuide
                ? "border-amber-500/60 bg-amber-950/40 text-amber-300"
                : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-500"
            }`}
          >
            <BookOpen size={13} />
            <span>Panduan &amp; Istilah</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={!sortedContracts.length}
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-cyan-800/80 bg-zinc-950 px-2.5 py-1.5 text-xs text-cyan-300 hover:bg-cyan-950/50 disabled:opacity-40"
          >
            <Download size={13} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Collapsible Plain-Language Guide */}
      {showGuide && (
        <div className="space-y-3 rounded-lg border border-cyan-800/60 bg-zinc-950/80 p-4 text-xs">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="font-semibold text-emerald-300">VAY Ratio (Yield / IV)</p>
              <p className="mt-1 leading-relaxed text-zinc-400">
                Mengukur berapa <span className="text-zinc-200">% yield tahunan</span> yang didapat untuk setiap{" "}
                <span className="text-zinc-200">1% risiko Implied Vol</span>. Semakin tinggi, semakin efisien bayaran premi dibanding risikonya.
              </p>
            </div>
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="font-semibold text-cyan-300">Sharpe Proxy ((Yield − Rf) / IV)</p>
              <p className="mt-1 leading-relaxed text-zinc-400">
                Yield tahunan dikurangi bunga bebas risiko (<span className="text-zinc-200">Rf / T-bill</span>), lalu dibagi IV. Memastikan kamu tidak jual opsi dengan bayaran lebih kecil dari bunga kas biasa.
              </p>
            </div>
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="font-semibold text-amber-300">VRP &amp; Realized VAY (Yield / RV)</p>
              <p className="mt-1 leading-relaxed text-zinc-400">
                Membandingkan <span className="text-zinc-200">IV</span> (perkiraan pasar) vs{" "}
                <span className="text-zinc-200">RV</span> (gerak nyata 20d/60d). Jika IV &gt; RV, penjual opsi punya bantalan premi (*Variance Risk Premium*).
              </p>
            </div>
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="font-semibold text-zinc-200">Credit / 1σ Move</p>
              <p className="mt-1 leading-relaxed text-zinc-400">
                Berapa persen dari <span className="text-zinc-200">estimasi gerak 1σ</span> sampai expiry yang berhasil dikantongi sebagai premi awal. Makin besar makin tahan goyangan.
              </p>
            </div>
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="font-semibold text-violet-300">Theta / Vega &amp; Cushion %</p>
              <p className="mt-1 leading-relaxed text-zinc-400">
                <span className="text-zinc-200">Θ/V</span> = pemasukan waktu per risiko lonjakan IV.{" "}
                <span className="text-zinc-200">Cushion %</span> = jarak dari harga spot sampai titik impas (*breakeven*).
              </p>
            </div>
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="font-semibold text-rose-300">Collateral Basis</p>
              <p className="mt-1 leading-relaxed text-zinc-400">
                <span className="text-zinc-200">Secured</span> = Cash-Secured Put (`Strike`) &amp; Covered Call (`Spot`).{" "}
                <span className="text-zinc-200">Margin 20%</span> = estimasi efisiensi modal Reg-T (risiko leverage lebih besar).
              </p>
            </div>
          </div>
          <p className="border-t border-zinc-800 pt-2.5 text-[11px] text-zinc-300">
            <strong>Cara pakai cepat:</strong> (1) Cek <strong>VRP Status</strong> (IV vs RV) untuk tahu apakah premi lagi mahal; (2) Buka <strong>By Expiry Sweet Spot</strong> untuk memilih tenor DTE terbaik; (3) Urutkan tabel berdasarkan <strong>VAY Score</strong> atau <strong>Sharpe Proxy</strong> lalu klik <strong>Open ↗</strong>.
          </p>
        </div>
      )}

      {/* Controls Bar */}
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Collateral Basis */}
            <div
              className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1"
              role="group"
              aria-label="Collateral basis"
            >
              {(
                [
                  ["secured", "Secured (CSP/CC)"],
                  ["spot", "Spot Notional"],
                  ["margin_20", "Margin 20%"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={collateralBasis === id}
                  onClick={() => setCollateralBasis(id)}
                  className={`cursor-pointer rounded px-2.5 py-1.5 text-xs transition-colors ${
                    collateralBasis === id
                      ? "bg-zinc-800 font-semibold text-cyan-300"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Pricing mode */}
            <div
              className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1"
              role="group"
              aria-label="Credit pricing mode"
            >
              <button
                type="button"
                aria-pressed={priceMode === "mid"}
                onClick={() => setPriceMode("mid")}
                className={`cursor-pointer rounded px-2.5 py-1.5 text-xs transition-colors ${
                  priceMode === "mid"
                    ? "bg-zinc-800 font-semibold text-emerald-300"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                Mid
              </button>
              <button
                type="button"
                aria-pressed={priceMode === "bid"}
                onClick={() => setPriceMode("bid")}
                className={`cursor-pointer rounded px-2.5 py-1.5 text-xs transition-colors ${
                  priceMode === "bid"
                    ? "bg-zinc-800 font-semibold text-amber-300"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                Bid (Konservatif)
              </button>
            </div>

            {/* RV window */}
            <div
              className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1"
              role="group"
              aria-label="Realized volatility window"
            >
              {(["rv20", "rv60"] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={rvWindow === w}
                  onClick={() => setRvWindow(w)}
                  className={`cursor-pointer rounded px-2.5 py-1.5 text-xs transition-colors ${
                    rvWindow === w
                      ? "bg-zinc-800 font-semibold text-violet-300"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {w === "rv20" ? "RV 20d" : "RV 60d"}
                </button>
              ))}
            </div>
          </div>

          <span className="text-[11px] text-zinc-400">
            {report.filteredContractsCount.toLocaleString()} /{" "}
            {report.totalEligibleContracts.toLocaleString()} eligible
            {report.excludedNoBid > 0 ? ` · ${report.excludedNoBid} no bid` : ""}
            {report.excludedWideSpread > 0 ? ` · ${report.excludedWideSpread} wide spread` : ""}
          </span>
        </div>

        {/* Dropdown / Numeric Filters */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-zinc-800/80 pt-3 text-xs text-zinc-400 sm:grid-cols-3 lg:grid-cols-7">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Option Side</span>
            <select
              aria-label="VAY option side"
              value={side}
              onChange={(e) => setSide(e.target.value as VaySideFilter)}
              className={control}
            >
              <option value="all">Calls &amp; Puts</option>
              <option value="put">Puts (CSP)</option>
              <option value="call">Calls (CC)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Expiry</span>
            <select
              aria-label="VAY expiry filter"
              value={selectedExpiry}
              onChange={(e) => setExpiry(e.target.value)}
              className={`${control} max-w-full min-w-0`}
            >
              <option value="all">All ({report.availableExpiries.length})</option>
              {report.availableExpiries.map((exp) => (
                <option key={exp} value={exp}>
                  {exp}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Delta Band</span>
            <select
              aria-label="VAY delta band"
              value={deltaBand}
              onChange={(e) =>
                setDeltaBand(e.target.value as "all" | "income" | "conservative")
              }
              className={control}
            >
              <option value="income">12Δ–42Δ (Income)</option>
              <option value="conservative">8Δ–25Δ (Safe)</option>
              <option value="all">All Deltas</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Min / Max DTE</span>
            <div className="flex items-center gap-1">
              <input
                aria-label="Minimum DTE"
                type="number"
                min={0}
                max={90}
                value={minDte}
                onChange={(e) => setMinDte(Math.max(0, Number(e.target.value) || 0))}
                className={`${control} w-full`}
              />
              <input
                aria-label="Maximum DTE"
                type="number"
                min={1}
                max={365}
                value={maxDte}
                onChange={(e) => setMaxDte(Math.max(minDte, Number(e.target.value) || 90))}
                className={`${control} w-full`}
              />
            </div>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Min OI</span>
            <input
              aria-label="VAY minimum OI"
              type="number"
              min={0}
              step={10}
              value={minOi}
              onChange={(e) => setMinOi(Math.max(0, Number(e.target.value) || 0))}
              className={control}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Risk-Free %</span>
            <input
              aria-label="Risk-free rate percent"
              type="number"
              min={0}
              max={15}
              step={0.25}
              value={riskFreePct}
              onChange={(e) => setRiskFreePct(Math.max(0, Number(e.target.value) || 0))}
              className={control}
            />
          </label>

          <div className="flex flex-col justify-end gap-1.5 pb-1">
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={otmOnly}
                onChange={(e) => setOtmOnly(e.target.checked)}
                className="accent-cyan-400"
              />
              <span>OTM only</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={ivQuality === "screened"}
                onChange={(e) => setIvQuality(e.target.checked ? "screened" : "raw")}
                className="accent-emerald-400"
              />
              <span>Screened IV</span>
            </label>
          </div>
        </div>
      </div>

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Median VAY (Yield / IV)
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Yield per 1% Risiko IV
          </p>
          <p className="mt-1.5 text-xl font-semibold text-emerald-400">
            {fmtRatio(report.medianVolAdjYield)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Ann. Yield: {fmtPct(report.medianAnnYieldPct, 1)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Sharpe Proxy (Excess/IV)
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Di atas Bunga Bebas Risiko
          </p>
          <p
            className={`mt-1.5 text-xl font-semibold ${
              report.medianVaySharpe === null
                ? "text-zinc-300"
                : report.medianVaySharpe >= 0.35
                  ? "text-emerald-400"
                  : report.medianVaySharpe >= 0
                    ? "text-amber-300"
                    : "text-rose-400"
            }`}
          >
            {report.medianVaySharpe !== null ? report.medianVaySharpe.toFixed(2) : "N/A"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Rf: {report.riskFreePct.toFixed(2)}% p.a.
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            ATM IV vs {rvWindow === "rv60" ? "RV60" : "RV20"} (VRP)
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Mahal/Murah Premi vs Gerak
          </p>
          <p
            className={`mt-1.5 text-xl font-semibold ${
              report.ivRvSpreadPts === null
                ? "text-zinc-300"
                : report.ivRvSpreadPts > 0
                  ? "text-emerald-400"
                  : "text-rose-400"
            }`}
          >
            {rvLoading
              ? "Loading…"
              : report.ivRvSpreadPts !== null
                ? `${report.ivRvSpreadPts >= 0 ? "+" : ""}${report.ivRvSpreadPts.toFixed(2)} pts`
                : "N/A"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            IV {fmtPct(report.avgAtmIvPct, 1)} / RV {fmtPct(report.rvPct, 1)}
            {report.ivRvRatio !== null ? ` (${report.ivRvRatio.toFixed(2)}×)` : ""}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Realized VAY (Yield/RV)
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Imbal Hasil / Volatilitas Nyata
          </p>
          <p className="mt-1.5 text-xl font-semibold text-violet-300">
            {rvLoading ? "Loading…" : fmtRatio(report.medianRealizedAdjYield)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {rvSnap?.asOfDate ? `RV per ${rvSnap.asOfDate}` : "Yahoo RV opsional"}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            25Δ Strangle Benchmark
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Yield &amp; VAY (~30 DTE)
          </p>
          <p className="mt-1.5 text-xl font-semibold text-cyan-300">
            {fmtPct(report.strangle25AnnYieldPct, 1)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Strangle VAY: {fmtRatio(report.strangle25Vay)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Sweet Spot DTE
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Tenor Median VAY Tertinggi
          </p>
          <p className="mt-1.5 text-xl font-semibold text-amber-300">
            {report.bestExpirySweetSpot ? `${report.bestExpirySweetSpot.dte}D` : "N/A"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {report.bestExpirySweetSpot
              ? `${report.bestExpirySweetSpot.expiry} · Θ/V ${fmtRatio(report.avgThetaPerVega, 2, "")}`
              : "—"}
          </p>
        </div>
      </div>

      {/* Interactive Chart Sub-Views */}
      <div className="space-y-3 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1"
            role="tablist"
            aria-label="Volatility-Adjusted Yield chart views"
          >
            {(
              [
                ["scatter", "Yield vs Risk (Scatter)"],
                ["expiry", "By Expiry Sweet Spot"],
                ["strike", "By Strike Curve"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={chartView === id}
                onClick={() => setChartView(id)}
                className={`cursor-pointer rounded px-3 py-1.5 text-xs transition-colors ${
                  chartView === id
                    ? "bg-zinc-800 font-semibold text-cyan-300"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {chartView === "scatter" && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
              <div className="inline-flex overflow-hidden rounded border border-zinc-700 bg-zinc-950">
                <button
                  type="button"
                  aria-pressed={scatterX === "ivPct"}
                  onClick={() => setScatterX("ivPct")}
                  className={`cursor-pointer px-2 py-1 ${
                    scatterX === "ivPct"
                      ? "bg-zinc-800 text-cyan-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  X: IV %
                </button>
                <button
                  type="button"
                  aria-pressed={scatterX === "absDelta"}
                  onClick={() => setScatterX("absDelta")}
                  className={`cursor-pointer border-l border-zinc-700 px-2 py-1 ${
                    scatterX === "absDelta"
                      ? "bg-zinc-800 text-cyan-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  X: |Delta|
                </button>
              </div>
              <span className="text-emerald-400">● Calls (CC)</span>
              <span className="text-rose-400">● Puts (CSP)</span>
            </div>
          )}

          {chartView === "strike" && (
            <span className="text-[11px] text-zinc-400">
              Expiry focus: <strong className="text-cyan-300">{strikeCurveExpiry || "N/A"}</strong>
            </span>
          )}
        </div>

        {/* Sub-view 1: Yield vs Risk Scatter */}
        {chartView === "scatter" && (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_250px]">
            <div
              className="h-80 min-w-0 overflow-hidden"
              role="img"
              aria-label="Annualized Yield vs Risk scatter plot"
            >
              {scatterCalls.length || scatterPuts.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 16, right: 16, bottom: 10, left: 0 }}>
                    <CartesianGrid stroke="#27272a" strokeDasharray="3 5" />
                    <XAxis
                      type="number"
                      dataKey="xVal"
                      name={scatterX === "ivPct" ? "IV %" : "|Delta|"}
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickFormatter={(v) =>
                        scatterX === "ivPct" ? `${Number(v).toFixed(0)}%` : `${Number(v).toFixed(0)}Δ`
                      }
                      domain={["auto", "auto"]}
                    />
                    <YAxis
                      type="number"
                      dataKey="yVal"
                      name="Ann. Yield %"
                      width={52}
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickFormatter={(v) => `${Number(v).toFixed(0)}%`}
                    />
                    <ZAxis type="number" dataKey="zVal" range={[40, 220]} />
                    <ReferenceLine
                      y={riskFreePct}
                      stroke="#fbbf24"
                      strokeDasharray="4 4"
                      label={{
                        value: `Rf ${riskFreePct}%`,
                        fill: "#fbbf24",
                        fontSize: 10,
                        position: "insideTopRight",
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#09090b",
                        border: "1px solid #3f3f46",
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const row = payload[0].payload as VayContractRow;
                        return (
                          <div className="rounded-lg border border-zinc-700 bg-zinc-950 p-2.5 text-[11px] text-zinc-200 shadow-lg">
                            <p className="font-semibold text-zinc-100">
                              {row.optionType.toUpperCase()} ${row.strike} · {row.expiry} ({row.dte}D)
                            </p>
                            <p className="mt-1 text-emerald-300">
                              Ann. Yield: {row.annualizedYieldPct.toFixed(1)}% · VAY: {row.volAdjYield.toFixed(2)}×
                            </p>
                            <p className="text-zinc-400">
                              IV: {row.ivPct.toFixed(1)}% · Δ: {row.delta.toFixed(2)} · PoP ≈{row.popApproxPct.toFixed(0)}%
                            </p>
                            <p className="text-cyan-300">
                              Cushion: {row.breakevenPct.toFixed(2)}% · Score: {row.vayScore}
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Scatter
                      name="Calls (CC)"
                      data={scatterCalls}
                      fill="#34d399"
                      fillOpacity={0.78}
                      isAnimationActive={false}
                    />
                    <Scatter
                      name="Puts (CSP)"
                      data={scatterPuts}
                      fill="#fb7185"
                      fillOpacity={0.78}
                      isAnimationActive={false}
                    />
                  </ScatterChart>
                </ResponsiveContainer>
              ) : (
                <p className="flex h-full items-center justify-center text-xs text-zinc-400">
                  Tidak ada kontrak yang memenuhi filter saat ini.
                </p>
              )}
            </div>

            {/* Best Picks Sidebar */}
            <aside className="space-y-3 rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-zinc-200">
                <Target size={14} className="text-cyan-400" />
                <span>Top VAY Picks</span>
              </div>
              <div className="space-y-2.5">
                {[
                  { title: "Best Put (CSP)", row: report.bestPutContract, tone: "text-rose-300" },
                  { title: "Best Call (CC)", row: report.bestCallContract, tone: "text-emerald-300" },
                ].map(({ title, row, tone }) => (
                  <div
                    key={title}
                    className="rounded border border-zinc-800/80 bg-zinc-950/70 p-2.5"
                  >
                    <p className="text-[10px] uppercase tracking-wider text-zinc-400">{title}</p>
                    {row ? (
                      <>
                        <p className={`mt-1 font-semibold ${tone}`}>
                          ${row.strike} · {row.expiry.slice(5)} ({row.dte}D)
                        </p>
                        <p className="mt-1 text-[11px] text-zinc-300">
                          Yield {row.annualizedYieldPct.toFixed(1)}% · VAY{" "}
                          <strong className="text-cyan-300">{row.volAdjYield.toFixed(2)}×</strong>
                        </p>
                        <p className="text-[10px] text-zinc-400">
                          Cushion {row.breakevenPct.toFixed(2)}% · PoP ≈{row.popApproxPct.toFixed(0)}%
                        </p>
                        {onOpenContract && (
                          <button
                            type="button"
                            onClick={() => onOpenContract(row.contractSymbol)}
                            className="mt-1.5 cursor-pointer text-[11px] text-cyan-400 underline hover:text-cyan-300"
                          >
                            Inspect {row.contractSymbol}
                          </button>
                        )}
                      </>
                    ) : (
                      <p className="mt-1 text-[11px] text-zinc-500">N/A</p>
                    )}
                  </div>
                ))}
              </div>
            </aside>
          </div>
        )}

        {/* Sub-view 2: By Expiry Sweet Spot */}
        {chartView === "expiry" && (
          <div className="space-y-4">
            <div
              className="h-72 min-w-0 overflow-hidden"
              role="img"
              aria-label="Volatility-Adjusted Yield term structure by expiry"
            >
              {report.byExpiry.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={report.byExpiry.map((e) => ({
                      ...e,
                      axisLabel: `${e.expiry.slice(5)} (${e.dte}D)`,
                      medianAnnYield: e.medianAnnYieldPct !== null ? Number(e.medianAnnYieldPct.toFixed(2)) : null,
                      put25VayNum: e.put25Vay !== null ? Number(e.put25Vay.toFixed(3)) : null,
                      call25VayNum: e.call25Vay !== null ? Number(e.call25Vay.toFixed(3)) : null,
                      medianVayNum: e.medianVolAdjYield !== null ? Number(e.medianVolAdjYield.toFixed(3)) : null,
                    }))}
                    margin={{ top: 16, right: 16, bottom: 5, left: 0 }}
                  >
                    <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 5" />
                    <XAxis
                      dataKey="axisLabel"
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      yAxisId="yield"
                      width={52}
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `${Number(v).toFixed(0)}%`}
                    />
                    <YAxis
                      yAxisId="vay"
                      orientation="right"
                      width={48}
                      tick={{ fill: "#22d3ee", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `${Number(v).toFixed(2)}×`}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#09090b",
                        border: "1px solid #3f3f46",
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                      formatter={(val: unknown, name: string) => {
                        const n = Number(val);
                        if (!Number.isFinite(n)) return ["N/A", name];
                        return name.includes("Yield")
                          ? [`${n.toFixed(2)}%`, name]
                          : [`${n.toFixed(2)}×`, name];
                      }}
                    />
                    <Bar
                      yAxisId="yield"
                      dataKey="medianAnnYield"
                      name="Median Ann. Yield %"
                      fill="#0e7490"
                      maxBarSize={28}
                      radius={[4, 4, 0, 0]}
                      isAnimationActive={false}
                    />
                    <Line
                      yAxisId="vay"
                      type="monotone"
                      dataKey="medianVayNum"
                      name="Median VAY"
                      stroke="#22d3ee"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                    <Line
                      yAxisId="vay"
                      type="monotone"
                      dataKey="put25VayNum"
                      name="25Δ Put VAY"
                      stroke="#fb7185"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                    <Line
                      yAxisId="vay"
                      type="monotone"
                      dataKey="call25VayNum"
                      name="25Δ Call VAY"
                      stroke="#34d399"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <p className="flex h-full items-center justify-center text-xs text-zinc-400">
                  Tidak ada expiry yang tersedia untuk filter ini.
                </p>
              )}
            </div>

            <div className="overflow-x-auto rounded-lg border border-zinc-800">
              <table className="w-full whitespace-nowrap text-right text-xs">
                <thead className="bg-zinc-950 text-zinc-400">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Expiry</th>
                    <th className="px-3 py-2 font-medium">DTE</th>
                    <th className="px-3 py-2 font-medium">ATM IV</th>
                    <th className="px-3 py-2 font-medium">Med Yield</th>
                    <th className="px-3 py-2 font-medium">Med VAY</th>
                    <th className="px-3 py-2 font-medium text-rose-300">25Δ Put VAY</th>
                    <th className="px-3 py-2 font-medium text-emerald-300">25Δ Call VAY</th>
                    <th className="px-3 py-2 font-medium">Avg Θ/V</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byExpiry.map((e) => (
                    <tr
                      key={e.expiry}
                      onClick={() => {
                        setExpiry(e.expiry);
                        setChartView("strike");
                      }}
                      className="cursor-pointer border-t border-zinc-800 text-zinc-300 hover:bg-zinc-800/40"
                    >
                      <td className="px-3 py-2 text-left text-zinc-100">
                        {e.expiry}
                        {report.bestExpirySweetSpot?.expiry === e.expiry && (
                          <span className="ml-1.5 rounded bg-amber-950 px-1.5 py-0.5 text-[10px] text-amber-300">
                            BEST
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">{e.dte}D</td>
                      <td className="px-3 py-2">{fmtPct(e.atmIvPct, 1)}</td>
                      <td className="px-3 py-2">{fmtPct(e.medianAnnYieldPct, 1)}</td>
                      <td className="px-3 py-2 font-semibold text-cyan-300">
                        {fmtRatio(e.medianVolAdjYield)}
                      </td>
                      <td className="px-3 py-2 text-rose-300">{fmtRatio(e.put25Vay)}</td>
                      <td className="px-3 py-2 text-emerald-300">{fmtRatio(e.call25Vay)}</td>
                      <td className="px-3 py-2">{fmtRatio(e.avgThetaPerVega, 2, "")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Sub-view 3: By Strike Curve */}
        {chartView === "strike" && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {report.byExpiry.map((e) => (
                <button
                  key={e.expiry}
                  type="button"
                  onClick={() => setExpiry(e.expiry)}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] ${
                    strikeCurveExpiry === e.expiry
                      ? "border-cyan-500 bg-cyan-950/50 text-cyan-300"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {e.expiry.slice(5)} ({e.dte}D)
                </button>
              ))}
            </div>

            <div
              className="h-72 min-w-0 overflow-hidden"
              role="img"
              aria-label="Annualized Yield and VAY across strikes"
            >
              {strikeCurveData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={strikeCurveData}
                    margin={{ top: 16, right: 16, bottom: 5, left: 0 }}
                  >
                    <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 5" />
                    <XAxis
                      dataKey="strikeLabel"
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      yAxisId="pct"
                      width={52}
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `${Number(v).toFixed(0)}%`}
                    />
                    <YAxis
                      yAxisId="vay"
                      orientation="right"
                      width={48}
                      tick={{ fill: "#22d3ee", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `${Number(v).toFixed(2)}×`}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#09090b",
                        border: "1px solid #3f3f46",
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                      formatter={(val: unknown, name: string) =>
                        name === "VAY Ratio"
                          ? [`${Number(val).toFixed(2)}×`, name]
                          : [`${Number(val).toFixed(2)}%`, name]
                      }
                    />
                    <Bar
                      yAxisId="pct"
                      dataKey="annYield"
                      name="Ann. Yield %"
                      maxBarSize={18}
                      isAnimationActive={false}
                    >
                      {strikeCurveData.map((entry, idx) => (
                        <Cell
                          key={idx}
                          fill={entry.optionType === "call" ? "#34d399" : "#fb7185"}
                        />
                      ))}
                    </Bar>
                    <Line
                      yAxisId="vay"
                      type="monotone"
                      dataKey="vay"
                      name="VAY Ratio"
                      stroke="#22d3ee"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <p className="flex h-full items-center justify-center text-xs text-zinc-400">
                  Tidak ada strike untuk expiry yang dipilih.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Rankings Table */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <Layers size={14} className="text-cyan-400" />
            <span>
              Top Volatility-Adjusted Yield Contracts ({sortedContracts.length.toLocaleString()})
            </span>
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <SlidersHorizontal size={12} />
            <span>Sort by</span>
            <select
              aria-label="Sort VAY contracts"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as VaySortKey)}
              className={control}
            >
              <option value="vayScore">VAY Score (0–100)</option>
              <option value="volAdjYield">VAY Ratio (Yield / IV)</option>
              <option value="vaySharpe">Sharpe Proxy ((Y−Rf)/IV)</option>
              <option value="realizedAdjYield">Realized VAY (Yield / RV)</option>
              <option value="annualizedYieldPct">Annualized Yield %</option>
              <option value="yieldPerSigmaPct">Credit / 1σ Move %</option>
              <option value="thetaPerVega">Theta / Vega</option>
              <option value="breakevenPct">Cushion (Breakeven %)</option>
              <option value="popApproxPct">PoP (≈1−|Δ|)</option>
              <option value="oi">Open Interest</option>
            </select>
          </label>
        </div>

        <div className="overflow-x-auto rounded-lg border border-zinc-800" tabIndex={0}>
          <table className="w-full whitespace-nowrap text-right text-xs">
            <thead className="bg-zinc-950 text-zinc-400">
              <tr>
                <th className="px-3 py-2.5 text-left font-medium">Workspace</th>
                <th className="px-3 py-2.5 font-medium">Expiry (DTE)</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 font-medium">Strike</th>
                <th className="px-3 py-2.5 font-medium">Credit</th>
                <th className="px-3 py-2.5 font-medium">IV %</th>
                <th className="px-3 py-2.5 font-medium">|Δ|</th>
                <th className="px-3 py-2.5 font-medium">Ann. Yield</th>
                <th className="px-3 py-2.5 font-medium text-emerald-300">VAY (Y/IV)</th>
                <th className="px-3 py-2.5 font-medium text-cyan-300">Sharpe</th>
                <th className="px-3 py-2.5 font-medium text-violet-300">Y/RV</th>
                <th className="px-3 py-2.5 font-medium">Cr/1σ</th>
                <th className="px-3 py-2.5 font-medium">Θ/V</th>
                <th className="px-3 py-2.5 font-medium">Cushion</th>
                <th className="px-3 py-2.5 font-medium">PoP</th>
                <th className="px-3 py-2.5 font-medium text-amber-300">Score</th>
              </tr>
            </thead>
            <tbody>
              {visibleContracts.map((row) => (
                <tr
                  key={`${row.expiry}-${row.optionType}-${row.strike}`}
                  className="border-t border-zinc-800 text-zinc-300 hover:bg-zinc-800/40"
                >
                  <td className="px-3 py-2 text-left">
                    <button
                      type="button"
                      disabled={!onOpenContract || !row.contractSymbol}
                      onClick={() => onOpenContract?.(row.contractSymbol)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-cyan-800 px-2 py-0.5 text-[11px] text-cyan-300 hover:bg-cyan-950 disabled:opacity-30"
                    >
                      <span>Open</span>
                      <ArrowUpRight size={11} />
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    {row.expiry} ({row.dte}D)
                  </td>
                  <td
                    className={`px-3 py-2 font-semibold ${
                      row.optionType === "call" ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {row.optionType}
                  </td>
                  <td className="px-3 py-2 text-zinc-100">{fmtStrike(row.strike)}</td>
                  <td className="px-3 py-2">${row.creditUsed.toFixed(2)}</td>
                  <td className="px-3 py-2">{row.ivPct.toFixed(1)}%</td>
                  <td className="px-3 py-2 text-zinc-400">{row.absDelta.toFixed(2)}</td>
                  <td className="px-3 py-2">{row.annualizedYieldPct.toFixed(1)}%</td>
                  <td className="px-3 py-2 font-semibold text-emerald-300">
                    {row.volAdjYield.toFixed(2)}×
                  </td>
                  <td
                    className={`px-3 py-2 ${
                      row.vaySharpe >= 0.35
                        ? "text-cyan-300"
                        : row.vaySharpe < 0
                          ? "text-rose-400"
                          : "text-zinc-300"
                    }`}
                  >
                    {row.vaySharpe.toFixed(2)}
                  </td>
                  <td className="px-3 py-2 text-violet-300">
                    {row.realizedAdjYield !== null ? `${row.realizedAdjYield.toFixed(2)}×` : "—"}
                  </td>
                  <td className="px-3 py-2">{row.yieldPerSigmaPct.toFixed(1)}%</td>
                  <td className="px-3 py-2">{fmtRatio(row.thetaPerVega, 2, "")}</td>
                  <td className="px-3 py-2">{row.breakevenPct.toFixed(2)}%</td>
                  <td className="px-3 py-2">{row.popApproxPct.toFixed(0)}%</td>
                  <td className="px-3 py-2 font-semibold text-amber-300">{row.vayScore}</td>
                </tr>
              ))}
              {!visibleContracts.length && (
                <tr>
                  <td colSpan={16} className="p-8 text-center text-zinc-400">
                    Tidak ada kontrak yang memenuhi filter Volatility-Adjusted Yield saat ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export default memo(VolatilityAdjustedYieldPanel);
