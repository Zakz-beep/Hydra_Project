"use client";

import React, { memo, useMemo, useState } from "react";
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
import { ArrowUpRight, BookOpen, DollarSign, Download, Layers, SlidersHorizontal } from "lucide-react";
import { fmtGex, type GreeksSnapshot } from "../../lib/greeks";
import {
  buildDollarGammaReport,
  computeSpotMoveImpact,
  computeVannaIvShockImpact,
  dollarGammaCsv,
  sortDollarGammaContracts,
  type DollarGammaBasis,
  type DollarGammaSideFilter,
  type DollarGammaSignMode,
  type DollarGammaSortKey,
  type DollarGammaWeightMode,
} from "../../lib/dollarGamma";

const control =
  "rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400";

const compactUsd = (val: number) => {
  if (!Number.isFinite(val)) return "—";
  const sign = val < 0 ? "-" : val > 0 ? "+" : "";
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
};

const compactSigned = (val: number) => {
  if (!Number.isFinite(val)) return "—";
  return `${val < 0 ? "-" : ""}$${new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(Math.abs(val))}`;
};

const fmtStrike = (v: number | null) =>
  v === null || !Number.isFinite(v)
    ? "N/A"
    : `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const distLabel = (level: number | null, spot: number) => {
  if (level === null || !(spot > 0)) return "Unavailable";
  const pct = (level / spot - 1) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% vs spot`;
};

const basisUnitLabel = (basis: DollarGammaBasis) => {
  if (basis === "1dollar") return "USD per $1 spot move";
  if (basis === "pnl_1pct") return "Cash convexity P&L / 1% move";
  return "USD per 1% spot move";
};

interface DollarGammaPanelProps {
  data: GreeksSnapshot;
  onOpenContract?: (contractSymbol: string) => void;
}

