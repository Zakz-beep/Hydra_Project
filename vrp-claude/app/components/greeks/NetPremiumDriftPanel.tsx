"use client";

import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Download,
  Flame,
  Layers,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { fmtGex, type GreeksSnapshot } from "../../lib/greeks";
import {
  buildNetPremiumReport,
  loadIntradayNetPremiumDrift,
  netPremiumDriftCsv,
  sortNetPremiumContracts,
  type DriftViewMode,
  type IntradayDriftResponse,
  type PremiumSideFilter,
  type PremiumSortKey,
} from "../../lib/netPremiumDrift";

const control =
  "rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400";

const compactUsd = (val: number | null | undefined) => {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const sign = val < 0 ? "-" : val > 0 ? "+" : "";
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
};

const compactAbsUsd = (val: number | null | undefined) => {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const abs = Math.abs(val);
  if (abs >= 1e9) return `$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(abs / 1e3).toFixed(1)}K`;
  return `$${abs.toFixed(0)}`;
};

const compactSignedAxis = (val: number) => {
  if (!Number.isFinite(val)) return "—";
  return `${val < 0 ? "-" : ""}$${new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(Math.abs(val))}`;
};

const fmtStrike = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "N/A"
    : `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const distLabel = (level: number | null | undefined, spot: number) => {
  if (level === null || level === undefined || !(spot > 0)) return "Unavailable";
  const pct = (level / spot - 1) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% vs spot`;
};

function regimeBadgeClasses(regime: string): string {
  switch (regime) {
    case "STRONG_CALL_FLOW":
    case "CALL_LEANING":
      return "border-emerald-500/40 bg-emerald-950/50 text-emerald-300";
    case "STRONG_PUT_FLOW":
    case "PUT_LEANING":
      return "border-rose-500/40 bg-rose-950/50 text-rose-300";
    case "BALANCED_TWO_WAY":
      return "border-zinc-700 bg-zinc-800/60 text-zinc-200";
    default:
      return "border-zinc-700 bg-zinc-900 text-zinc-400";
  }
}

interface NetPremiumDriftPanelProps {
  data: GreeksSnapshot;
  onOpenContract?: (contractSymbol: string) => void;
}

