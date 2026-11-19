"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import {
  Activity,
  Calendar,
  Clock,
  Database,
  Download,
  Filter,
  RefreshCw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Layers,
  BarChart3,
  GitCompare,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  ShieldAlert,
  Compass,
} from "lucide-react";
import GexWallVisualizer from "./GexWallVisualizer";
import Neon3DTermStructure from "./Neon3DTermStructure";

interface SnapshotSummary {
  id: number;
  ticker: string;
  spot: number;
  data_source: string;
  total_net_gex: number;
  total_net_vanna: number;
  total_net_charm: number;
  total_net_dai?: number;
  total_net_vex?: number;
  total_gross_gex: number;
  gex_regime: string;
  gamma_flip: number | null;
  signals_json?: Record<string, unknown>;
  created_at: string;
}

interface AvailableDate {
  date_str: string;
  count: number;
  earliest_time: string;
  latest_time: string;
  avg_spot: number;
  avg_net_gex: number;
}

interface InventoryItem {
  id: number;
  snapshot_id: number;
  ticker: string;
  dte_bucket: number;
  expiry_dates: string[];
  n_strikes: number;
  total_oi_calls: number;
  total_oi_puts: number;
  pcr_oi: number;
  net_gex: number;
  net_vanna: number;
  net_charm: number;
  net_dai: number;
  net_vex: number;
  gross_gex: number;
  gross_vanna: number;
  gross_charm: number;
  gross_vex: number;
  max_pain: number | null;
  gamma_flip: number | null;
  largest_gex_strike: number | null;
  largest_gex_value: number | null;
  created_at: string;
}

interface ChainItem {
  id: number;
  snapshot_id: number;
  ticker: string;
  dte_bucket: number;
  strike: number;
  call_oi: number;
  put_oi: number;
  call_vol: number;
  put_vol: number;
  call_iv: number | null;
  put_iv: number | null;
  net_gex: number;
  vanna: number;
  charm: number;
}

interface SnapshotDetail extends SnapshotSummary {
  inventory: InventoryItem[];
  chain: ChainItem[];
}

interface CompareResult {
  snapshotA: SnapshotDetail;
  snapshotB: SnapshotDetail;
  diff: {
    spotChange: number;
    spotChangePct: number;
    netGexChange: number;
    gexRegimeShift: boolean;
    fromRegime: string;
    toRegime: string;
    timeDiffMs: number;
  };
}

