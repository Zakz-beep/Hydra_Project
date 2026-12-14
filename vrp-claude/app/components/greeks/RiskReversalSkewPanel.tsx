"use client";

import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  Cell,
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
  BookOpen,
  Database,
  Download,
  Layers,
  Save,
  SlidersHorizontal,
  TrendingUp,
} from "lucide-react";
import type { GreeksSnapshot } from "../../lib/greeks";
import {
  buildRiskReversalReport,
  classifySkewRegime,
  computeHistoricalSkewStats,
  riskReversalSkewCsv,
  type DeltaWingQuote,
  type ExpirySkewRow,
  type SkewConvention,
  type SkewHistoryPoint,
} from "../../lib/riskReversalSkew";
import type { IvQualityMode } from "../../lib/volatilitySurface";

const control =
  "rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400";

const fmtPts = (v: number | null | undefined, digits = 2) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "N/A";
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)} pts`;
};

const fmtPct = (v: number | null | undefined, digits = 2) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "N/A";
  return `${v.toFixed(digits)}%`;
};

const fmtRatio = (v: number | null | undefined, suffix = "x") => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "N/A";
  return `${v.toFixed(2)}${suffix}`;
};

const fmtUsd = (v: number | null | undefined, signed = false) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "N/A";
  const prefix = signed ? (v >= 0 ? "+$" : "-$") : "$";
  return `${prefix}${Math.abs(v).toFixed(2)}`;
};

const fmtStrike = (v: number | null | undefined) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "N/A";
  return `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
};

function regimeBadgeClasses(regime: string): string {
  switch (regime) {
    case "STEEP_PUT_SKEW":
      return "border-rose-500/40 bg-rose-950/50 text-rose-300";
    case "NORMAL_PUT_SKEW":
      return "border-amber-500/40 bg-amber-950/50 text-amber-300";
    case "FLAT_BALANCED":
      return "border-zinc-700 bg-zinc-800/60 text-zinc-300";
    case "CALL_SKEW_CHASING":
      return "border-cyan-500/40 bg-cyan-950/50 text-cyan-300";
    default:
      return "border-zinc-700 bg-zinc-900 text-zinc-400";
  }
}

function deltaAxisTickFormatter(val: number): string {
  if (Math.abs(val - 0.1) < 0.03) return "10Δ P";
  if (Math.abs(val - 0.25) < 0.03) return "25Δ P";
  if (Math.abs(val - 0.5) < 0.03) return "50Δ ATM";
  if (Math.abs(val - 0.75) < 0.03) return "25Δ C";
  if (Math.abs(val - 0.9) < 0.03) return "10Δ C";
  return "";
}

interface RiskReversalSkewPanelProps {
  data: GreeksSnapshot;
  onOpenContract?: (contractSymbol: string) => void;
}