function NetPremiumDriftPanel({
  data,
  onOpenContract,
}: NetPremiumDriftPanelProps) {
  const [chartView, setChartView] = useState<"intraday" | "strike" | "expiry">("intraday");
  const [driftMode, setDriftMode] = useState<DriftViewMode>("directional_drift");
  const [timeframe, setTimeframe] = useState<"5Min" | "15Min">("5Min");
  const [expiry, setExpiry] = useState<string>("all");
  const [rangePct, setRangePct] = useState<number | "all">(15);
  const [side, setSide] = useState<PremiumSideFilter>("all");
  const [minVolOi, setMinVolOi] = useState<number>(0);
  const [showCumulativeStrike, setShowCumulativeStrike] = useState<boolean>(false);
  const [sortKey, setSortKey] = useState<PremiumSortKey>("grossPremium");
  const [showGuide, setShowGuide] = useState<boolean>(false);

  const [intraday, setIntraday] = useState<IntradayDriftResponse | null>(null);
  const [intradayLoading, setIntradayLoading] = useState<boolean>(false);
  const [intradayError, setIntradayError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  const report = useMemo(
    () =>
      buildNetPremiumReport(data, {
        expiry,
        rangePct,
        side,
        minVolOi,
        minPremiumUsd: 0,
      }),
    [data, expiry, rangePct, side, minVolOi],
  );

  const selectedExpiry =
    expiry === "all" || report.availableExpiries.includes(expiry) ? expiry : "all";

  const sortedContracts = useMemo(
    () => sortNetPremiumContracts(report.contracts, sortKey),
    [report.contracts, sortKey],
  );
  const visibleContracts = sortedContracts.slice(0, 100);

  const fetchIntraday = useCallback(
    async (forceRefresh = false, signal?: AbortSignal) => {
      if (!data.ticker) return;
      setIntradayLoading(true);
      setIntradayError(null);
      try {
        const res = await loadIntradayNetPremiumDrift(
          {
            ticker: data.ticker,
            timeframe,
            expiry: selectedExpiry,
            refresh: forceRefresh,
          },
          signal,
        );
        setIntraday(res);
      } catch (err) {
        if (!signal?.aborted) {
          setIntraday(null);
          setIntradayError(
            err instanceof Error ? err.message : "Intraday Net Premium Drift unavailable.",
          );
        }
      } finally {
        if (!signal?.aborted) {
          setIntradayLoading(false);
        }
      }
    },
    [data.ticker, timeframe, selectedExpiry],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchIntraday(refreshNonce > 0, controller.signal);
    return () => controller.abort();
  }, [fetchIntraday, refreshNonce, data.timestamp]);

  const latestIntradayPoint =
    intraday?.available && intraday.series.length > 0
      ? intraday.series[intraday.series.length - 1]
      : null;

  const intradayPrimaryValue = latestIntradayPoint
    ? driftMode === "directional_drift"
      ? latestIntradayPoint.net_directional_drift
      : latestIntradayPoint.raw_call_put_drift
    : null;

  const handleDownloadCsv = () => {
    const csv = netPremiumDriftCsv(data, sortedContracts);
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data.ticker.replace(/[^a-z0-9.-]/gi, "_")}-net-premium-drift.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section
      aria-label="Net Premium Drift analytics"
      className="min-w-0 space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 font-mono sm:p-6"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-cyan-400">
            <Activity size={13} />
            Options Premium Flow · Intraday Drift &amp; Cross-Section
          </p>
          <h3 className="mt-1.5 text-lg font-semibold text-zinc-100">
            Net Premium Drift (Call vs Put Flow)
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
            onClick={() => setRefreshNonce((n) => n + 1)}
            disabled={intradayLoading}
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 hover:border-zinc-500 disabled:opacity-50"
          >
            <RefreshCw size={12} className={intradayLoading ? "animate-spin" : ""} />
            <span>Refresh Drift</span>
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

      {/* Collapsible Beginner Guide */}
      {showGuide && (
        <div className="grid gap-2.5 rounded-lg border border-cyan-800/60 bg-zinc-950/80 p-4 text-xs sm:grid-cols-2">
          <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
            <p className="font-semibold text-emerald-300">Net Call &amp; Put Drift (Kumulatif Sesi)</p>
            <p className="mt-1 leading-relaxed text-zinc-400">
              Garis <span className="text-emerald-300">Net Call Drift</span> naik menandakan uang masuk agresif ke opsi Call; garis{" "}
              <span className="text-rose-300">Net Put Drift</span> turun (atau menjauh di bawah) menandakan trader melepas Put atau memilih beli Call.{" "}
              <span className="text-cyan-300">Net Directional Drift</span> menggabungkan keduanya (`Net Call − Net Put`) agar mudah melihat arah dorongan uang opsi dibanding harga{" "}
              <span className="text-amber-300">Spot</span>.
            </p>
          </div>
          <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
            <p className="font-semibold text-cyan-300">Δ-Adjusted, Opening Flow &amp; Batasan Data</p>
            <p className="mt-1 leading-relaxed text-zinc-400">
              <span className="text-zinc-200">Δ-Adjusted Net</span> mengalikan premi dengan |Delta| agar taruhan searah ATM lebih berbobot daripada lotre OTM murah.{" "}
              <span className="text-amber-300">Opening Flow (Vol &gt; OI)</span> menandai posisi baru hari ini. Arah bar intraday memakai heuristik perubahan harga bar Alpaca (Close vs Open/Prev-Close), bukan tape OPRA per-tick.
            </p>
          </div>
        </div>
      )}

      {/* Controls Bar */}
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1"
              role="group"
              aria-label="Drift calculation mode"
            >
              <button
                type="button"
                aria-pressed={driftMode === "directional_drift"}
                onClick={() => setDriftMode("directional_drift")}
                className={`cursor-pointer rounded px-2.5 py-1.5 text-xs transition-colors ${
                  driftMode === "directional_drift"
                    ? "bg-zinc-800 font-semibold text-cyan-300"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                Signed Drift (Bar Heuristic)
              </button>
              <button
                type="button"
                aria-pressed={driftMode === "raw_call_put"}
                onClick={() => setDriftMode("raw_call_put")}
                className={`cursor-pointer rounded px-2.5 py-1.5 text-xs transition-colors ${
                  driftMode === "raw_call_put"
                    ? "bg-zinc-800 font-semibold text-emerald-300"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                Raw Call − Put Flow
              </button>
            </div>

            <div
              className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1"
              role="group"
              aria-label="Intraday bar timeframe"
            >
              {(["5Min", "15Min"] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  aria-pressed={timeframe === tf}
                  onClick={() => setTimeframe(tf)}
                  className={`cursor-pointer rounded px-2.5 py-1.5 text-xs transition-colors ${
                    timeframe === tf
                      ? "bg-zinc-800 font-semibold text-amber-300"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <span className="text-[11px] text-zinc-400">
            {report.contractsWithVolume.toLocaleString()} / {report.totalEligibleContracts.toLocaleString()} contracts with volume
          </span>
        </div>

        {/* Filter Inputs */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-zinc-800/80 pt-3 text-xs text-zinc-400 sm:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Expiry Date</span>
            <select
              aria-label="Net Premium expiry filter"
              value={selectedExpiry}
              onChange={(e) => setExpiry(e.target.value)}
              className={`${control} max-w-full min-w-0`}
            >
              <option value="all">All expiries ({report.availableExpiries.length})</option>
              {report.availableExpiries.map((exp) => (
                <option key={exp} value={exp}>
                  {exp}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Strike Range</span>
            <select
              aria-label="Net Premium strike range"
              value={String(rangePct)}
              onChange={(e) =>
                setRangePct(e.target.value === "all" ? "all" : Number(e.target.value))
              }
              className={control}
            >
              <option value="5">±5% spot</option>
              <option value="10">±10% spot</option>
              <option value="15">±15% spot</option>
              <option value="25">±25% spot</option>
              <option value="all">All strikes</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Option Side</span>
            <select
              aria-label="Net Premium option side"
              value={side}
              onChange={(e) => setSide(e.target.value as PremiumSideFilter)}
              className={control}
            >
              <option value="all">Calls &amp; Puts</option>
              <option value="call">Calls only</option>
              <option value="put">Puts only</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Min Vol/OI Ratio</span>
            <input
              aria-label="Minimum Vol/OI ratio"
              type="number"
              min={0}
              step={0.5}
              value={minVolOi}
              onChange={(e) => setMinVolOi(Math.max(0, Number(e.target.value) || 0))}
              className={control}
            />
          </label>
        </div>
      </div>

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Net Call − Put Prem
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Selisih Belanja Call vs Put
          </p>
          <p
            className={`mt-1.5 text-xl font-semibold ${
              report.netPremiumUsd > 0
                ? "text-emerald-400"
                : report.netPremiumUsd < 0
                  ? "text-rose-400"
                  : "text-zinc-100"
            }`}
          >
            {compactUsd(report.netPremiumUsd)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            <span className="text-emerald-400">C {compactAbsUsd(report.callPremiumUsd)}</span>{" "}
            · <span className="text-rose-400">P {compactAbsUsd(report.putPremiumUsd)}</span>
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Δ-Adjusted Net Prem
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Arus Searah Berbobot Delta
          </p>
          <p
            className={`mt-1.5 text-xl font-semibold ${
              report.netDeltaAdjUsd > 0
                ? "text-emerald-400"
                : report.netDeltaAdjUsd < 0
                  ? "text-rose-400"
                  : "text-zinc-100"
            }`}
          >
            {compactUsd(report.netDeltaAdjUsd)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            C {compactAbsUsd(report.callDeltaAdjUsd)} · P{" "}
            {compactAbsUsd(report.putDeltaAdjUsd)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Intraday Session Drift
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Kumulatif Sesi ({timeframe})
          </p>
          <p
            className={`mt-1.5 text-xl font-semibold ${
              intradayPrimaryValue === null
                ? "text-zinc-300"
                : intradayPrimaryValue > 0
                  ? "text-emerald-400"
                  : intradayPrimaryValue < 0
                    ? "text-rose-400"
                    : "text-zinc-100"
            }`}
          >
            {intradayLoading
              ? "Loading…"
              : intradayPrimaryValue !== null
                ? compactUsd(intradayPrimaryValue)
                : "Unavailable"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {latestIntradayPoint
              ? `${intraday?.session_date} · ${intraday?.coverage_pct.toFixed(0)}% chain cov.`
              : intraday?.reason
                ? "Sesi intraday belum tersedia"
                : "Fallback ke snapshot"}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Opening Flow (Vol &gt; OI)
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Porsi Pembukaan Posisi Baru
          </p>
          <p className="mt-1.5 text-xl font-semibold text-amber-300">
            {report.hasVolumeData ? `${report.openingFlowSharePct.toFixed(1)}%` : "N/A"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {compactAbsUsd(report.openingFlowUsd)} volume baru
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Peak Prem Magnet Strikes
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Konsentrasi Premi Terbesar
          </p>
          <p className="mt-1.5 text-sm font-semibold text-zinc-100">
            <span className="text-emerald-400">
              C {fmtStrike(report.peakCallPremiumStrike)}
            </span>{" "}
            <span className="text-zinc-600">/</span>{" "}
            <span className="text-rose-400">
              P {fmtStrike(report.peakPutPremiumStrike)}
            </span>
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {distLabel(report.peakCallPremiumStrike, report.spot)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Put / Call Prem Ratio
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Rasio Premi Put vs Call
          </p>
          <p className="mt-1.5 text-xl font-semibold text-zinc-100">
            {report.pcPremiumRatio !== null ? `${report.pcPremiumRatio.toFixed(2)}×` : "N/A"}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Vol: {report.callVolume.toLocaleString()} C /{" "}
            {report.putVolume.toLocaleString()} P
          </p>
        </div>
      </div>

      {/* Interactive Chart Sub-Views */}
      <div className="space-y-3 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1"
            role="tablist"
            aria-label="Net Premium Drift chart views"
          >
            {(
              [
                ["intraday", "Intraday Session Drift"],
                ["strike", "By Strike Balance"],
                ["expiry", "By Expiry Flow"],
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

          {chartView === "intraday" && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
              {driftMode === "directional_drift" ? (
                <>
                  <span className="text-emerald-400">― Net Call Drift</span>
                  <span className="text-rose-400">― Net Put Drift</span>
                  <span className="text-cyan-300">― Net Directional</span>
                </>
              ) : (
                <span className="text-cyan-300">― Cumulative Call − Put ($)</span>
              )}
              <span className="text-amber-300">┄ Underlying Spot</span>
            </div>
          )}

          {chartView === "strike" && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
              <label className="flex cursor-pointer items-center gap-1.5 text-zinc-300">
                <input
                  type="checkbox"
                  checked={showCumulativeStrike}
                  onChange={(e) => setShowCumulativeStrike(e.target.checked)}
                  className="accent-cyan-400"
                />
                <span>Show Cumulative Net</span>
              </label>
              <span className="text-emerald-400">● Calls ($)</span>
              <span className="text-rose-400">● Puts ($)</span>
              <span className="text-cyan-300">
                ― {showCumulativeStrike ? "Cumulative Net" : "Net"}
              </span>
            </div>
          )}
        </div>

        {/* Sub-view 1: Intraday Session Drift */}
        {chartView === "intraday" && (
          <div className="space-y-3">
            {intradayLoading ? (
              <div className="flex h-80 items-center justify-center text-xs text-zinc-400">
                Mengambil data bar intraday {timeframe} Alpaca untuk top 100 kontrak aktif {data.ticker}…
              </div>
            ) : intraday?.available && intraday.series.length > 0 ? (
              <>
                <div
                  className="h-80 min-w-0 overflow-hidden"
                  role="img"
                  aria-label={`Intraday Net Premium Drift curve for ${data.ticker}`}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={intraday.series}
                      margin={{ top: 16, right: 16, bottom: 5, left: 0 }}
                    >
                      <CartesianGrid stroke="#27272a" strokeDasharray="3 5" />
                      <XAxis
                        dataKey="time_label"
                        tick={{ fill: "#a1a1aa", fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        minTickGap={22}
                      />
                      <YAxis
                        yAxisId="prem"
                        width={62}
                        tick={{ fill: "#a1a1aa", fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={compactSignedAxis}
                      />
                      <YAxis
                        yAxisId="spot"
                        orientation="right"
                        domain={["auto", "auto"]}
                        width={56}
                        tick={{ fill: "#fbbf24", fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => `$${Number(v).toFixed(0)}`}
                      />
                      <ReferenceLine yAxisId="prem" y={0} stroke="#52525b" />
                      <Tooltip
                        contentStyle={{
                          background: "#09090b",
                          border: "1px solid #3f3f46",
                          borderRadius: 8,
                          fontSize: 11,
                        }}
                        labelFormatter={(v) => `${intraday.session_date} · ${v} NY`}
                        formatter={(value: unknown, name: string) => {
                          const n = Number(value);
                          if (!Number.isFinite(n)) return ["—", name];
                          if (name === "Spot Price") return [`$${n.toFixed(2)}`, name];
                          return [fmtGex(n), name];
                        }}
                      />
                      {driftMode === "directional_drift" ? (
                        <>
                          <Line
                            yAxisId="prem"
                            type="monotone"
                            dataKey="net_call_drift"
                            name="Net Call Drift"
                            stroke="#34d399"
                            strokeWidth={2}
                            dot={false}
                            isAnimationActive={false}
                          />
                          <Line
                            yAxisId="prem"
                            type="monotone"
                            dataKey="net_put_drift"
                            name="Net Put Drift"
                            stroke="#fb7185"
                            strokeWidth={2}
                            dot={false}
                            isAnimationActive={false}
                          />
                          <Line
                            yAxisId="prem"
                            type="monotone"
                            dataKey="net_directional_drift"
                            name="Net Directional Drift"
                            stroke="#22d3ee"
                            strokeWidth={2.2}
                            dot={false}
                            isAnimationActive={false}
                          />
                        </>
                      ) : (
                        <Line
                          yAxisId="prem"
                          type="monotone"
                          dataKey="raw_call_put_drift"
                          name="Cumulative Call − Put"
                          stroke="#22d3ee"
                          strokeWidth={2.4}
                          dot={false}
                          isAnimationActive={false}
                        />
                      )}
                      <Line
                        yAxisId="spot"
                        type="monotone"
                        dataKey="spot"
                        name="Spot Price"
                        stroke="#fbbf24"
                        strokeWidth={1.6}
                        strokeDasharray="4 3"
                        dot={false}
                        connectNulls
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2.5 text-[11px] text-zinc-400">
                  <span>
                    Session: <strong className="text-zinc-200">{intraday.session_date}</strong> ·{" "}
                    {intraday.tracked_calls} Calls + {intraday.tracked_puts} Puts (
                    <strong className="text-cyan-300">{intraday.coverage_pct.toFixed(1)}%</strong> notional coverage)
                  </span>
                  <span className="text-zinc-500">{intraday.basis_note}</span>
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-6 text-center text-xs">
                <p className="font-semibold text-zinc-200">
                  Intraday Session Drift belum tersedia saat ini
                </p>
                <p className="mx-auto mt-1.5 max-w-xl leading-relaxed text-zinc-400">
                  {intradayError ||
                    intraday?.reason ||
                    "Backend bar intraday sedang offline atau sesi belum melewati cutoff 16 menit Alpaca."}
                </p>
                <button
                  type="button"
                  onClick={() => setChartView("strike")}
                  className="mt-3 cursor-pointer rounded-md border border-cyan-700/70 bg-cyan-950/40 px-3 py-1.5 text-xs text-cyan-300 hover:bg-cyan-950"
                >
                  Lihat Balance Premi per Strike
                </button>
              </div>
            )}
          </div>
        )}

        {/* Sub-view 2: By Strike Balance */}
        {chartView === "strike" && (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
            <div
              className="h-80 min-w-0 overflow-hidden"
              role="img"
              aria-label="Net Options Premium by Strike"
            >
              {report.byStrike.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={report.byStrike}
                    margin={{ top: 22, right: 16, bottom: 5, left: 0 }}
                    stackOffset="sign"
                  >
                    <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 5" />
                    <XAxis
                      dataKey="strike"
                      type="number"
                      domain={["dataMin", "dataMax"]}
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
                    />
                    <YAxis
                      width={60}
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={compactSignedAxis}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#09090b",
                        border: "1px solid #3f3f46",
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                      labelFormatter={(value) =>
                        `Strike $${Number(value).toLocaleString()} (${distLabel(Number(value), report.spot)})`
                      }
                      formatter={(value: number, name: string) => [fmtGex(value), name]}
                    />
                    <ReferenceLine y={0} stroke="#52525b" />
                    {report.spot > 0 && (
                      <ReferenceLine
                        x={report.spot}
                        ifOverflow="extendDomain"
                        stroke="#22d3ee"
                        strokeDasharray="4 4"
                        label={{ value: "Spot", position: "insideTopLeft", fill: "#22d3ee", fontSize: 10 }}
                      />
                    )}
                    {data.gamma_flip !== null && data.gamma_flip !== undefined && (
                      <ReferenceLine
                        x={data.gamma_flip}
                        ifOverflow="extendDomain"
                        stroke="#fbbf24"
                        strokeDasharray="3 3"
                        label={{ value: "Γ Flip", position: "insideTopRight", fill: "#fbbf24", fontSize: 10 }}
                      />
                    )}
                    <Bar
                      dataKey="callPremium"
                      name="Call Premium ($)"
                      stackId="np"
                      fill="#34d399"
                      maxBarSize={14}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="putPremium"
                      name="Put Premium ($)"
                      stackId="np"
                      fill="#fb7185"
                      maxBarSize={14}
                      isAnimationActive={false}
                    />
                    <Line
                      dataKey={showCumulativeStrike ? "cumulativeNetPremium" : "netPremium"}
                      name={showCumulativeStrike ? "Cumulative Net ($)" : "Net Premium ($)"}
                      stroke="#22d3ee"
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <p className="flex h-full items-center justify-center text-xs text-zinc-400">
                  Tidak ada kontrak dengan volume &amp; premi valid pada filter ini.
                </p>
              )}
            </div>

            <aside className="space-y-3 rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-zinc-200">
                <SlidersHorizontal size={14} className="text-cyan-400" />
                <span>Premium Magnets</span>
              </div>
              <dl className="space-y-2.5">
                <div>
                  <dt className="text-[11px] text-zinc-400">Peak Call $ Strike</dt>
                  <dd className="flex items-baseline justify-between font-semibold text-emerald-400">
                    <span>{fmtStrike(report.peakCallPremiumStrike)}</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {distLabel(report.peakCallPremiumStrike, report.spot)}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Peak Put $ Strike</dt>
                  <dd className="flex items-baseline justify-between font-semibold text-rose-400">
                    <span>{fmtStrike(report.peakPutPremiumStrike)}</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {distLabel(report.peakPutPremiumStrike, report.spot)}
                    </span>
                  </dd>
                </div>
                <div className="border-t border-zinc-800 pt-2">
                  <dt className="text-[11px] text-zinc-400">Total Call Notional</dt>
                  <dd className="font-semibold text-emerald-300">
                    {compactAbsUsd(report.callPremiumUsd)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Total Put Notional</dt>
                  <dd className="font-semibold text-rose-300">
                    {compactAbsUsd(report.putPremiumUsd)}
                  </dd>
                </div>
                <div className="border-t border-zinc-800 pt-2">
                  <dt className="text-[11px] text-zinc-400">Opening Share (Vol &gt; OI)</dt>
                  <dd className="font-semibold text-amber-300">
                    {report.hasVolumeData ? `${report.openingFlowSharePct.toFixed(1)}%` : "N/A"}
                  </dd>
                </div>
              </dl>
            </aside>
          </div>
        )}

        {/* Sub-view 3: By Expiry Flow */}
        {chartView === "expiry" && (
          <div className="space-y-4">
            <div className="h-72 min-w-0 overflow-hidden" role="img" aria-label="Net Premium by Expiry">
              {report.byExpiry.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={report.byExpiry}
                    margin={{ top: 16, right: 16, bottom: 5, left: 0 }}
                  >
                    <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 5" />
                    <XAxis
                      dataKey="expiry"
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      width={60}
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={compactSignedAxis}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#09090b",
                        border: "1px solid #3f3f46",
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                      formatter={(value: number, name: string) => [fmtGex(value), name]}
                    />
                    <ReferenceLine y={0} stroke="#52525b" />
                    <Bar dataKey="callPremium" name="Call Prem ($)" fill="#34d399" maxBarSize={22} isAnimationActive={false} />
                    <Bar dataKey="putPremium" name="Put Prem ($)" fill="#fb7185" maxBarSize={22} isAnimationActive={false} />
                    <Line dataKey="netPremium" name="Net Prem ($)" stroke="#22d3ee" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <p className="flex h-full items-center justify-center text-xs text-zinc-400">
                  Tidak ada expiry dengan volume opsi valid pada filter ini.
                </p>
              )}
            </div>

            <div className="overflow-x-auto rounded-lg border border-zinc-800">
              <table className="w-full whitespace-nowrap text-right text-xs">
                <thead className="bg-zinc-950 text-zinc-400">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Expiry</th>
                    <th className="px-3 py-2 font-medium">DTE</th>
                    <th className="px-3 py-2 font-medium">Call Prem</th>
                    <th className="px-3 py-2 font-medium">Put Prem</th>
                    <th className="px-3 py-2 font-medium">Net Prem</th>
                    <th className="px-3 py-2 font-medium">Δ-Adj Net</th>
                    <th className="px-3 py-2 font-medium">Opening %</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byExpiry.map((row) => (
                    <tr key={row.expiry} className="border-t border-zinc-800 text-zinc-300 hover:bg-zinc-800/40">
                      <td className="px-3 py-2 text-left text-zinc-100">{row.label}</td>
                      <td className="px-3 py-2">{row.dte}d</td>
                      <td className="px-3 py-2 text-emerald-400">{compactAbsUsd(row.callPremium)}</td>
                      <td className="px-3 py-2 text-rose-400">{compactAbsUsd(row.putPremium)}</td>
                      <td className={`px-3 py-2 font-semibold ${row.netPremium >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {compactUsd(row.netPremium)}
                      </td>
                      <td className={`px-3 py-2 ${row.deltaAdjNetPremium >= 0 ? "text-cyan-300" : "text-rose-300"}`}>
                        {compactUsd(row.deltaAdjNetPremium)}
                      </td>
                      <td className="px-3 py-2 text-amber-300">{row.openingSharePct.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Top Active Dollar Premium Contracts Table */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <Layers size={14} className="text-cyan-400" />
            <span>Top Dollar Premium Contracts ({sortedContracts.length.toLocaleString()} active)</span>
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <span>Sort by</span>
            <select
              aria-label="Sort Net Premium contracts"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as PremiumSortKey)}
              className={control}
            >
              <option value="grossPremium">Largest $ Premium</option>
              <option value="deltaAdjPremium">Largest Δ-Adj $</option>
              <option value="volOiRatio">Vol / OI Ratio</option>
              <option value="volume">Contract Volume</option>
              <option value="strike">Strike Ascending</option>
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
                <th className="px-3 py-2.5 font-medium">Vol</th>
                <th className="px-3 py-2.5 font-medium">OI</th>
                <th className="px-3 py-2.5 font-medium">Vol/OI</th>
                <th className="px-3 py-2.5 font-medium">Mid</th>
                <th className="px-3 py-2.5 font-medium">Delta</th>
                <th className="px-3 py-2.5 font-medium">$ Premium</th>
                <th className="px-3 py-2.5 font-medium">Δ-Adj $</th>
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
                    {row.expiry} ({row.dte}d)
                  </td>
                  <td
                    className={`px-3 py-2 font-semibold ${
                      row.optionType === "call" ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {row.optionType}
                  </td>
                  <td className="px-3 py-2 text-zinc-100">${row.strike.toLocaleString()}</td>
                  <td className="px-3 py-2">{row.volume.toLocaleString()}</td>
                  <td className="px-3 py-2">{row.oi.toLocaleString()}</td>
                  <td className="px-3 py-2">
                    {row.volOiRatio !== null ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] ${
                          row.isOpeningFlow
                            ? "border border-amber-500/40 bg-amber-950/40 text-amber-300"
                            : "text-zinc-300"
                        }`}
                      >
                        {row.isOpeningFlow && <Flame size={10} />}
                        {row.volOiRatio.toFixed(2)}×
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2">${row.midPrice.toFixed(2)}</td>
                  <td className="px-3 py-2 text-zinc-400">{row.delta.toFixed(3)}</td>
                  <td
                    className={`px-3 py-2 font-semibold ${
                      row.optionType === "call" ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {compactAbsUsd(row.grossPremium)}
                  </td>
                  <td className="px-3 py-2 text-cyan-300">
                    {compactAbsUsd(row.deltaAdjPremium)}
                  </td>
                </tr>
              ))}
              {!visibleContracts.length && (
                <tr>
                  <td colSpan={11} className="p-8 text-center text-zinc-400">
                    Tidak ada kontrak dengan volume opsi valid pada filter saat ini.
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

export default memo(NetPremiumDriftPanel);