function DollarGammaPanel({ data, onOpenContract }: DollarGammaPanelProps) {
  const [basis, setBasis] = useState<DollarGammaBasis>("1pct");
  const [signMode, setSignMode] = useState<DollarGammaSignMode>("dealer");
  const [weightMode, setWeightMode] = useState<DollarGammaWeightMode>("oi");
  const [expiry, setExpiry] = useState<string>("all");
  const [rangePct, setRangePct] = useState<number | "all">(15);
  const [side, setSide] = useState<DollarGammaSideFilter>("all");
  const [minOi, setMinOi] = useState<number>(10);
  const [chartView, setChartView] = useState<"strike" | "expiry" | "ladder">("strike");
  const [exposureLens, setExposureLens] = useState<"gamma" | "vanna">("gamma");
  const [showCumulativeNet, setShowCumulativeNet] = useState<boolean>(false);
  const [scenarioMovePct, setScenarioMovePct] = useState<number>(1.0);
  const [ivShockPts, setIvShockPts] = useState<number>(-2.0);
  const [showGuide, setShowGuide] = useState<boolean>(false);
  const [sortKey, setSortKey] = useState<DollarGammaSortKey>("absDollarGamma");

  const report = useMemo(
    () =>
      buildDollarGammaReport(data, {
        basis,
        signMode,
        weightMode,
        expiry,
        rangePct,
        side,
        minOi,
      }),
    [data, basis, signMode, weightMode, expiry, rangePct, side, minOi],
  );

  const selectedExpiry =
    expiry === "all" || report.availableExpiries.includes(expiry) ? expiry : "all";

  const sortedContracts = useMemo(
    () => sortDollarGammaContracts(report.contracts, sortKey),
    [report.contracts, sortKey],
  );
  const visibleContracts = sortedContracts.slice(0, 100);

  const interactiveScenario = useMemo(
    () =>
      computeSpotMoveImpact(
        report.spot,
        report.netDollarGamma1Pct,
        report.netCashGammaPnl1Pct,
        scenarioMovePct,
      ),
    [report.spot, report.netDollarGamma1Pct, report.netCashGammaPnl1Pct, scenarioMovePct],
  );

  const interactiveVannaScenario = useMemo(
    () => computeVannaIvShockImpact(report.netDollarVanna, ivShockPts),
    [report.netDollarVanna, ivShockPts],
  );

  const handleDownloadCsv = () => {
    const csv = dollarGammaCsv(data, sortedContracts);
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data.ticker.replace(/[^a-z0-9.-]/gi, "_")}-dollar-gamma.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section
      aria-label="Dollar Gamma analytics"
      className="min-w-0 space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 font-mono sm:p-6"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-cyan-400">
            <DollarSign size={13} />
            Dollar Gamma &amp; Dollar Vanna · Convexity &amp; Hedge Notional
          </p>
          <h3 className="mt-1.5 text-lg font-semibold text-zinc-100">
            Dollar Gamma Exposure ($Γ) &amp; Convexity Ladder
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Konversi gamma &amp; vanna opsi menjadi notional USD per pergerakan spot (1% / $1) dan perubahan IV (+1v), lengkap dengan Gamma Flip, Vanna Flip, serta simulasi aliran hedge dealer.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-300">
            {report.filteredContractsCount.toLocaleString()} / {report.totalEligibleContracts.toLocaleString()} contracts
          </span>
          <button
            type="button"
            aria-expanded={showGuide}
            onClick={() => setShowGuide((prev) => !prev)}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
              showGuide
                ? "border-amber-500/60 bg-amber-950/40 text-amber-300"
                : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-500"
            }`}
          >
            <BookOpen size={13} />
            <span>Panduan $Γ &amp; $V</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={!sortedContracts.length}
            className="flex items-center gap-1.5 rounded-md border border-cyan-800/80 bg-zinc-950 px-2.5 py-1.5 text-xs text-cyan-300 hover:bg-cyan-950/50 disabled:opacity-40 cursor-pointer"
          >
            <Download size={13} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {showGuide && (
        <div className="grid gap-2.5 rounded-lg border border-cyan-800/60 bg-zinc-950/80 p-4 text-xs sm:grid-cols-2">
          <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
            <p className="font-semibold text-cyan-300">Dollar Gamma ($Γ) &amp; Gamma Flip</p>
            <p className="mt-1 leading-relaxed text-zinc-400">
              $Γ mengukur berapa USD saham yang harus dibeli/dijual dealer saat harga spot bergerak 1% atau $1. Di atas{" "}
              <span className="text-amber-300">Gamma Flip</span> (Positive Γ), dealer cenderung meredam volatilitas (beli saat turun, jual saat naik).
            </p>
          </div>
          <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
            <p className="font-semibold text-violet-300">Dollar Vanna ($V) &amp; Vanna Flip</p>
            <p className="mt-1 leading-relaxed text-zinc-400">
              $V mengukur perubahan notional delta (USD) tiap IV naik/turun 1 poin. Saat <span className="text-emerald-300">Net $V positif</span> lalu IV turun (vol crush), delta opsi dealer berubah sehingga memicu{" "}
              <span className="text-emerald-300">Vanna Rally</span> (dealer wajib beli spot). <span className="text-violet-300">Vanna Flip</span> menandai strike tempat net $V berbalik arah.
            </p>
          </div>
        </div>
      )}

      {/* Controls Bar */}
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Exposure Lens Toggle */}
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1" role="group" aria-label="Exposure lens">
              <button
                type="button"
                aria-pressed={exposureLens === "gamma"}
                onClick={() => setExposureLens("gamma")}
                className={`rounded px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                  exposureLens === "gamma" ? "bg-zinc-800 text-cyan-300 font-semibold" : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                Dollar Gamma ($Γ)
              </button>
              <button
                type="button"
                aria-pressed={exposureLens === "vanna"}
                onClick={() => setExposureLens("vanna")}
                className={`rounded px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                  exposureLens === "vanna" ? "bg-zinc-800 text-violet-300 font-semibold" : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                Dollar Vanna ($V / 1v)
              </button>
            </div>

            {/* Basis toggle */}
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1" role="group" aria-label="Dollar Gamma basis">
              {(
                [
                  ["1pct", "$Γ / 1% Move"],
                  ["1dollar", "$Γ / $1 Move"],
                  ["pnl_1pct", "Cash Γ P&L 1%"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={basis === id}
                  onClick={() => {
                    setBasis(id);
                    if (exposureLens === "vanna") setExposureLens("gamma");
                  }}
                  className={`rounded px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                    basis === id && exposureLens === "gamma"
                      ? "bg-zinc-800 text-cyan-300 font-semibold"
                      : exposureLens === "vanna"
                        ? "text-zinc-500 hover:text-zinc-200"
                        : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Sign Mode & Weight Mode toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1" role="group" aria-label="Sign convention">
              {(
                [
                  ["dealer", "Dealer Signed"],
                  ["gross", "Gross Convexity"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={signMode === id}
                  onClick={() => setSignMode(id)}
                  className={`rounded px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                    signMode === id ? "bg-zinc-800 text-emerald-300 font-semibold" : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1" role="group" aria-label="Weight source">
              {(
                [
                  ["oi", "Open Interest"],
                  ["volume", "Volume Flow"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={weightMode === id}
                  onClick={() => setWeightMode(id)}
                  className={`rounded px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                    weightMode === id ? "bg-zinc-800 text-amber-300 font-semibold" : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Dropdown Filters */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-zinc-800/80 pt-3 text-xs text-zinc-400 sm:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Expiry Date</span>
            <select
              aria-label="Dollar Gamma expiry filter"
              value={selectedExpiry}
              onChange={(e) => setExpiry(e.target.value)}
              className={control}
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
              aria-label="Dollar Gamma strike range"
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
              aria-label="Dollar Gamma option side"
              value={side}
              onChange={(e) => setSide(e.target.value as DollarGammaSideFilter)}
              className={control}
            >
              <option value="all">Calls &amp; Puts</option>
              <option value="call">Calls only</option>
              <option value="put">Puts only</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wider">Min Open Interest</span>
            <input
              aria-label="Dollar Gamma minimum OI"
              type="number"
              min={0}
              step={10}
              value={minOi}
              onChange={(e) => setMinOi(Math.max(0, Number(e.target.value) || 0))}
              className={control}
            />
          </label>
        </div>
      </div>

      {/* Warning if Volume mode selected without live volume coverage */}
      {weightMode === "volume" && report.contractsWithVolume === 0 && (
        <div
          role="status"
          className="rounded-lg border border-amber-800/70 bg-amber-950/20 p-3.5 text-xs leading-relaxed text-amber-200"
        >
          Volume harian belum tersedia pada snapshot ini (coverage volume 0 kontrak). Beralih ke <strong>Open Interest</strong> untuk melihat positioning, atau muat ulang snapshot pasar live.
        </div>
      )}

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">Net Dollar Gamma</p>
          <p
            className={`mt-1.5 text-xl font-semibold ${
              report.netDollarGamma > 0
                ? "text-emerald-400"
                : report.netDollarGamma < 0
                  ? "text-rose-400"
                  : "text-zinc-100"
            }`}
          >
            {compactUsd(report.netDollarGamma)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {signMode === "dealer" ? "Dealer C(+)/P(-)" : "Gross sum"} · {basisUnitLabel(basis)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">Gross Dollar Gamma</p>
          <p className="mt-1.5 text-xl font-semibold text-zinc-100">
            {compactUsd(report.grossDollarGamma)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            <span className="text-emerald-400">C {compactUsd(report.callDollarGamma)}</span> ·{" "}
            <span className="text-rose-400">P {compactUsd(report.putDollarGamma)}</span>
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
            {basis === "1dollar" ? "$Γ / 1% Move" : "$Γ / $1 Move"}
          </p>
          <p className="mt-1.5 text-xl font-semibold text-cyan-300">
            {basis === "1dollar"
              ? compactUsd(report.netDollarGamma1Pct)
              : compactUsd(report.netDollarGamma1Dollar)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Gamma Flip: <span className="text-amber-300">{fmtStrike(report.gammaFlipStrike)}</span>
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">1% Convexity P&amp;L</p>
          <p className="mt-1.5 text-xl font-semibold text-zinc-100">
            {compactUsd(report.netCashGammaPnl1Pct)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            |Γ P&amp;L / Θ|:{" "}
            <span className="text-cyan-300">
              {report.gammaThetaRatio !== null ? `${report.gammaThetaRatio.toFixed(2)}×` : "—"}
            </span>
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">$Γ Call / Put Walls</p>
          <p className="mt-1.5 text-sm font-semibold text-zinc-100">
            <span className="text-emerald-400">C {fmtStrike(report.peakCallWall)}</span>{" "}
            <span className="text-zinc-600">/</span>{" "}
            <span className="text-rose-400">P {fmtStrike(report.peakPutWall)}</span>
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            C/P ratio: {report.callPutRatio !== null ? `${report.callPutRatio.toFixed(2)}×` : "—"}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">Concentration</p>
          <p className="mt-1.5 text-xl font-semibold text-amber-300">
            {report.top5ConcentrationPct.toFixed(1)}%
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Top-5 strikes · 0–1DTE{" "}
            <span className="text-zinc-200">{report.zeroToOneDteSharePct.toFixed(1)}%</span>
          </p>
        </div>
      </div>

      {/* Dollar Vanna ($V) & Vanna Flip Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="min-w-0 rounded-lg border border-violet-900/50 bg-zinc-950/60 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-violet-300">Net Dollar Vanna ($V / 1v)</p>
          <p
            className={`mt-1.5 text-xl font-semibold ${
              report.netDollarVanna > 0
                ? "text-emerald-400"
                : report.netDollarVanna < 0
                  ? "text-rose-400"
                  : "text-zinc-100"
            }`}
          >
            {compactUsd(report.netDollarVanna)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Gross {compactUsd(report.grossDollarVanna)} · USD Δ / +1v IV
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-violet-900/50 bg-zinc-950/60 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-violet-300">Vanna Flip</p>
          <p className="mt-1.5 text-xl font-semibold text-violet-300">
            {fmtStrike(report.vannaFlipStrike)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {distLabel(report.vannaFlipStrike, report.spot)} · Γ Flip {fmtStrike(report.gammaFlipStrike)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-violet-900/50 bg-zinc-950/60 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-violet-300">$Vanna Call / Put Walls</p>
          <p className="mt-1.5 text-sm font-semibold text-zinc-100">
            <span className="text-emerald-400">C {fmtStrike(report.peakVannaCallWall)}</span>{" "}
            <span className="text-zinc-600">/</span>{" "}
            <span className="text-rose-400">P {fmtStrike(report.peakVannaPutWall)}</span>
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Peak Net $V: <span className="text-violet-300">{fmtStrike(report.peakNetVannaStrike)}</span>
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-violet-900/50 bg-zinc-950/60 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-violet-300">-1v IV Drop Hedge Flow</p>
          <p
            className={`mt-1.5 text-xl font-semibold ${
              report.vannaHedgeFlowDrop1Vol > 0
                ? "text-emerald-400"
                : report.vannaHedgeFlowDrop1Vol < 0
                  ? "text-rose-400"
                  : "text-zinc-100"
            }`}
          >
            {compactUsd(report.vannaHedgeFlowDrop1Vol)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {report.vannaHedgeFlowDrop1Vol >= 0 ? "Vanna Rally (Dealer Buy)" : "Vanna Selloff (Dealer Sell)"} jika IV -1v
          </p>
        </div>
      </div>

      {/* Interactive Chart Section */}
      <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1" role="tablist" aria-label="Dollar Gamma chart views">
            {(
              [
                ["strike", "By Strike"],
                ["expiry", "By Expiry"],
                ["ladder", "Spot Move Ladder"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={chartView === id}
                onClick={() => setChartView(id)}
                className={`rounded px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                  chartView === id ? "bg-zinc-800 text-cyan-300 font-semibold" : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {chartView === "strike" && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
              <label className="flex items-center gap-1.5 cursor-pointer text-zinc-300">
                <input
                  type="checkbox"
                  checked={showCumulativeNet}
                  onChange={(e) => setShowCumulativeNet(e.target.checked)}
                  className="accent-cyan-400"
                />
                <span>Show Cumulative Net</span>
              </label>
              <span className="text-emerald-400">● Calls</span>
              <span className="text-rose-400">● Puts</span>
              <span className={exposureLens === "vanna" ? "text-violet-300" : "text-cyan-300"}>
                ― {showCumulativeNet ? "Cumulative Net" : "Net"} {exposureLens === "vanna" ? "$V" : "$Γ"}
              </span>
            </div>
          )}
        </div>

        {/* Sub-view 1: By Strike */}
        {chartView === "strike" && (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
            <div
              className="h-80 min-w-0 overflow-hidden"
              role="img"
              aria-label={
                exposureLens === "vanna"
                  ? "Dollar Vanna by strike (USD per +1 vol pt IV move)"
                  : `Dollar Gamma by strike (${basisUnitLabel(basis)})`
              }
            >
              {report.byStrike.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={report.byStrike}
                    margin={{ top: 22, right: 16, bottom: 5, left: 0 }}
                    stackOffset={signMode === "dealer" ? "sign" : "none"}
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
                      tickFormatter={compactSigned}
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
                    {report.gammaFlipStrike !== null && (
                      <ReferenceLine
                        x={report.gammaFlipStrike}
                        ifOverflow="extendDomain"
                        stroke="#fbbf24"
                        strokeDasharray="3 3"
                        label={{ value: "Γ Flip", position: "top", fill: "#fbbf24", fontSize: 10 }}
                      />
                    )}
                    {report.vannaFlipStrike !== null && (
                      <ReferenceLine
                        x={report.vannaFlipStrike}
                        ifOverflow="extendDomain"
                        stroke="#c084fc"
                        strokeDasharray="3 3"
                        label={{ value: "V Flip", position: "insideTopRight", fill: "#c084fc", fontSize: 10 }}
                      />
                    )}
                    <Bar
                      dataKey={exposureLens === "vanna" ? "callVanna" : "call"}
                      name={exposureLens === "vanna" ? "Calls $V (1v)" : "Calls $Γ"}
                      stackId="dg"
                      fill="#34d399"
                      maxBarSize={14}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey={exposureLens === "vanna" ? "putVanna" : "put"}
                      name={exposureLens === "vanna" ? "Puts $V (1v)" : "Puts $Γ"}
                      stackId="dg"
                      fill="#fb7185"
                      maxBarSize={14}
                      isAnimationActive={false}
                    />
                    <Line
                      dataKey={
                        exposureLens === "vanna"
                          ? showCumulativeNet
                            ? "cumulativeNetVanna"
                            : "netVanna"
                          : showCumulativeNet
                            ? "cumulativeNet"
                            : "net"
                      }
                      name={
                        exposureLens === "vanna"
                          ? showCumulativeNet
                            ? "Cumulative Net $V"
                            : "Net $V (1v)"
                          : showCumulativeNet
                            ? "Cumulative Net $Γ"
                            : "Net $Γ"
                      }
                      stroke={exposureLens === "vanna" ? "#c084fc" : "#22d3ee"}
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <p className="flex h-full items-center justify-center text-xs text-zinc-400">
                  Tidak ada kontrak yang memenuhi filter saat ini.
                </p>
              )}
            </div>

            {/* Key Levels Sidebar */}
            <aside className="space-y-3 rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-zinc-200">
                <SlidersHorizontal size={14} className="text-cyan-400" />
                <span>Key Levels ($Γ &amp; $V)</span>
              </div>
              <dl className="space-y-2.5">
                <div>
                  <dt className="text-[11px] text-zinc-400">Peak Call $Γ Wall</dt>
                  <dd className="flex items-baseline justify-between font-semibold text-emerald-400">
                    <span>{fmtStrike(report.peakCallWall)}</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {distLabel(report.peakCallWall, report.spot)}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Peak Put $Γ Wall</dt>
                  <dd className="flex items-baseline justify-between font-semibold text-rose-400">
                    <span>{fmtStrike(report.peakPutWall)}</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {distLabel(report.peakPutWall, report.spot)}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Largest Net $Γ Strike</dt>
                  <dd className="flex items-baseline justify-between font-semibold text-cyan-300">
                    <span>{fmtStrike(report.peakNetStrike)}</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {distLabel(report.peakNetStrike, report.spot)}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">$Γ Flip Crossing</dt>
                  <dd className="flex items-baseline justify-between font-semibold text-amber-300">
                    <span>{fmtStrike(report.gammaFlipStrike)}</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {distLabel(report.gammaFlipStrike, report.spot)}
                    </span>
                  </dd>
                </div>
                <div className="border-t border-zinc-800 pt-2">
                  <dt className="text-[11px] text-violet-300">Vanna Flip Crossing</dt>
                  <dd className="flex items-baseline justify-between font-semibold text-violet-300">
                    <span>{fmtStrike(report.vannaFlipStrike)}</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {distLabel(report.vannaFlipStrike, report.spot)}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-zinc-400">Largest Net $V Strike</dt>
                  <dd className="flex items-baseline justify-between font-semibold text-violet-200">
                    <span>{fmtStrike(report.peakNetVannaStrike)}</span>
                    <span className="text-[10px] font-normal text-zinc-400">
                      {distLabel(report.peakNetVannaStrike, report.spot)}
                    </span>
                  </dd>
                </div>
                <div className="border-t border-zinc-800 pt-2">
                  <dt className="text-[11px] text-zinc-400">Position Dollar Theta</dt>
                  <dd className="font-semibold text-zinc-200">{compactUsd(report.totalDollarTheta)}/day</dd>
                </div>
              </dl>
            </aside>
          </div>
        )}

        {/* Sub-view 2: By Expiry */}
        {chartView === "expiry" && (
          <div className="space-y-4">
            <div
              className="h-72 min-w-0 overflow-hidden"
              role="img"
              aria-label={exposureLens === "vanna" ? "Dollar Vanna by Expiry" : "Dollar Gamma by Expiry"}
            >
              {report.byExpiry.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={report.byExpiry}
                    margin={{ top: 16, right: 16, bottom: 5, left: 0 }}
                    stackOffset={signMode === "dealer" ? "sign" : "none"}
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
                      tickFormatter={compactSigned}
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
                    <Bar
                      dataKey={exposureLens === "vanna" ? "callVanna" : "call"}
                      name={exposureLens === "vanna" ? "Calls $V (1v)" : "Calls $Γ"}
                      stackId="exp"
                      fill="#34d399"
                      maxBarSize={24}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey={exposureLens === "vanna" ? "putVanna" : "put"}
                      name={exposureLens === "vanna" ? "Puts $V (1v)" : "Puts $Γ"}
                      stackId="exp"
                      fill="#fb7185"
                      maxBarSize={24}
                      isAnimationActive={false}
                    />
                    <Line
                      dataKey={exposureLens === "vanna" ? "netVanna" : "net"}
                      name={exposureLens === "vanna" ? "Net $V (1v)" : "Net $Γ"}
                      stroke={exposureLens === "vanna" ? "#c084fc" : "#22d3ee"}
                      strokeWidth={2}
                      dot={{ r: 3 }}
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
                    <th className="px-3 py-2 font-medium">Contracts</th>
                    <th className="px-3 py-2 font-medium">Calls $Γ</th>
                    <th className="px-3 py-2 font-medium">Puts $Γ</th>
                    <th className="px-3 py-2 font-medium">Net $Γ</th>
                    <th className="px-3 py-2 font-medium text-violet-300">Net $V (1v)</th>
                    <th className="px-3 py-2 font-medium">Gross Share</th>
                    <th className="px-3 py-2 font-medium">Peak Strike</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byExpiry.map((row) => (
                    <tr key={row.expiry} className="border-t border-zinc-800 text-zinc-300 hover:bg-zinc-800/40">
                      <td className="px-3 py-2 text-left text-zinc-100">{row.label}</td>
                      <td className="px-3 py-2">{row.dte}d</td>
                      <td className="px-3 py-2">{row.contractsCount}</td>
                      <td className="px-3 py-2 text-emerald-400">{compactUsd(row.call)}</td>
                      <td className="px-3 py-2 text-rose-400">{compactUsd(row.put)}</td>
                      <td className={`px-3 py-2 font-semibold ${row.net >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {compactUsd(row.net)}
                      </td>
                      <td className={`px-3 py-2 font-semibold ${row.netVanna >= 0 ? "text-violet-300" : "text-rose-400"}`}>
                        {compactUsd(row.netVanna)}
                      </td>
                      <td className="px-3 py-2 text-cyan-300">{row.shareOfGrossPct.toFixed(1)}%</td>
                      <td className="px-3 py-2">{fmtStrike(row.topStrike)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Sub-view 3: Spot Move Ladder Simulator */}
        {chartView === "ladder" && (
          <div className="space-y-4">
            <div className="grid gap-3 rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 md:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] items-center">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-400">Interactive Spot Shock (%)</span>
                  <span className={`font-bold ${scenarioMovePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {scenarioMovePct >= 0 ? "+" : ""}
                    {scenarioMovePct.toFixed(2)}%
                  </span>
                </div>
                <input
                  aria-label="Spot move percentage slider"
                  type="range"
                  min={-5}
                  max={5}
                  step={0.25}
                  value={scenarioMovePct}
                  onChange={(e) => setScenarioMovePct(Number(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-zinc-500">
                  <span>-5.0%</span>
                  <span>0%</span>
                  <span>+5.0%</span>
                </div>
              </div>

              <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                <p className="text-[10px] uppercase text-zinc-400">Target Spot</p>
                <p className="mt-1 text-base font-semibold text-zinc-100">
                  ${interactiveScenario.targetSpot.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </p>
              </div>

              <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                <p className="text-[10px] uppercase text-zinc-400">Est. Delta Hedge Flow</p>
                <p className={`mt-1 text-base font-semibold ${interactiveScenario.hedgeFlowUsd >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                  {compactUsd(interactiveScenario.hedgeFlowUsd)}
                </p>
              </div>

              <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                <p className="text-[10px] uppercase text-zinc-400">2nd-Order Convexity P&amp;L</p>
                <p className={`mt-1 text-base font-semibold ${interactiveScenario.convexityPnlUsd >= 0 ? "text-cyan-300" : "text-rose-400"}`}>
                  {compactUsd(interactiveScenario.convexityPnlUsd)}
                </p>
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="h-64 min-w-0 overflow-hidden" role="img" aria-label="Spot move hedge flow ladder">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={report.scenarios} margin={{ top: 12, right: 12, bottom: 5, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 5" />
                    <XAxis
                      dataKey="movePct"
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `${v > 0 ? "+" : ""}${v}%`}
                    />
                    <YAxis
                      width={60}
                      tick={{ fill: "#a1a1aa", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={compactSigned}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#09090b",
                        border: "1px solid #3f3f46",
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                      labelFormatter={(v) => `Spot Move ${Number(v) > 0 ? "+" : ""}${v}%`}
                      formatter={(val: number, name: string) => [fmtGex(val), name]}
                    />
                    <ReferenceLine y={0} stroke="#52525b" />
                    <Bar dataKey="hedgeFlowUsd" name="Hedge Flow ($)" maxBarSize={24} isAnimationActive={false}>
                      {report.scenarios.map((entry, idx) => (
                        <Cell key={idx} fill={entry.hedgeFlowUsd >= 0 ? "#34d399" : "#fb7185"} />
                      ))}
                    </Bar>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              <div className="overflow-x-auto rounded-lg border border-zinc-800">
                <table className="w-full whitespace-nowrap text-right text-xs">
                  <thead className="bg-zinc-950 text-zinc-400">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Spot Move</th>
                      <th className="px-3 py-2 font-medium">Target Spot</th>
                      <th className="px-3 py-2 font-medium">Est. Hedge Flow</th>
                      <th className="px-3 py-2 font-medium">Convexity P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.scenarios.map((sc) => (
                      <tr key={sc.movePct} className="border-t border-zinc-800 text-zinc-300 hover:bg-zinc-800/40">
                        <td className={`px-3 py-2 text-left font-semibold ${sc.movePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {sc.movePct > 0 ? "+" : ""}
                          {sc.movePct}%
                        </td>
                        <td className="px-3 py-2 text-zinc-100">
                          ${sc.targetSpot.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </td>
                        <td className={`px-3 py-2 font-semibold ${sc.hedgeFlowUsd >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {compactUsd(sc.hedgeFlowUsd)}
                        </td>
                        <td className={`px-3 py-2 ${sc.convexityPnlUsd >= 0 ? "text-cyan-300" : "text-rose-400"}`}>
                          {compactUsd(sc.convexityPnlUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Vanna IV Shock Simulator */}
            <div className="space-y-3 border-t border-zinc-800 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                    Vanna IV Shock Simulator (Vol Crush / Vol Spike Flow)
                  </h4>
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    Simulasi arus beli/jual dealer saat Implied Volatility berubah (ΔIV dalam vol points).
                  </p>
                </div>
                <span className="text-[11px] text-zinc-400">
                  Net $Vanna: <strong className="text-violet-300">{compactUsd(report.netDollarVanna)} / +1v</strong>
                </span>
              </div>

              <div className="grid gap-3 rounded-lg border border-violet-900/50 bg-zinc-900/60 p-4 md:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] items-center">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">Interactive IV Shock (vol pts)</span>
                    <span className={`font-bold ${ivShockPts <= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {ivShockPts > 0 ? "+" : ""}
                      {ivShockPts.toFixed(2)}v
                    </span>
                  </div>
                  <input
                    aria-label="IV shock percentage points slider"
                    type="range"
                    min={-5}
                    max={5}
                    step={0.25}
                    value={ivShockPts}
                    onChange={(e) => setIvShockPts(Number(e.target.value))}
                    className="w-full accent-violet-400 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-zinc-500">
                    <span>-5.0v (Crush)</span>
                    <span>0v</span>
                    <span>+5.0v (Spike)</span>
                  </div>
                </div>

                <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                  <p className="text-[10px] uppercase text-zinc-400">IV Shock (vol pts)</p>
                  <p className="mt-1 text-base font-semibold text-zinc-100">
                    {ivShockPts > 0 ? "+" : ""}
                    {ivShockPts.toFixed(2)}v
                  </p>
                </div>

                <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                  <p className="text-[10px] uppercase text-zinc-400">Dealer Option Δ Change</p>
                  <p className={`mt-1 text-base font-semibold ${interactiveVannaScenario.optionDeltaChangeUsd >= 0 ? "text-violet-300" : "text-amber-300"}`}>
                    {compactUsd(interactiveVannaScenario.optionDeltaChangeUsd)}
                  </p>
                </div>

                <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2.5">
                  <p className="text-[10px] uppercase text-zinc-400">Est. Vanna Hedge Flow</p>
                  <p className={`mt-1 text-base font-semibold ${interactiveVannaScenario.dealerHedgeFlowUsd >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {compactUsd(interactiveVannaScenario.dealerHedgeFlowUsd)}
                  </p>
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="h-56 min-w-0 overflow-hidden" role="img" aria-label="Vanna IV shock hedge flow ladder">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={report.vannaScenarios} margin={{ top: 12, right: 12, bottom: 5, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 5" />
                      <XAxis
                        dataKey="ivShockPts"
                        tick={{ fill: "#a1a1aa", fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => `${v > 0 ? "+" : ""}${v}v`}
                      />
                      <YAxis
                        width={60}
                        tick={{ fill: "#a1a1aa", fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={compactSigned}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "#09090b",
                          border: "1px solid #3f3f46",
                          borderRadius: 8,
                          fontSize: 11,
                        }}
                        labelFormatter={(v) => `IV Shock ${Number(v) > 0 ? "+" : ""}${v}v`}
                        formatter={(val: number, name: string) => [fmtGex(val), name]}
                      />
                      <ReferenceLine y={0} stroke="#52525b" />
                      <Bar dataKey="dealerHedgeFlowUsd" name="Vanna Hedge Flow ($)" maxBarSize={24} isAnimationActive={false}>
                        {report.vannaScenarios.map((entry, idx) => (
                          <Cell key={idx} fill={entry.dealerHedgeFlowUsd >= 0 ? "#a78bfa" : "#fb7185"} />
                        ))}
                      </Bar>
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>

                <div className="overflow-x-auto rounded-lg border border-zinc-800">
                  <table className="w-full whitespace-nowrap text-right text-xs">
                    <thead className="bg-zinc-950 text-zinc-400">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">IV Shock</th>
                        <th className="px-3 py-2 font-medium">Option Δ Shift</th>
                        <th className="px-3 py-2 font-medium">Dealer Hedge Flow</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.vannaScenarios.map((vc) => (
                        <tr key={vc.ivShockPts} className="border-t border-zinc-800 text-zinc-300 hover:bg-zinc-800/40">
                          <td className={`px-3 py-2 text-left font-semibold ${vc.ivShockPts <= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {vc.ivShockPts > 0 ? "+" : ""}
                            {vc.ivShockPts}v
                          </td>
                          <td className="px-3 py-2 text-zinc-200">{compactUsd(vc.optionDeltaChangeUsd)}</td>
                          <td className={`px-3 py-2 font-semibold ${vc.dealerHedgeFlowUsd >= 0 ? "text-violet-300" : "text-rose-400"}`}>
                            {compactUsd(vc.dealerHedgeFlowUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Top Dollar Gamma Contracts Table */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <Layers size={14} className="text-cyan-400" />
            <span>Top Dollar Gamma Contracts ({sortedContracts.length.toLocaleString()} eligible)</span>
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-400">
            <span>Sort by</span>
            <select
              aria-label="Sort Dollar Gamma contracts"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as DollarGammaSortKey)}
              className={control}
            >
              <option value="absDollarGamma">Largest |$Γ|</option>
              <option value="perContractDollarGamma">1-Contract $Γ</option>
              <option value="gammaPerDollarPremium">Γ$ / $1 Premium</option>
              <option value="absDollarVanna">Largest |$Vanna|</option>
              <option value="perContractDollarVanna">1-Ct $Vanna</option>
              <option value="oi">Open Interest</option>
              <option value="volume">Volume</option>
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
                <th className="px-3 py-2.5 font-medium">OI</th>
                <th className="px-3 py-2.5 font-medium">Vol</th>
                <th className="px-3 py-2.5 font-medium">Mid</th>
                <th className="px-3 py-2.5 font-medium">IV %</th>
                <th className="px-3 py-2.5 font-medium">Gamma</th>
                <th className="px-3 py-2.5 font-medium">1-Ct $Γ</th>
                <th className="px-3 py-2.5 font-medium">Total $Γ</th>
                <th className="px-3 py-2.5 font-medium">Γ$ / $1 Prem</th>
                <th className="px-3 py-2.5 font-medium text-violet-300">Vanna</th>
                <th className="px-3 py-2.5 font-medium text-violet-300">Total $V (1v)</th>
              </tr>
            </thead>
            <tbody>
              {visibleContracts.map((row) => (
                <tr key={`${row.expiry}-${row.optionType}-${row.strike}`} className="border-t border-zinc-800 text-zinc-300 hover:bg-zinc-800/40">
                  <td className="px-3 py-2 text-left">
                    <button
                      type="button"
                      disabled={!onOpenContract || !row.contractSymbol}
                      onClick={() => onOpenContract?.(row.contractSymbol)}
                      className="inline-flex items-center gap-1 rounded border border-cyan-800 px-2 py-0.5 text-[11px] text-cyan-300 hover:bg-cyan-950 disabled:opacity-30 cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowUpRight size={11} />
                    </button>
                  </td>
                  <td className="px-3 py-2">{row.expiry} ({row.dte}d)</td>
                  <td className={`px-3 py-2 font-semibold ${row.optionType === "call" ? "text-emerald-400" : "text-rose-400"}`}>
                    {row.optionType}
                  </td>
                  <td className="px-3 py-2 text-zinc-100">${row.strike.toLocaleString()}</td>
                  <td className="px-3 py-2">{row.oi.toLocaleString()}</td>
                  <td className="px-3 py-2">{row.volume !== null ? row.volume.toLocaleString() : "—"}</td>
                  <td className="px-3 py-2">${row.midPrice.toFixed(2)}</td>
                  <td className="px-3 py-2">{row.ivPct.toFixed(1)}%</td>
                  <td className="px-3 py-2 text-zinc-400">{row.gamma.toFixed(5)}</td>
                  <td className="px-3 py-2 text-cyan-300">${row.perContractDollarGamma.toFixed(2)}</td>
                  <td className={`px-3 py-2 font-semibold ${row.dollarGamma >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {compactUsd(row.dollarGamma)}
                  </td>
                  <td className="px-3 py-2 text-amber-300">
                    {row.gammaPerDollarPremium !== null ? `${row.gammaPerDollarPremium.toFixed(2)}×` : "—"}
                  </td>
                  <td className="px-3 py-2 text-zinc-400">{row.vanna.toFixed(4)}</td>
                  <td className={`px-3 py-2 font-semibold ${row.dollarVanna >= 0 ? "text-violet-300" : "text-rose-400"}`}>
                    {compactUsd(row.dollarVanna)}
                  </td>
                </tr>
              ))}
              {!visibleContracts.length && (
                <tr>
                  <td colSpan={14} className="p-8 text-center text-zinc-400">
                    Tidak ada kontrak yang cocok dengan filter Dollar Gamma saat ini.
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

export default memo(DollarGammaPanel);