function RiskReversalSkewPanel({
  data,
  onOpenContract,
}: RiskReversalSkewPanelProps) {
  const [convention, setConvention] = useState<SkewConvention>("put_minus_call");
  const [ivQuality, setIvQuality] = useState<IvQualityMode>("screened");
  const [minOi, setMinOi] = useState<number>(0);
  const [selectedExpiry, setSelectedExpiry] = useState<string>("");
  const [subView, setSubView] = useState<"term" | "smile" | "history">("term");
  const [showGuide, setShowGuide] = useState<boolean>(false);

  const [history, setHistory] = useState<SkewHistoryPoint[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyUnavailable, setHistoryUnavailable] = useState<boolean>(false);
  const [savingSnapshot, setSavingSnapshot] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const report = useMemo(
    () =>
      buildRiskReversalReport(data, {
        convention,
        ivQuality,
        minOi,
      }),
    [data, convention, ivQuality, minOi],
  );

  const activeRow: ExpirySkewRow | null = useMemo(() => {
    if (!report.expiries.length) return null;
    if (selectedExpiry) {
      const matched = report.expiries.find((e) => e.expiry === selectedExpiry);
      if (matched) return matched;
    }
    return report.benchmark ?? report.expiries[0] ?? null;
  }, [report.expiries, report.benchmark, selectedExpiry]);

  const activeClassification = useMemo(
    () =>
      classifySkewRegime(
        activeRow?.rr25 ?? null,
        activeRow?.atmIv ?? null,
        convention,
      ),
    [activeRow, convention],
  );

  const activeTailRatio = useMemo(() => {
    if (
      !activeRow ||
      activeRow.rr10 === null ||
      activeRow.rr25 === null ||
      Math.abs(activeRow.rr25) < 0.25
    ) {
      return null;
    }
    return activeRow.rr10 / activeRow.rr25;
  }, [activeRow]);

  // Fetch historical skew series from Neon DB
  const fetchHistory = useCallback(async () => {
    if (!data.ticker) return;
    setHistoryLoading(true);
    try {
      const res = await fetch(
        `/api/neon/skew?ticker=${encodeURIComponent(data.ticker)}&limit=90`,
      );
      const json = await res.json();
      if (Array.isArray(json.history)) {
        setHistory(json.history);
      }
      setHistoryUnavailable(Boolean(json.unavailable));
    } catch {
      setHistoryUnavailable(true);
    } finally {
      setHistoryLoading(false);
    }
  }, [data.ticker]);

  useEffect(() => {
    setSaveMessage(null);
    void fetchHistory();
  }, [fetchHistory]);

  const histStats = useMemo(
    () => computeHistoricalSkewStats(activeRow, history, convention),
    [activeRow, history, convention],
  );

  const handleSaveSnapshot = async () => {
    if (!activeRow || savingSnapshot) return;
    setSavingSnapshot(true);
    setSaveMessage(null);

    // Always persist canonical put_minus_call skew values in Neon
    const signFlip = convention === "put_minus_call" ? 1 : -1;
    const canonicalRr25 = activeRow.rr25 !== null ? activeRow.rr25 * signFlip : null;
    const canonicalRr10 = activeRow.rr10 !== null ? activeRow.rr10 * signFlip : null;
    const canonicalNorm =
      activeRow.normSkew25 !== null ? activeRow.normSkew25 * signFlip : null;

    try {
      const res = await fetch("/api/neon/skew", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: data.ticker,
          spot: report.spot,
          benchmarkExpiry: activeRow.expiry,
          benchmarkDte: activeRow.dte,
          atmIv: activeRow.atmIv,
          rr25: canonicalRr25,
          rr10: canonicalRr10,
          bf25: activeRow.bf25,
          bf10: activeRow.bf10,
          normSkew25: canonicalNorm,
          skewSlope: activeRow.skewSlope,
          skewRegime: activeClassification.regime,
          dataSource: data.data_source,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setSaveMessage({
          ok: false,
          text: json.error || "Failed to save skew snapshot.",
        });
      } else {
        if (json.record) {
          setHistory((prev) => [...prev, json.record]);
        }
        setHistoryUnavailable(false);
        setSaveMessage({
          ok: true,
          text: `Saved ${activeRow.expiry} (${activeRow.dte}D) skew to Neon DB.`,
        });
      }
    } catch {
      setSaveMessage({ ok: false, text: "Network error saving snapshot." });
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleDownloadCsv = () => {
    const csv = riskReversalSkewCsv(data.ticker, convention, report.expiries);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data.ticker}-risk-reversal-skew.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const termChartData = useMemo(
    () =>
      report.expiries
        .filter((r) => r.rr25 !== null || r.atmIv !== null)
        .map((r) => ({
          axisLabel: `${r.expiry.slice(5)} (${r.dte}D)`,
          expiry: r.expiry,
          dte: r.dte,
          rr25: r.rr25 !== null ? Number(r.rr25.toFixed(2)) : null,
          rr10: r.rr10 !== null ? Number(r.rr10.toFixed(2)) : null,
          bf25: r.bf25 !== null ? Number(r.bf25.toFixed(2)) : null,
          atmIv: r.atmIv !== null ? Number(r.atmIv.toFixed(2)) : null,
        })),
    [report.expiries],
  );

  const historyChartData = useMemo(() => {
    const signMult = convention === "put_minus_call" ? 1 : -1;
    return history.map((h) => ({
      dateLabel: h.createdAt.slice(5, 16).replace("T", " "),
      expiry: h.benchmarkExpiry,
      rr25:
        h.rr25 !== null && Number.isFinite(h.rr25)
          ? Number((h.rr25 * signMult).toFixed(2))
          : null,
      rr10:
        h.rr10 !== null && Number.isFinite(h.rr10)
          ? Number((h.rr10 * signMult).toFixed(2))
          : null,
      bf25:
        h.bf25 !== null && Number.isFinite(h.bf25)
          ? Number(h.bf25.toFixed(2))
          : null,
      atmIv:
        h.atmIv !== null && Number.isFinite(h.atmIv)
          ? Number(h.atmIv.toFixed(2))
          : null,
    }));
  }, [history, convention]);

  const rr25Tone =
    activeClassification.regime === "STEEP_PUT_SKEW"
      ? "text-rose-400"
      : activeClassification.regime === "NORMAL_PUT_SKEW"
        ? "text-amber-300"
        : activeClassification.regime === "CALL_SKEW_CHASING"
          ? "text-cyan-400"
          : "text-zinc-100";

  const wingRows: Array<{ label: string; quote: DeltaWingQuote | null }> = activeRow
    ? [
        { label: "10Δ Put (Tail Downside)", quote: activeRow.wing10P },
        { label: "25Δ Put (Protection Wing)", quote: activeRow.wing25P },
        { label: "25Δ Call (Upside Wing)", quote: activeRow.wing25C },
        { label: "10Δ Call (Tail Upside)", quote: activeRow.wing10C },
      ]
    : [];

  return (
    <div className="min-w-0 space-y-4 font-mono">
      {/* Control & Methodology Header */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-cyan-400">
              <TrendingUp size={13} /> Constant-Delta Skew Desk
            </p>
            <h3 className="mt-1 text-base font-semibold text-zinc-100">
              25Δ & 10Δ Risk Reversal Skew & Butterfly Monitor
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${regimeBadgeClasses(activeClassification.regime)}`}
            >
              {activeClassification.label}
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
              <BookOpen size={12} />
              <span>Panduan & Istilah</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveSnapshot()}
              disabled={!activeRow || savingSnapshot}
              className="flex cursor-pointer items-center gap-1.5 rounded-md border border-cyan-500/50 bg-cyan-950/40 px-2.5 py-1.5 text-xs text-cyan-300 hover:bg-cyan-950/70 disabled:opacity-50"
            >
              <Save size={12} />
              <span>{savingSnapshot ? "Saving…" : "Save to Neon"}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              disabled={!report.expiries.length}
              className="flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 hover:border-zinc-500 disabled:opacity-50"
            >
              <Download size={12} />
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Filters & Toggles */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-zinc-800 pt-3 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-zinc-400">
            <SlidersHorizontal size={12} className="shrink-0 text-cyan-400" />
            <span>Convention:</span>
            <div className="inline-flex max-w-full overflow-hidden rounded-md border border-zinc-700 bg-zinc-950">
              <button
                type="button"
                aria-pressed={convention === "put_minus_call"}
                onClick={() => setConvention("put_minus_call")}
                className={`cursor-pointer px-2 py-1 text-[11px] sm:px-2.5 sm:text-xs ${
                  convention === "put_minus_call"
                    ? "bg-cyan-500/20 text-cyan-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Put − Call (Equity)
              </button>
              <button
                type="button"
                aria-pressed={convention === "call_minus_put"}
                onClick={() => setConvention("call_minus_put")}
                className={`cursor-pointer border-l border-zinc-700 px-2 py-1 text-[11px] sm:px-2.5 sm:text-xs ${
                  convention === "call_minus_put"
                    ? "bg-cyan-500/20 text-cyan-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Call − Put (FX)
              </button>
            </div>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-zinc-400">
            <span>Quotes:</span>
            <div className="inline-flex overflow-hidden rounded-md border border-zinc-700 bg-zinc-950">
              <button
                type="button"
                aria-pressed={ivQuality === "screened"}
                onClick={() => setIvQuality("screened")}
                className={`cursor-pointer px-2 py-1 text-[11px] sm:px-2.5 sm:text-xs ${
                  ivQuality === "screened"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Screened
              </button>
              <button
                type="button"
                aria-pressed={ivQuality === "raw"}
                onClick={() => setIvQuality("raw")}
                className={`cursor-pointer border-l border-zinc-700 px-2 py-1 text-[11px] sm:px-2.5 sm:text-xs ${
                  ivQuality === "raw"
                    ? "bg-amber-500/20 text-amber-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Raw
              </button>
            </div>
            {report.qualityReport.available && (
              <span className="text-[11px] text-zinc-500">
                ({report.qualityReport.kept}/{report.qualityReport.total} kept)
              </span>
            )}
          </div>

          <label className="flex items-center gap-1.5 text-zinc-400">
            <span>Min OI:</span>
            <input
              type="number"
              min={0}
              step={10}
              value={minOi}
              onChange={(e) => setMinOi(Math.max(0, Number(e.target.value) || 0))}
              className={`${control} w-20`}
              aria-label="Minimum open interest"
            />
          </label>

          <label className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 text-zinc-400">
            <span className="shrink-0">Benchmark Expiry:</span>
            <select
              value={selectedExpiry}
              onChange={(e) => setSelectedExpiry(e.target.value)}
              className={`${control} max-w-full min-w-0`}
              aria-label="Select benchmark expiry"
            >
              <option value="">
                Auto (~30D:{" "}
                {report.benchmark
                  ? `${report.benchmark.expiry} · ${report.benchmark.dte}D`
                  : "N/A"}
                )
              </option>
              {report.expiries.map((r) => (
                <option key={r.expiry} value={r.expiry}>
                  {r.expiry} ({r.dte}D)
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-zinc-400">
          {activeClassification.note}
        </p>

        {showGuide && (
          <div className="mt-4 space-y-4 rounded-lg border border-cyan-800/60 bg-zinc-950/80 p-4 text-xs">
            <div>
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                Kamus Istilah Sederhana
              </h4>
              <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                <div className="rounded-md border border-zinc-800/80 bg-zinc-900/50 p-2.5">
                  <p className="font-semibold text-zinc-100">
                    25Δ Risk Reversal (Mahal Put vs Call)
                  </p>
                  <p className="mt-1 leading-relaxed text-zinc-400">
                    Perbandingan harga asuransi turun (Put) vs taruhan naik (Call). Positif tinggi (
                    <span className="text-rose-300">+5 pts</span> ke atas) = pasar takut crash / banyak beli Put. Negatif (
                    <span className="text-cyan-300">&lt; -1 pts</span>) = pasar FOMO ngejar naik (Call lebih mahal).
                  </p>
                </div>
                <div className="rounded-md border border-zinc-800/80 bg-zinc-900/50 p-2.5">
                  <p className="font-semibold text-zinc-100">
                    10Δ Tail Skew (Asuransi Crash Ekstrem)
                  </p>
                  <p className="mt-1 leading-relaxed text-zinc-400">
                    Sama seperti 25Δ, tapi untuk kejadian ekstrem jauh dari harga spot.{" "}
                    <span className="text-amber-300">Tail Ratio &gt; 1.8x</span> menandakan permintaan asuransi crash besar meningkat.
                  </p>
                </div>
                <div className="rounded-md border border-zinc-800/80 bg-zinc-900/50 p-2.5">
                  <p className="font-semibold text-zinc-100">
                    25Δ Butterfly (Potensi Gerak Liar)
                  </p>
                  <p className="mt-1 leading-relaxed text-zinc-400">
                    Mengukur apakah opsi pinggir (sayap) lebih mahal dari tengah (ATM). Makin tinggi positif = pasar memperkirakan pergerakan ekstrem/lebar.
                  </p>
                </div>
                <div className="rounded-md border border-zinc-800/80 bg-zinc-900/50 p-2.5">
                  <p className="font-semibold text-zinc-100">
                    Vol-Norm Skew (RR25 / ATM)
                  </p>
                  <p className="mt-1 leading-relaxed text-zinc-400">
                    Skew dibagi level ATM IV agar adil membandingkan saat market tenang vs panik. Di atas{" "}
                    <span className="text-zinc-200">+25%</span> = ketakutan relatif tinggi.
                  </p>
                </div>
                <div className="rounded-md border border-zinc-800/80 bg-zinc-900/50 p-2.5">
                  <p className="font-semibold text-zinc-100">
                    Term Slope (Panik Dekat vs Jauh)
                  </p>
                  <p className="mt-1 leading-relaxed text-zinc-400">
                    Selisih skew expiry terdekat dikurangi terjauh. Positif = panik jangka pendek (jelang CPI/FOMC/Earnings); negatif = jangka pendek lebih tenang.
                  </p>
                </div>
                <div className="rounded-md border border-zinc-800/80 bg-zinc-900/50 p-2.5">
                  <p className="font-semibold text-zinc-100">
                    Put − Call vs Call − Put
                  </p>
                  <p className="mt-1 leading-relaxed text-zinc-400">
                    <span className="text-zinc-200">Put − Call</span> adalah standar saham/indeks AS (angka positif = takut turun).{" "}
                    <span className="text-zinc-200">Call − Put</span> adalah standar FX/Crypto (angka positif = FOMO naik).
                  </p>
                </div>
              </div>
            </div>

            <div className="border-t border-zinc-800 pt-3">
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                Cara Pakai Cepat (3 Langkah)
              </h4>
              <ol className="mt-2 list-inside list-decimal space-y-1.5 text-zinc-300">
                <li>
                  <span className="font-semibold text-zinc-100">Baca Sentimen:</span>{" "}
                  Lihat badge status &amp; angka <span className="text-zinc-100">25Δ RR</span> untuk mengetahui apakah market takut turun atau FOMO naik.
                </li>
                <li>
                  <span className="font-semibold text-zinc-100">Cek Waktu &amp; Kurva:</span>{" "}
                  Buka <span className="text-zinc-100">Term Structure</span> &amp; <span className="text-zinc-100">Delta Smile</span> untuk melihat apakah kepanikan hanya di expiry dekat (event) atau menyeluruh.
                </li>
                <li>
                  <span className="font-semibold text-zinc-100">Bandingkan Histori:</span>{" "}
                  Klik <span className="text-cyan-300">Save to Neon</span> secara berkala agar tab <span className="text-zinc-100">Historical Skew &amp; Percentiles</span> menghitung posisi skew hari ini dibanding histori (misal <span className="text-amber-300">&gt; 85th pct</span> = harga asuransi Put sudah sangat mahal).
                </li>
              </ol>
            </div>
          </div>
        )}

        {saveMessage && (
          <p
            role="status"
            className={`mt-2 rounded-md border px-3 py-1.5 text-xs ${
              saveMessage.ok
                ? "border-emerald-700/60 bg-emerald-950/30 text-emerald-300"
                : "border-rose-700/60 bg-rose-950/30 text-rose-300"
            }`}
          >
            {saveMessage.text}
          </p>
        )}
      </div>

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            25Δ Risk Reversal
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Mahal Put vs Call (Takut Turun vs FOMO)
          </p>
          <p className={`mt-2 break-words text-xl font-semibold sm:text-2xl ${rr25Tone}`}>
            {fmtPts(activeRow?.rr25)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            {activeRow ? `${activeRow.label} (${activeRow.dte}D)` : "No benchmark"}
            {histStats.hasEnoughHistory && histStats.rr25Percentile !== null
              ? ` · P${Math.round(histStats.rr25Percentile)}`
              : ""}
            {histStats.hasEnoughHistory && histStats.rr25ZScore !== null
              ? ` (z ${histStats.rr25ZScore >= 0 ? "+" : ""}${histStats.rr25ZScore.toFixed(1)})`
              : ""}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            10Δ Tail Skew
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Asuransi Crash Ekstrem
          </p>
          <p className="mt-2 break-words text-xl font-semibold text-amber-300 sm:text-2xl">
            {fmtPts(activeRow?.rr10)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Tail ratio (RR10/RR25): {fmtRatio(activeTailRatio)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            25Δ Butterfly (BF25)
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Sayap vs Tengah (Potensi Gerak Liar)
          </p>
          <p className="mt-2 break-words text-xl font-semibold text-emerald-400 sm:text-2xl">
            {fmtPts(activeRow?.bf25)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Wing curvature · BF10: {fmtPts(activeRow?.bf10)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Vol-Norm Skew (RR25/ATM)
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Skew Relatif dibanding ATM IV
          </p>
          <p className="mt-2 break-words text-xl font-semibold text-zinc-100 sm:text-2xl">
            {activeRow?.normSkew25 !== null && activeRow?.normSkew25 !== undefined
              ? `${activeRow.normSkew25 >= 0 ? "+" : ""}${(activeRow.normSkew25 * 100).toFixed(1)}%`
              : "N/A"}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Slope (-10%): {fmtPts(activeRow?.skewSlope)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            25Δ Put vs Call IV
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            IV &amp; Premi Put vs Call 25Δ
          </p>
          <p className="mt-2 break-words text-base font-semibold text-zinc-100 sm:text-lg">
            {activeRow?.wing25P && activeRow?.wing25C
              ? `${activeRow.wing25P.ivPct.toFixed(1)}% / ${activeRow.wing25C.ivPct.toFixed(1)}%`
              : "N/A"}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            RR Mid: {fmtUsd(activeRow?.rr25Mid, true)} · Strangle:{" "}
            {fmtUsd(activeRow?.strangle25Mid)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            Term Slope (Front − Back)
          </p>
          <p className="mt-0.5 text-[11px] text-cyan-300/80">
            Panik Jangka Pendek vs Panjang
          </p>
          <p
            className={`mt-2 break-words text-xl font-semibold sm:text-2xl ${
              report.termSkewSlope === null
                ? "text-zinc-100"
                : report.termSkewSlope > 0
                  ? "text-rose-400"
                  : "text-cyan-400"
            }`}
          >
            {fmtPts(report.termSkewSlope)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            ATM IV: {fmtPct(activeRow?.atmIv)}
          </p>
        </div>
      </div>

      {/* Interactive Chart Sub-Views */}
      <section className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Risk reversal chart views"
            className="inline-flex flex-wrap gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subView === "term"}
              onClick={() => setSubView("term")}
              className={`flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 ${
                subView === "term"
                  ? "bg-zinc-800 text-cyan-300"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Layers size={13} />
              <span>Term Structure (RR & BF)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === "smile"}
              onClick={() => setSubView("smile")}
              className={`flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 ${
                subView === "smile"
                  ? "bg-zinc-800 text-cyan-300"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Activity size={13} />
              <span>Delta Smile Inspector</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === "history"}
              onClick={() => setSubView("history")}
              className={`flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 ${
                subView === "history"
                  ? "bg-zinc-800 text-cyan-300"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Database size={13} />
              <span>Historical Skew & Percentiles</span>
            </button>
          </div>

          <span className="text-[11px] text-zinc-400">
            {subView === "term"
              ? "RR25 bars (Rose = Put Bid, Cyan = Call Bid) · RR10 & BF25 vs ATM IV"
              : subView === "smile"
                ? `Delta-Space IV Curve · ${activeRow ? `${activeRow.expiry} (${activeRow.dte}D)` : "No expiry"}`
                : `Neon PostgreSQL Archive · ${history.length} saved point${history.length === 1 ? "" : "s"}`}
          </span>
        </div>

        {/* Sub-view 1: Term Structure */}
        {subView === "term" && (
          <div className="h-[340px] w-full min-w-0 overflow-hidden">
            {termChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={termChartData}
                  margin={{ top: 10, right: 20, left: 4, bottom: 10 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis
                    dataKey="axisLabel"
                    stroke="#a1a1aa"
                    tick={{ fontSize: 11, fill: "#a1a1aa" }}
                  />
                  <YAxis
                    yAxisId="skew"
                    stroke="#a1a1aa"
                    tick={{ fontSize: 11, fill: "#a1a1aa" }}
                    tickFormatter={(v) => `${v > 0 ? "+" : ""}${v}`}
                  />
                  <YAxis
                    yAxisId="atm"
                    orientation="right"
                    stroke="#71717a"
                    tick={{ fontSize: 11, fill: "#71717a" }}
                    tickFormatter={(v) => `${v}%`}
                  />
                  <ReferenceLine yAxisId="skew" y={0} stroke="#52525b" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#09090b",
                      borderColor: "#3f3f46",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                    formatter={(val: unknown, name: string) => {
                      const num = Number(val);
                      if (!Number.isFinite(num)) return ["N/A", name];
                      if (name === "ATM IV %") return [`${num.toFixed(2)}%`, name];
                      return [`${num >= 0 ? "+" : ""}${num.toFixed(2)} pts`, name];
                    }}
                  />
                  <Bar
                    yAxisId="skew"
                    dataKey="rr25"
                    name="25Δ RR"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  >
                    {termChartData.map((entry, idx) => (
                      <Cell
                        key={`rr25-bar-${idx}`}
                        fill={
                          entry.rr25 !== null && entry.rr25 < 0
                            ? "#22d3ee"
                            : "#fb7185"
                        }
                      />
                    ))}
                  </Bar>
                  <Line
                    yAxisId="skew"
                    type="monotone"
                    dataKey="rr10"
                    name="10Δ RR"
                    stroke="#fbbf24"
                    strokeWidth={2}
                    dot={{ r: 3, fill: "#fbbf24" }}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="skew"
                    type="monotone"
                    dataKey="bf25"
                    name="25Δ Butterfly"
                    stroke="#34d399"
                    strokeWidth={2}
                    dot={{ r: 3, fill: "#34d399" }}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="atm"
                    type="monotone"
                    dataKey="atmIv"
                    name="ATM IV %"
                    stroke="#a1a1aa"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    dot={{ r: 2 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                No valid term structure skew points available for current filters.
              </div>
            )}
          </div>
        )}

        {/* Sub-view 2: Delta Smile Inspector */}
        {subView === "smile" && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {report.expiries.map((row) => {
                const isSelected = activeRow?.expiry === row.expiry;
                return (
                  <button
                    key={row.expiry}
                    type="button"
                    onClick={() => setSelectedExpiry(row.expiry)}
                    className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] ${
                      isSelected
                        ? "border-cyan-500 bg-cyan-950/50 text-cyan-300"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {row.label} ({row.dte}D)
                  </button>
                );
              })}
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <div className="h-[310px] min-w-0 overflow-hidden lg:col-span-2">
                {activeRow && activeRow.deltaSmile.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={activeRow.deltaSmile}
                      margin={{ top: 20, right: 20, left: 4, bottom: 10 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                      <XAxis
                        type="number"
                        dataKey="xAxis"
                        domain={[0.04, 0.96]}
                        ticks={[0.1, 0.25, 0.5, 0.75, 0.9]}
                        tickFormatter={deltaAxisTickFormatter}
                        stroke="#a1a1aa"
                        tick={{ fontSize: 11, fill: "#a1a1aa" }}
                      />
                      <YAxis
                        domain={["auto", "auto"]}
                        stroke="#a1a1aa"
                        tick={{ fontSize: 11, fill: "#a1a1aa" }}
                        tickFormatter={(v) => `${Number(v).toFixed(1)}%`}
                      />
                      <ReferenceLine
                        x={0.25}
                        stroke="#fb7185"
                        strokeDasharray="3 3"
                        label={{
                          value: "25Δ P",
                          fill: "#fb7185",
                          fontSize: 10,
                          position: "insideTopRight",
                        }}
                      />
                      <ReferenceLine
                        x={0.5}
                        stroke="#71717a"
                        strokeDasharray="3 3"
                        label={{
                          value: "ATM",
                          fill: "#a1a1aa",
                          fontSize: 10,
                          position: "insideTopRight",
                        }}
                      />
                      <ReferenceLine
                        x={0.75}
                        stroke="#22d3ee"
                        strokeDasharray="3 3"
                        label={{
                          value: "25Δ C",
                          fill: "#22d3ee",
                          fontSize: 10,
                          position: "insideTopRight",
                        }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#09090b",
                          borderColor: "#3f3f46",
                          borderRadius: "8px",
                          fontSize: "12px",
                        }}
                        labelFormatter={(_label, payload) => {
                          const pt = payload?.[0]?.payload;
                          if (!pt) return "";
                          return `${pt.label} · Strike $${pt.strike} · OI ${pt.oi.toLocaleString()}`;
                        }}
                        formatter={(val: unknown) => [
                          `${Number(val).toFixed(2)}%`,
                          "Implied Vol",
                        ]}
                      />
                      <Line
                        type="monotone"
                        dataKey="ivPct"
                        name="IV %"
                        stroke="#38bdf8"
                        strokeWidth={2.2}
                        dot={{ r: 3.5, fill: "#38bdf8" }}
                        activeDot={{ r: 5 }}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                    No delta smile quotes available for this expiry.
                  </div>
                )}
              </div>

              {/* Wing Pricing Breakdown */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 text-xs">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                  Constant-Delta Wing Pricing
                </h4>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Interpolated IV, strike & mid-price per constant-delta anchor.
                </p>
                <div className="mt-3 space-y-2.5">
                  {wingRows.map(({ label, quote }) => (
                    <div
                      key={label}
                      className="rounded-md border border-zinc-800/80 bg-zinc-900/50 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-zinc-400">{label}</span>
                        {quote && (
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                            {quote.method === "interpolated"
                              ? "interp"
                              : `near ±${(quote.actualDeltaDiff * 100).toFixed(1)}Δ`}
                          </span>
                        )}
                      </div>
                      {quote ? (
                        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-semibold text-zinc-100">
                            {quote.ivPct.toFixed(2)}% IV · {fmtStrike(quote.strike)}
                          </span>
                          <span className="text-[11px] text-zinc-400">
                            Mid: {fmtUsd(quote.midPrice)}
                          </span>
                        </div>
                      ) : (
                        <p className="mt-1 text-[11px] text-zinc-500">
                          Outside ±8Δ tolerance
                        </p>
                      )}
                      {quote?.nearestSymbol && onOpenContract && (
                        <button
                          type="button"
                          onClick={() => onOpenContract(quote.nearestSymbol!)}
                          className="mt-1.5 cursor-pointer text-[11px] text-cyan-400 underline hover:text-cyan-300"
                        >
                          Inspect {quote.nearestSymbol}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Sub-view 3: Historical Skew & Percentiles */}
        {subView === "history" && (
          <div className="space-y-4">
            {historyLoading ? (
              <div className="flex h-64 items-center justify-center text-xs text-zinc-400">
                Loading historical skew records from Neon PostgreSQL…
              </div>
            ) : histStats.hasEnoughHistory ? (
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="h-[310px] min-w-0 overflow-hidden lg:col-span-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={historyChartData}
                      margin={{ top: 10, right: 20, left: 4, bottom: 10 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                      <XAxis
                        dataKey="dateLabel"
                        stroke="#a1a1aa"
                        tick={{ fontSize: 10, fill: "#a1a1aa" }}
                      />
                      <YAxis
                        stroke="#a1a1aa"
                        tick={{ fontSize: 11, fill: "#a1a1aa" }}
                        tickFormatter={(v) => `${v > 0 ? "+" : ""}${v}`}
                      />
                      <ReferenceLine y={0} stroke="#52525b" />
                      {histStats.rr25Mean !== null && (
                        <ReferenceLine
                          y={histStats.rr25Mean}
                          stroke="#fb7185"
                          strokeDasharray="4 4"
                          label={{
                            value: `Mean ${histStats.rr25Mean.toFixed(2)}`,
                            fill: "#fb7185",
                            fontSize: 10,
                            position: "insideTopRight",
                          }}
                        />
                      )}
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#09090b",
                          borderColor: "#3f3f46",
                          borderRadius: "8px",
                          fontSize: "12px",
                        }}
                        formatter={(val: unknown, name: string) => [
                          `${Number(val) >= 0 ? "+" : ""}${Number(val).toFixed(2)} pts`,
                          name,
                        ]}
                      />
                      <Line
                        type="monotone"
                        dataKey="rr25"
                        name="25Δ RR"
                        stroke="#fb7185"
                        strokeWidth={2}
                        dot={{ r: 3 }}
                        connectNulls
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="rr10"
                        name="10Δ RR"
                        stroke="#fbbf24"
                        strokeWidth={1.8}
                        dot={{ r: 2.5 }}
                        connectNulls
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="bf25"
                        name="25Δ BF"
                        stroke="#34d399"
                        strokeWidth={1.8}
                        dot={{ r: 2.5 }}
                        connectNulls
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>

                <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 text-xs">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                    Neon Skew Percentiles ({histStats.sampleCount} obs)
                  </h4>
                  {[
                    { label: "25Δ RR Percentile", pct: histStats.rr25Percentile },
                    { label: "10Δ RR Percentile", pct: histStats.rr10Percentile },
                    { label: "25Δ BF Percentile", pct: histStats.bf25Percentile },
                    { label: "ATM IV Percentile", pct: histStats.atmIvPercentile },
                  ].map((item) => (
                    <div key={item.label} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">{item.label}</span>
                        <span className="text-zinc-100">
                          {item.pct !== null ? `${item.pct.toFixed(0)}th pct` : "N/A"}
                        </span>
                      </div>
                      <meter
                        aria-label={item.label}
                        min={0}
                        max={100}
                        value={item.pct ?? 0}
                        className="h-2.5 w-full"
                      />
                    </div>
                  ))}

                  <div className="grid grid-cols-2 gap-2 border-t border-zinc-800 pt-2.5 text-[11px]">
                    <div>
                      <span className="text-zinc-500">RR25 Mean</span>
                      <p className="text-zinc-200">{fmtPts(histStats.rr25Mean)}</p>
                    </div>
                    <div>
                      <span className="text-zinc-500">RR25 Z-Score</span>
                      <p className="text-zinc-200">
                        {histStats.rr25ZScore !== null
                          ? `${histStats.rr25ZScore >= 0 ? "+" : ""}${histStats.rr25ZScore.toFixed(2)}σ`
                          : "N/A"}
                      </p>
                    </div>
                    <div>
                      <span className="text-zinc-500">Range Min</span>
                      <p className="text-zinc-200">{fmtPts(histStats.rr25Min)}</p>
                    </div>
                    <div>
                      <span className="text-zinc-500">Range Max</span>
                      <p className="text-zinc-200">{fmtPts(histStats.rr25Max)}</p>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-6 text-center">
                <p className="text-sm font-semibold text-zinc-200">
                  Building Skew Percentile History ({history.length} / 3 minimum snapshots)
                </p>
                <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-zinc-400">
                  {historyUnavailable
                    ? "Neon DATABASE_URL is not active or history could not be loaded. Live skew analytics still work above, and once Neon DB is connected you can save daily benchmark skew readings here."
                    : `Neon PostgreSQL currently stores ${history.length} skew reading(s) for ${data.ticker}. Save at least 3 snapshots across sessions to unlock live percentile ranks and Z-scores without synthetic backfill.`}
                </p>
                <button
                  type="button"
                  onClick={() => void handleSaveSnapshot()}
                  disabled={!activeRow || savingSnapshot}
                  className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-cyan-500/50 bg-cyan-950/50 px-4 py-2 text-xs text-cyan-300 hover:bg-cyan-950 disabled:opacity-50"
                >
                  <Save size={13} />
                  <span>
                    {savingSnapshot ? "Saving…" : "Save Current Skew to Neon DB"}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Full Expiry Skew Matrix Table */}
      <section className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 p-4">
          <div>
            <h4 className="text-sm font-semibold text-zinc-100">
              Expiry Skew Matrix
            </h4>
            <p className="mt-0.5 text-xs text-zinc-400">
              Click any expiry row to inspect its benchmark KPIs and constant-delta smile.
            </p>
          </div>
          <span className="text-[11px] text-zinc-500">
            {report.expiries.length} expiries ·{" "}
            {convention === "put_minus_call" ? "Put − Call" : "Call − Put"} convention
          </span>
        </div>

        <div className="overflow-x-auto" tabIndex={0} aria-label="Expiry Skew Matrix">
          <table className="w-full whitespace-nowrap text-right text-xs">
            <thead className="bg-zinc-950/60 text-zinc-400">
              <tr>
                <th scope="col" className="px-3 py-2.5 text-left font-medium">
                  Expiry
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  DTE
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  ATM IV
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  25Δ Put (K / IV)
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  25Δ Call (K / IV)
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  RR25
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  RR10
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  BF25
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  BF10
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  RR25/ATM
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Slope (-10%)
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  25Δ Strangle
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  25Δ RR Mid
                </th>
              </tr>
            </thead>
            <tbody>
              {report.expiries.map((row) => {
                const isSelected = activeRow?.expiry === row.expiry;
                return (
                  <tr
                    key={row.expiry}
                    onClick={() => setSelectedExpiry(row.expiry)}
                    className={`cursor-pointer border-t border-zinc-800 transition-colors hover:bg-zinc-800/40 ${
                      isSelected ? "bg-cyan-950/25 text-zinc-100" : "text-zinc-300"
                    }`}
                  >
                    <td className="px-3 py-2.5 text-left font-semibold text-zinc-100">
                      {row.expiry}
                      {report.benchmark?.expiry === row.expiry && (
                        <span className="ml-1.5 rounded bg-cyan-950 px-1.5 py-0.5 text-[10px] text-cyan-300">
                          30D
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">{row.dte}D</td>
                    <td className="px-3 py-2.5">{fmtPct(row.atmIv)}</td>
                    <td className="px-3 py-2.5">
                      {row.wing25P
                        ? `${fmtStrike(row.wing25P.strike)} / ${row.wing25P.ivPct.toFixed(1)}%`
                        : "N/A"}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.wing25C
                        ? `${fmtStrike(row.wing25C.strike)} / ${row.wing25C.ivPct.toFixed(1)}%`
                        : "N/A"}
                    </td>
                    <td
                      className={`px-3 py-2.5 font-semibold ${
                        row.rr25 === null
                          ? "text-zinc-500"
                          : row.rr25 >= 5
                            ? "text-rose-400"
                            : row.rr25 >= 1.5
                              ? "text-amber-300"
                              : row.rr25 < 0
                                ? "text-cyan-400"
                                : "text-zinc-200"
                      }`}
                    >
                      {fmtPts(row.rr25)}
                    </td>
                    <td className="px-3 py-2.5 text-amber-300">{fmtPts(row.rr10)}</td>
                    <td className="px-3 py-2.5 text-emerald-400">{fmtPts(row.bf25)}</td>
                    <td className="px-3 py-2.5">{fmtPts(row.bf10)}</td>
                    <td className="px-3 py-2.5">
                      {row.normSkew25 !== null
                        ? `${(row.normSkew25 * 100).toFixed(1)}%`
                        : "N/A"}
                    </td>
                    <td className="px-3 py-2.5">{fmtPts(row.skewSlope)}</td>
                    <td className="px-3 py-2.5">{fmtUsd(row.strangle25Mid)}</td>
                    <td className="px-3 py-2.5">{fmtUsd(row.rr25Mid, true)}</td>
                  </tr>
                );
              })}
              {!report.expiries.length && (
                <tr>
                  <td colSpan={13} className="p-8 text-center text-zinc-400">
                    No eligible option contracts found to compute risk reversal skew.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default memo(RiskReversalSkewPanel);