function fmtMoney(n: number | null | undefined, decimals = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `$${n.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function fmtGex(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const sign = n >= 0 ? "+" : "-";
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

const PRESET_TICKERS = ["SPY", "SPX", "QQQ", "NDX", "VIX", "IWM", "NVDA", "TSLA"];

export default function NeonDbOptionsHistory({
  initialTicker = "SPY",
}: {
  initialTicker?: string;
}) {
  const [ticker, setTicker] = useState(initialTicker);
  const [tickerInput, setTickerInput] = useState(initialTicker);

  // Date filters
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [activePresetDate, setActivePresetDate] = useState<string>("all");

  // State
  const [loading, setLoading] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [captureMsg, setCaptureMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [availableDates, setAvailableDates] = useState<AvailableDate[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<number | null>(null);
  const [snapshotDetail, setSnapshotDetail] = useState<SnapshotDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Compare mode
  const [compareAId, setCompareAId] = useState<number | null>(null);
  const [compareBId, setCompareBId] = useState<number | null>(null);
  const [compareResult, setCompareResult] = useState<CompareResult | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);

  // Sub-tabs in detail view
  const [detailTab, setDetailTab] = useState<"walls" | "surface3d" | "inventory" | "chain" | "timeline" | "compare">("walls");
  const [chainSearch, setChainSearch] = useState("");
  const [chainDteFilter, setChainDteFilter] = useState<string>("all");

  // Load snapshots & available dates
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ ticker });
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);

      const res = await fetch(`/api/neon/options?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to fetch Neon DB options data");
      const json = await res.json();

      setSnapshots(json.snapshots || json.recentSnapshots || []);
      if (json.availableDates) {
        setAvailableDates(json.availableDates);
      }

      // Auto-select first snapshot if none selected
      if (!selectedSnapshotId && json.latestSnapshot) {
        setSelectedSnapshotId(json.latestSnapshot.id);
      } else if (!selectedSnapshotId && json.snapshots && json.snapshots.length > 0) {
        setSelectedSnapshotId(json.snapshots[0].id);
      }
    } catch (err) {
      console.error("Error loading Neon DB data:", err);
    } finally {
      setLoading(false);
    }
  }, [ticker, startDate, endDate, selectedSnapshotId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Load detail when selected snapshot changes
  useEffect(() => {
    if (!selectedSnapshotId) return;
    let active = true;
    setDetailLoading(true);

    fetch(`/api/neon/options?snapshotId=${selectedSnapshotId}`)
      .then((r) => r.json())
      .then((data) => {
        if (active) setSnapshotDetail(data);
      })
      .catch((err) => console.error("Error loading snapshot detail:", err))
      .finally(() => {
        if (active) setDetailLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedSnapshotId]);

  // Load comparison when both A & B are set
  useEffect(() => {
    if (!compareAId || !compareBId) {
      setCompareResult(null);
      return;
    }
    setCompareLoading(true);
    fetch(`/api/neon/options?compareA=${compareAId}&compareB=${compareBId}`)
      .then((r) => r.json())
      .then((data) => {
        if (data && !data.error) setCompareResult(data);
      })
      .catch((err) => console.error("Error loading comparison:", err))
      .finally(() => setCompareLoading(false));
  }, [compareAId, compareBId]);

  // Quick Date Preset handler
  const handleDatePreset = (preset: "today" | "3d" | "7d" | "30d" | "all") => {
    setActivePresetDate(preset);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    if (preset === "all") {
      setStartDate("");
      setEndDate("");
      return;
    }

    const end = fmt(now);
    setEndDate(end);

    const start = new Date(now);
    if (preset === "today") {
      // today
    } else if (preset === "3d") {
      start.setDate(start.getDate() - 3);
    } else if (preset === "7d") {
      start.setDate(start.getDate() - 7);
    } else if (preset === "30d") {
      start.setDate(start.getDate() - 30);
    }
    setStartDate(fmt(start));
  };

  // Capture current live to Neon
  const handleCaptureLive = async () => {
    setCapturing(true);
    setCaptureMsg(null);
    try {
      const res = await fetch("/api/neon/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "capture_live", ticker }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json.error || "Capture failed");
      }
      setCaptureMsg({
        ok: true,
        text: `Snapshot berhasil disimpan ke Neon DB! ID: #${json.snapshotId} (${json.strikesSaved} strikes, ${json.inventoryBuckets} buckets)`,
      });
      loadData();
      if (json.snapshotId) {
        setSelectedSnapshotId(json.snapshotId);
      }
    } catch (err: unknown) {
      setCaptureMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCapturing(false);
    }
  };

  // Filtered chains in detail view
  const filteredChain = useMemo(() => {
    if (!snapshotDetail?.chain) return [];
    return snapshotDetail.chain.filter((item) => {
      if (chainDteFilter !== "all" && String(item.dte_bucket) !== chainDteFilter) {
        return false;
      }
      if (chainSearch.trim()) {
        const q = chainSearch.trim();
        return String(item.strike).includes(q);
      }
      return true;
    });
  }, [snapshotDetail?.chain, chainDteFilter, chainSearch]);

  return (
    <div className="min-w-0 max-w-full space-y-6 font-mono text-zinc-100 overflow-x-hidden">
      {/* ── Top Header & Neon Status ──────────────────────────────────── */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 sm:p-6 shadow-xl backdrop-blur-md overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500/20 text-emerald-400">
                <Database size={15} />
              </span>
              <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                Neon PostgreSQL Realtime Engine
              </span>
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 border border-emerald-500/30">
                ● Live DB
              </span>
            </div>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Options Historical Analytics<span className="text-cyan-400">.</span>
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Query, filter &amp; compare options inventory, GEX snapshots, and Greeks stored in Neon DB.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleCaptureLive}
              disabled={capturing}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-cyan-300 disabled:opacity-50 transition-all shadow-md cursor-pointer"
            >
              <Sparkles size={14} className={capturing ? "animate-spin" : ""} />
              {capturing ? "Saving to Neon…" : "Snapshot Live to Neon DB"}
            </button>
            <button
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        </div>

        {/* Ticker Selector & Quick Presets */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/80 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-400">Ticker:</span>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (tickerInput.trim()) setTicker(tickerInput.trim().toUpperCase());
              }}
              className="flex items-center"
            >
              <input
                type="text"
                value={tickerInput}
                onChange={(e) => setTickerInput(e.target.value.toUpperCase())}
                placeholder="SPY"
                className="w-24 rounded-l-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-bold text-zinc-100 uppercase focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-r-lg border-y border-r border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:text-white"
              >
                GO
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-1 ml-2">
              {PRESET_TICKERS.map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setTicker(t);
                    setTickerInput(t);
                  }}
                  className={`rounded-md px-2 py-0.5 text-xs cursor-pointer ${
                    ticker === t
                      ? "border border-cyan-500/50 bg-cyan-500/20 text-cyan-300 font-bold"
                      : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-zinc-400">
            <span>Total Captured: <strong className="text-zinc-100">{snapshots.length}</strong></span>
            <span>·</span>
            <span>Active Dates: <strong className="text-cyan-300">{availableDates.length}</strong></span>
          </div>
        </div>

        {captureMsg && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-lg p-3 text-xs ${
              captureMsg.ok
                ? "border border-emerald-800/60 bg-emerald-950/30 text-emerald-300"
                : "border border-rose-800/60 bg-rose-950/30 text-rose-300"
            }`}
          >
            {captureMsg.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
            <span>{captureMsg.text}</span>
          </div>
        )}
      </div>

      {/* ── Date Filters & Timeline Bar ───────────────────────────────── */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
              <Calendar size={13} className="text-cyan-400" />
              Pilih Rentang Tanggal:
            </span>

            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-300">
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setActivePresetDate("custom");
                }}
                className="w-32 rounded-md border border-zinc-700 bg-zinc-950 px-1.5 py-1 text-xs text-zinc-200 focus:border-cyan-400 focus:outline-none"
              />
              <span className="text-zinc-500">s/d</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setActivePresetDate("custom");
                }}
                className="w-32 rounded-md border border-zinc-700 bg-zinc-950 px-1.5 py-1 text-xs text-zinc-200 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1 ml-2">
              {[
                ["all", "All Time"],
                ["today", "Hari Ini"],
                ["3d", "3 Hari"],
                ["7d", "7 Hari"],
                ["30d", "30 Hari"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => handleDatePreset(key as any)}
                  className={`rounded-md px-2.5 py-1 text-xs cursor-pointer ${
                    activePresetDate === key
                      ? "bg-zinc-800 text-cyan-300 font-bold border border-zinc-700"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {(startDate || endDate) && (
            <button
              onClick={() => handleDatePreset("all")}
              className="text-xs text-zinc-400 hover:text-zinc-200 underline"
            >
              Reset Tanggal
            </button>
          )}
        </div>

        {/* Date pills with snapshot count */}
        {availableDates.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800/60 pt-2.5">
            <span className="text-[11px] text-zinc-500 mr-1">Kalender Snapshot:</span>
            {availableDates.map((ad) => {
              const isSelected = startDate === ad.date_str && endDate === ad.date_str;
              return (
                <button
                  key={ad.date_str}
                  onClick={() => {
                    setStartDate(ad.date_str);
                    setEndDate(ad.date_str);
                    setActivePresetDate("custom");
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] cursor-pointer transition-colors ${
                    isSelected
                      ? "border border-cyan-500 bg-cyan-500/20 text-cyan-200 font-semibold"
                      : "border border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
                >
                  <span>{ad.date_str}</span>
                  <span className="rounded-full bg-zinc-800 px-1.5 py-0.1 text-[9px] text-zinc-300">
                    {ad.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Main Layout: Snapshot Table + Detail Inspector ───────────── */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Snapshot List / Timeline */}
        <div className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Snapshot Tersimpan ({snapshots.length})
            </h3>
            <span className="text-[11px] text-zinc-500">Klik untuk melihat detail</span>
          </div>

          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-zinc-900 border border-zinc-800" />
              ))}
            </div>
          ) : snapshots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
              <p>Belum ada data snapshot untuk {ticker} pada tanggal ini.</p>
              <button
                onClick={handleCaptureLive}
                className="mt-3 inline-flex items-center gap-1.5 text-cyan-400 hover:underline"
              >
                <Sparkles size={12} /> Ambil snapshot sekarang dari data live
              </button>
            </div>
          ) : (
            <div className="max-h-[620px] overflow-y-auto space-y-2 pr-1" tabIndex={0} aria-label="Snapshot list">
              {snapshots.map((snap) => {
                const isSelected = selectedSnapshotId === snap.id;
                const dateObj = new Date(snap.created_at);
                const isPos = snap.total_net_gex >= 0;

                return (
                  <div
                    key={snap.id}
                    onClick={() => setSelectedSnapshotId(snap.id)}
                    className={`group relative rounded-lg border p-3 cursor-pointer transition-all ${
                      isSelected
                        ? "border-cyan-500/70 bg-cyan-950/20 shadow-md ring-1 ring-cyan-500/30"
                        : "border-zinc-800 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-800/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-zinc-100">
                            {fmtMoney(snap.spot)}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${
                              snap.gex_regime.toLowerCase().includes("positive")
                                ? "bg-emerald-500/10 text-emerald-300 border border-emerald-500/20"
                                : snap.gex_regime.toLowerCase().includes("negative")
                                ? "bg-rose-500/10 text-rose-300 border border-rose-500/20"
                                : "bg-zinc-800 text-zinc-400"
                            }`}
                          >
                            {snap.gex_regime.replace("_", " ")}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-zinc-400">
                          <Clock size={11} className="text-zinc-500" />
                          <span>{dateObj.toLocaleDateString()}</span>
                          <span>{dateObj.toLocaleTimeString()}</span>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className={`text-xs font-bold ${isPos ? "text-emerald-400" : "text-rose-400"}`}>
                          {fmtGex(snap.total_net_gex)}
                        </span>
                        <p className="text-[10px] text-zinc-500">
                          Flip: {snap.gamma_flip ? fmtMoney(snap.gamma_flip) : "None"}
                        </p>
                      </div>
                    </div>

                    {/* Compare Quick Action Buttons */}
                    <div className="mt-2.5 flex items-center justify-between border-t border-zinc-800/60 pt-2 text-[10px]">
                      <span className="text-zinc-500">ID #{snap.id}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCompareAId(snap.id);
                            setDetailTab("compare");
                          }}
                          className={`rounded px-1.5 py-0.5 ${
                            compareAId === snap.id
                              ? "bg-amber-500/30 text-amber-300 border border-amber-500/50"
                              : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800"
                          }`}
                        >
                          Set A
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCompareBId(snap.id);
                            setDetailTab("compare");
                          }}
                          className={`rounded px-1.5 py-0.5 ${
                            compareBId === snap.id
                              ? "bg-cyan-500/30 text-cyan-300 border border-cyan-500/50"
                              : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800"
                          }`}
                        >
                          Set B
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Detailed Inspector */}
        <div className="lg:col-span-8 space-y-4">
          {detailLoading ? (
            <div className="h-96 animate-pulse rounded-xl bg-zinc-900 border border-zinc-800 p-8 text-center text-zinc-500">
              Memuat data detail snapshot dari Neon DB…
            </div>
          ) : !snapshotDetail ? (
            <div className="rounded-xl border border-dashed border-zinc-800 p-12 text-center text-zinc-400">
              Pilih salah satu snapshot dari daftar sebelah kiri untuk menganalisis data options.
            </div>
          ) : (
            <>
              {/* Snapshot Metrics Card Header */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-bold text-white">
                        {snapshotDetail.ticker} · Snapshot #{snapshotDetail.id}
                      </span>
                      <span className="rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
                        {snapshotDetail.data_source}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Waktu capture: {new Date(snapshotDetail.created_at).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-zinc-400">Spot:</span>
                    <span className="text-xl font-extrabold text-cyan-300">
                      {fmtMoney(snapshotDetail.spot)}
                    </span>
                  </div>
                </div>

                {/* 4 Metric KPI Cards */}
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-zinc-800/80 pt-4">
                  <div className="rounded-lg bg-zinc-950/60 p-2.5 border border-zinc-800/70">
                    <p className="text-[10px] uppercase text-zinc-400">Net Gamma (GEX)</p>
                    <p
                      className={`mt-1 text-base font-bold ${
                        snapshotDetail.total_net_gex >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {fmtGex(snapshotDetail.total_net_gex)}
                    </p>
                    <p className="text-[10px] text-zinc-500">
                      Gross: {fmtGex(snapshotDetail.total_gross_gex)}
                    </p>
                  </div>

                  <div className="rounded-lg bg-zinc-950/60 p-2.5 border border-zinc-800/70">
                    <p className="text-[10px] uppercase text-zinc-400">GEX Regime / Flip</p>
                    <p className="mt-1 text-sm font-bold uppercase text-zinc-100">
                      {snapshotDetail.gex_regime.replace("_", " ")}
                    </p>
                    <p className="text-[10px] text-zinc-400">
                      Flip: {snapshotDetail.gamma_flip ? fmtMoney(snapshotDetail.gamma_flip) : "None"}
                    </p>
                  </div>

                  <div className="rounded-lg bg-zinc-950/60 p-2.5 border border-zinc-800/70">
                    <p className="text-[10px] uppercase text-zinc-400">Total Net Vanna</p>
                    <p className="mt-1 text-base font-bold text-violet-300">
                      {fmtGex(snapshotDetail.total_net_vanna)}
                    </p>
                    <p className="text-[10px] text-zinc-500">IV hedge sensitivity</p>
                  </div>

                  <div className="rounded-lg bg-zinc-950/60 p-2.5 border border-zinc-800/70">
                    <p className="text-[10px] uppercase text-zinc-400">Total Net Charm</p>
                    <p className="mt-1 text-base font-bold text-amber-300">
                      {fmtGex(snapshotDetail.total_net_charm)}
                    </p>
                    <p className="text-[10px] text-zinc-500">Delta decay / day</p>
                  </div>
                </div>
              </div>

              {/* Detail Navigation Tabs */}
              <div className="flex border-b border-zinc-800 gap-1 overflow-x-auto max-w-full pb-1" role="tablist">
                {[
                  { key: "walls", label: "1. Tembok GEX (Walls)", icon: ShieldAlert },
                  { key: "surface3d", label: "2. 3D Term Structure", icon: Compass },
                  { key: "inventory", label: "3. Options Inventory", icon: Layers },
                  { key: "chain", label: "4. Strike Chain", icon: BarChart3 },
                  { key: "timeline", label: "5. GEX Evolution", icon: TrendingUp },
                  { key: "compare", label: "6. Compare (A/B)", icon: GitCompare },
                ].map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={detailTab === key}
                    onClick={() => setDetailTab(key as any)}
                    className={`inline-flex shrink-0 items-center gap-1.5 px-3 py-2 text-xs font-medium cursor-pointer border-b-2 transition-all ${
                      detailTab === key
                        ? "border-cyan-400 bg-zinc-900/80 text-cyan-300"
                        : "border-transparent text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Icon size={13} />
                    {label}
                  </button>
                ))}
              </div>

              {/* Sub-Tab 1: Tembok GEX (Walls) */}
              {detailTab === "walls" && (
                <GexWallVisualizer
                  spot={snapshotDetail.spot}
                  gammaFlip={snapshotDetail.gamma_flip}
                  chainItems={snapshotDetail.chain || []}
                  ticker={snapshotDetail.ticker}
                />
              )}

              {/* Sub-Tab 2: 3D Term Structure */}
              {detailTab === "surface3d" && (
                <Neon3DTermStructure
                  spot={snapshotDetail.spot}
                  ticker={snapshotDetail.ticker}
                  chainItems={snapshotDetail.chain || []}
                />
              )}

              {/* Sub-Tab 1: Options Inventory */}
              {detailTab === "inventory" && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 overflow-hidden">
                  <div className="p-3 border-b border-zinc-800 text-xs text-zinc-400 flex items-center justify-between">
                    <span>
                      Breakdown inventori opsi per DTE bucket (0, 1, 7, 14, 30 hari).
                    </span>
                    <span>Total Buckets: {snapshotDetail.inventory?.length || 0}</span>
                  </div>

                  <div className="overflow-x-auto" tabIndex={0} aria-label="Options inventory table">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-zinc-950/80 text-zinc-400">
                        <tr>
                          <th className="px-3 py-2.5 text-left font-medium">DTE Bucket</th>
                          <th className="px-3 py-2.5 font-medium">Calls OI</th>
                          <th className="px-3 py-2.5 font-medium">Puts OI</th>
                          <th className="px-3 py-2.5 font-medium">PCR (OI)</th>
                          <th className="px-3 py-2.5 font-medium">Net GEX</th>
                          <th className="px-3 py-2.5 font-medium">Gross GEX</th>
                          <th className="px-3 py-2.5 font-medium">Max Pain</th>
                          <th className="px-3 py-2.5 font-medium">Largest GEX Strike</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60 font-mono">
                        {snapshotDetail.inventory && snapshotDetail.inventory.length > 0 ? (
                          snapshotDetail.inventory.map((inv) => (
                            <tr key={inv.id} className="hover:bg-zinc-800/30">
                              <td className="px-3 py-2.5 text-left font-bold text-zinc-200">
                                {inv.dte_bucket === 999 ? "All Combined" : `${inv.dte_bucket} DTE`}
                              </td>
                              <td className="px-3 py-2.5 text-cyan-300">
                                {inv.total_oi_calls.toLocaleString()}
                              </td>
                              <td className="px-3 py-2.5 text-rose-300">
                                {inv.total_oi_puts.toLocaleString()}
                              </td>
                              <td className="px-3 py-2.5 text-zinc-200">
                                {inv.pcr_oi.toFixed(2)}
                              </td>
                              <td
                                className={`px-3 py-2.5 font-semibold ${
                                  inv.net_gex >= 0 ? "text-emerald-400" : "text-rose-400"
                                }`}
                              >
                                {fmtGex(inv.net_gex)}
                              </td>
                              <td className="px-3 py-2.5 text-zinc-400">
                                {fmtGex(inv.gross_gex)}
                              </td>
                              <td className="px-3 py-2.5 text-amber-300">
                                {inv.max_pain ? fmtMoney(inv.max_pain) : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-zinc-300">
                                {inv.largest_gex_strike
                                  ? `${fmtMoney(inv.largest_gex_strike)} (${fmtGex(inv.largest_gex_value)})`
                                  : "—"}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={8} className="py-8 text-center text-zinc-500">
                              Tidak ada rincian inventori untuk snapshot ini.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Sub-Tab 2: Detailed Strike Chain */}
              {detailTab === "chain" && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 overflow-hidden space-y-3">
                  <div className="p-3 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search size={12} className="absolute left-2.5 top-2.5 text-zinc-500" />
                        <input
                          type="text"
                          value={chainSearch}
                          onChange={(e) => setChainSearch(e.target.value)}
                          placeholder="Cari Strike (e.g. 595)…"
                          className="w-44 rounded-md border border-zinc-700 bg-zinc-950 pl-7 pr-2.5 py-1 text-xs text-zinc-100 focus:border-cyan-400 focus:outline-none"
                        />
                      </div>

                      <select
                        value={chainDteFilter}
                        onChange={(e) => setChainDteFilter(e.target.value)}
                        className="rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-200 focus:border-cyan-400 focus:outline-none"
                      >
                        <option value="all">Semua DTE</option>
                        <option value="0">0 DTE</option>
                        <option value="1">1 DTE</option>
                        <option value="7">7 DTE</option>
                        <option value="14">14 DTE</option>
                        <option value="30">30 DTE</option>
                      </select>
                    </div>

                    <span className="text-zinc-400">
                      Menampilkan <strong className="text-zinc-200">{filteredChain.length}</strong> strikes
                    </span>
                  </div>

                  <div className="max-h-[500px] overflow-y-auto overflow-x-auto" tabIndex={0} aria-label="Strike chain table">
                    <table className="w-full text-right text-xs">
                      <thead className="sticky top-0 bg-zinc-950 text-zinc-400 shadow">
                        <tr>
                          <th className="px-3 py-2.5 text-left font-medium">Strike</th>
                          <th className="px-3 py-2.5 font-medium">DTE</th>
                          <th className="px-3 py-2.5 font-medium">Call OI</th>
                          <th className="px-3 py-2.5 font-medium">Put OI</th>
                          <th className="px-3 py-2.5 font-medium">Call Vol</th>
                          <th className="px-3 py-2.5 font-medium">Put Vol</th>
                          <th className="px-3 py-2.5 font-medium">Net GEX</th>
                          <th className="px-3 py-2.5 font-medium">Vanna</th>
                          <th className="px-3 py-2.5 font-medium">Charm</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60 font-mono">
                        {filteredChain.length > 0 ? (
                          filteredChain.map((c) => {
                            const isAtm = Math.abs(c.strike - snapshotDetail.spot) < 1.0;
                            return (
                              <tr
                                key={c.id}
                                className={`hover:bg-zinc-800/30 ${
                                  isAtm ? "bg-cyan-950/20 font-bold" : ""
                                }`}
                              >
                                <td className="px-3 py-2 text-left font-bold text-zinc-100">
                                  {fmtMoney(c.strike)}
                                  {isAtm && (
                                    <span className="ml-1.5 rounded bg-cyan-500/20 px-1 py-0.2 text-[9px] text-cyan-300">
                                      ATM
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-zinc-400">{c.dte_bucket}d</td>
                                <td className="px-3 py-2 text-cyan-300">
                                  {c.call_oi.toLocaleString()}
                                </td>
                                <td className="px-3 py-2 text-rose-300">
                                  {c.put_oi.toLocaleString()}
                                </td>
                                <td className="px-3 py-2 text-zinc-300">
                                  {c.call_vol ? c.call_vol.toLocaleString() : "—"}
                                </td>
                                <td className="px-3 py-2 text-zinc-300">
                                  {c.put_vol ? c.put_vol.toLocaleString() : "—"}
                                </td>
                                <td
                                  className={`px-3 py-2 font-semibold ${
                                    c.net_gex >= 0 ? "text-emerald-400" : "text-rose-400"
                                  }`}
                                >
                                  {fmtGex(c.net_gex)}
                                </td>
                                <td className="px-3 py-2 text-violet-300">
                                  {c.vanna ? fmtGex(c.vanna) : "—"}
                                </td>
                                <td className="px-3 py-2 text-amber-300">
                                  {c.charm ? fmtGex(c.charm) : "—"}
                                </td>
                              </tr>
                            );
                          })
                        ) : (
                          <tr>
                            <td colSpan={9} className="py-8 text-center text-zinc-500">
                              Tidak ada strike yang cocok dengan filter.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Sub-Tab 3: GEX Time Evolution */}
              {detailTab === "timeline" && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-semibold uppercase text-zinc-300">
                        Evolusi Net GEX &amp; Spot Price ({snapshots.length} Snapshots)
                      </h4>
                      <p className="text-[11px] text-zinc-500">
                        Memvisualisasikan tren ekspansi atau pelepasan gamma oleh market maker seiring waktu.
                      </p>
                    </div>
                  </div>

                  {snapshots.length < 2 ? (
                    <div className="h-44 flex items-center justify-center rounded-lg border border-dashed border-zinc-800 text-xs text-zinc-500">
                      Perlu minimal 2 snapshot untuk menampilkan grafik time-series.
                    </div>
                  ) : (
                    <div className="w-full overflow-x-auto">
                      {/* Simple SVG Chart */}
                      <svg viewBox="0 0 640 220" className="w-full h-auto min-w-[500px]" role="img" aria-label="GEX timeline chart">
                        {/* Axes */}
                        <line x1={40} y1={110} x2={620} y2={110} stroke="#3f3f46" strokeDasharray="4 4" />
                        <line x1={40} y1={20} x2={40} y2={190} stroke="#27272a" />
                        <line x1={40} y1={190} x2={620} y2={190} stroke="#27272a" />

                        <text x={35} y={114} fill="#71717a" fontSize={9} textAnchor="end">0 GEX</text>
                        <text x={35} y={30} fill="#34d399" fontSize={9} textAnchor="end">+Gamma</text>
                        <text x={35} y={185} fill="#fb7185" fontSize={9} textAnchor="end">-Gamma</text>

                        {/* Polyline of Net GEX */}
                        {(() => {
                          const sorted = [...snapshots].reverse();
                          const maxGex = Math.max(1, ...sorted.map((s) => Math.abs(s.total_net_gex)));
                          const stepX = (620 - 50) / Math.max(1, sorted.length - 1);

                          const points = sorted.map((s, i) => {
                            const x = 50 + i * stepX;
                            // scale to [25, 185] where 110 is 0
                            const y = 110 - (s.total_net_gex / maxGex) * 80;
                            return `${x},${y}`;
                          }).join(" ");

                          return (
                            <>
                              <polyline fill="none" stroke="#22d3ee" strokeWidth={2} points={points} />
                              {sorted.map((s, i) => {
                                const x = 50 + i * stepX;
                                const y = 110 - (s.total_net_gex / maxGex) * 80;
                                const isCur = s.id === selectedSnapshotId;
                                return (
                                  <circle
                                    key={s.id}
                                    cx={x}
                                    cy={y}
                                    r={isCur ? 5 : 3.5}
                                    fill={s.total_net_gex >= 0 ? "#34d399" : "#fb7185"}
                                    stroke={isCur ? "#ffffff" : "#09090b"}
                                    strokeWidth={1.5}
                                    className="cursor-pointer"
                                    onClick={() => setSelectedSnapshotId(s.id)}
                                  />
                                );
                              })}
                            </>
                          );
                        })()}
                      </svg>
                    </div>
                  )}
                </div>
              )}

              {/* Sub-Tab 4: Compare Snapshots */}
              {detailTab === "compare" && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                    <div>
                      <h4 className="text-xs font-semibold uppercase text-zinc-300">
                        Perbandingan 2 Snapshot (A vs B)
                      </h4>
                      <p className="text-[11px] text-zinc-500">
                        Pilih dua snapshot dari daftar kiri menggunakan tombol &quot;Set A&quot; dan &quot;Set B&quot;.
                      </p>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-300 border border-amber-500/40">
                        A: #{compareAId || "None"}
                      </span>
                      <span className="text-zinc-600">vs</span>
                      <span className="rounded bg-cyan-500/20 px-2 py-0.5 text-cyan-300 border border-cyan-500/40">
                        B: #{compareBId || "None"}
                      </span>
                    </div>
                  </div>

                  {compareLoading ? (
                    <div className="py-12 text-center text-xs text-zinc-500">
                      Menghitung perbandingan delta snapshot…
                    </div>
                  ) : !compareResult ? (
                    <div className="py-12 text-center text-xs text-zinc-500">
                      Silakan pilih Snapshot A dan Snapshot B dari daftar sebelah kiri.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Comparison Delta Highlights */}
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="rounded-lg bg-zinc-950 p-3 border border-zinc-800">
                          <p className="text-[10px] text-zinc-400">Spot Change</p>
                          <p
                            className={`mt-1 text-base font-bold ${
                              compareResult.diff.spotChange >= 0 ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            {fmtMoney(compareResult.diff.spotChange)} (
                            {compareResult.diff.spotChangePct.toFixed(2)}%)
                          </p>
                        </div>

                        <div className="rounded-lg bg-zinc-950 p-3 border border-zinc-800">
                          <p className="text-[10px] text-zinc-400">Net GEX Delta</p>
                          <p
                            className={`mt-1 text-base font-bold ${
                              compareResult.diff.netGexChange >= 0 ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            {fmtGex(compareResult.diff.netGexChange)}
                          </p>
                        </div>

                        <div className="rounded-lg bg-zinc-950 p-3 border border-zinc-800">
                          <p className="text-[10px] text-zinc-400">Regime Shift</p>
                          <p className="mt-1 text-xs font-bold text-zinc-100">
                            {compareResult.diff.gexRegimeShift
                              ? `${compareResult.diff.fromRegime} ➔ ${compareResult.diff.toRegime}`
                              : "No Shift (Same Regime)"}
                          </p>
                        </div>

                        <div className="rounded-lg bg-zinc-950 p-3 border border-zinc-800">
                          <p className="text-[10px] text-zinc-400">Selisih Waktu</p>
                          <p className="mt-1 text-xs text-zinc-300">
                            {Math.round(Math.abs(compareResult.diff.timeDiffMs) / 60000)} menit
                          </p>
                        </div>
                      </div>

                      {/* Side by Side Comparison Table */}
                      <div className="overflow-x-auto rounded-lg border border-zinc-800">
                        <table className="w-full text-xs text-right">
                          <thead className="bg-zinc-950 text-zinc-400">
                            <tr>
                              <th className="px-3 py-2 text-left">Metrik</th>
                              <th className="px-3 py-2 text-amber-300">Snapshot A (#{compareAId})</th>
                              <th className="px-3 py-2 text-cyan-300">Snapshot B (#{compareBId})</th>
                              <th className="px-3 py-2">Delta (B - A)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-800/60 font-mono">
                            <tr>
                              <td className="px-3 py-2 text-left font-semibold text-zinc-300">Waktu</td>
                              <td className="px-3 py-2 text-zinc-400">
                                {new Date(compareResult.snapshotA.created_at).toLocaleTimeString()}
                              </td>
                              <td className="px-3 py-2 text-zinc-400">
                                {new Date(compareResult.snapshotB.created_at).toLocaleTimeString()}
                              </td>
                              <td className="px-3 py-2 text-zinc-500">—</td>
                            </tr>
                            <tr>
                              <td className="px-3 py-2 text-left font-semibold text-zinc-300">Spot</td>
                              <td className="px-3 py-2">{fmtMoney(compareResult.snapshotA.spot)}</td>
                              <td className="px-3 py-2">{fmtMoney(compareResult.snapshotB.spot)}</td>
                              <td className={`px-3 py-2 font-bold ${compareResult.diff.spotChange >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                {fmtMoney(compareResult.diff.spotChange)}
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-2 text-left font-semibold text-zinc-300">Total Net GEX</td>
                              <td className="px-3 py-2">{fmtGex(compareResult.snapshotA.total_net_gex)}</td>
                              <td className="px-3 py-2">{fmtGex(compareResult.snapshotB.total_net_gex)}</td>
                              <td className={`px-3 py-2 font-bold ${compareResult.diff.netGexChange >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                {fmtGex(compareResult.diff.netGexChange)}
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-2 text-left font-semibold text-zinc-300">Gamma Flip</td>
                              <td className="px-3 py-2">{compareResult.snapshotA.gamma_flip ? fmtMoney(compareResult.snapshotA.gamma_flip) : "None"}</td>
                              <td className="px-3 py-2">{compareResult.snapshotB.gamma_flip ? fmtMoney(compareResult.snapshotB.gamma_flip) : "None"}</td>
                              <td className="px-3 py-2 text-zinc-400">
                                {compareResult.snapshotA.gamma_flip && compareResult.snapshotB.gamma_flip
                                  ? fmtMoney(compareResult.snapshotB.gamma_flip - compareResult.snapshotA.gamma_flip)
                                  : "—"}
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-2 text-left font-semibold text-zinc-300">Total Net Vanna</td>
                              <td className="px-3 py-2">{fmtGex(compareResult.snapshotA.total_net_vanna)}</td>
                              <td className="px-3 py-2">{fmtGex(compareResult.snapshotB.total_net_vanna)}</td>
                              <td className="px-3 py-2 text-zinc-300">
                                {fmtGex(compareResult.snapshotB.total_net_vanna - compareResult.snapshotA.total_net_vanna)}
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-2 text-left font-semibold text-zinc-300">Total Net Charm</td>
                              <td className="px-3 py-2">{fmtGex(compareResult.snapshotA.total_net_charm)}</td>
                              <td className="px-3 py-2">{fmtGex(compareResult.snapshotB.total_net_charm)}</td>
                              <td className="px-3 py-2 text-zinc-300">
                                {fmtGex(compareResult.snapshotB.total_net_charm - compareResult.snapshotA.total_net_charm)}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

