"use client";

import { memo, useMemo, useState } from "react";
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
import { ArrowUpRight, BarChart3, Download, Flame } from "lucide-react";
import type { GreeksSnapshot } from "../../lib/greeks";
import {
  VolumeSideFilter,
  VolumeSortKey,
  buildVolumeOiReport,
  sortVolOiContracts,
  volumeOiCsv,
} from "../../lib/volumeOi";

const control =
  "rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400";

const compactInt = (v: number) =>
  new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v);

const compactUsd = (v: number) =>
  `$${new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v)}`;

const fmtRatio = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}×`);

const fmtStrike = (v: number) =>
  `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

interface VolumeOiAnalysisProps {
  data: GreeksSnapshot;
  onOpenContract?: (contractSymbol: string) => void;
}

function ratioBadgeClass(ratio: number | null): string {
  if (ratio === null) return "border-zinc-800 bg-zinc-900 text-zinc-400";
  if (ratio >= 3) return "border-amber-500/50 bg-amber-500/15 text-amber-300";
  if (ratio >= 1.5) return "border-cyan-500/50 bg-cyan-500/15 text-cyan-300";
  if (ratio >= 1) return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
  return "border-zinc-800 bg-zinc-950 text-zinc-300";
}

function VolumeOiAnalysis({ data, onOpenContract }: VolumeOiAnalysisProps) {
  const [chartView, setChartView] = useState<"strike" | "expiry">("strike");
  const [expiry, setExpiry] = useState<string>("all");
  const [rangePct, setRangePct] = useState<number | "all">(15);
  const [side, setSide] = useState<VolumeSideFilter>("all");
  const [minVolume, setMinVolume] = useState<number>(0);
  const [minVolOi, setMinVolOi] = useState<number>(0);
  const [sortKey, setSortKey] = useState<VolumeSortKey>("volOiRatio");

  const report = useMemo(
    () =>
      buildVolumeOiReport(data, {
        expiry,
        rangePct,
        side,
        minVolume,
        minVolOi,
        hotThreshold: 1.5,
      }),
    [data, expiry, rangePct, side, minVolume, minVolOi],
  );

  const selectedExpiry =
    expiry === "all" || report.availableExpiries.includes(expiry) ? expiry : "all";

  const sortedContracts = useMemo(
    () => sortVolOiContracts(report.contracts, sortKey),
    [report.contracts, sortKey],
  );

  const visibleContracts = sortedContracts.slice(0, 100);
  const strikeChartData = report.byStrike;
  const expiryChartData = report.byExpiry;

  const handleDownloadCsv = () => {
    const csv = volumeOiCsv(sortedContracts);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data.ticker}-alpaca-volume-oi.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      aria-label="Alpaca option volume and Vol/OI analysis"
      className="min-w-0 space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 font-mono sm:p-6"
    >
      {/* Header & Alpaca coverage strip */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-cyan-400">
            <BarChart3 size={13} />
            Alpaca · Options Volume / OI
          </p>
          <h3 className="mt-1.5 text-lg font-semibold text-zinc-100">
            Option Volume &amp; Vol/OI Turnover Ratio
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            Rasio volume harian terhadap open interest (Vol/OI) dari snapshot opsi Alpaca untuk mendeteksi konsentrasi aktivitas relatif terhadap posisi terbuka.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span
            className={`rounded-md border px-2.5 py-1 ${
              report.hasAlpacaSource
                ? "border-emerald-800/70 bg-emerald-950/30 text-emerald-300"
                : "border-amber-800/70 bg-amber-950/30 text-amber-300"
            }`}
          >
            {report.providerLabel}
          </span>
          <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-300">
            Vol date: {report.volumeDate || "unavailable"}
          </span>
          <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-zinc-300">
            Coverage: {report.contractsWithVolume.toLocaleString()} /{" "}
            {report.totalEligibleContracts.toLocaleString()}
          </span>
        </div>
      </div>

      {/* Warning when snapshot has no live volume coverage */}
      {report.contractsWithVolume === 0 && (
        <div
          role="status"
          className="rounded-lg border border-amber-800/70 bg-amber-950/20 p-3.5 text-xs leading-relaxed text-amber-200"
        >
          Volume bar harian Alpaca belum tersedia pada filter atau snapshot ini ({report.missingVolumeCount.toLocaleString()} kontrak tanpa coverage volume). Coverage yang hilang tidak dihitung sebagai volume nol — coba perluas filter range/min volume atau muat ulang snapshot pasar live.
        </div>
      )}

      {/* Summary KPI cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">Total Option Volume</p>
          <p className="mt-1.5 text-xl font-semibold text-zinc-100">
            {report.totalVolume.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            <span className="text-emerald-400">C {compactInt(report.totalCallVolume)}</span> ·{" "}
            <span className="text-rose-400">P {compactInt(report.totalPutVolume)}</span> · P/C{" "}
            {report.pcVolumeRatio !== null ? report.pcVolumeRatio.toFixed(2) : "—"}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">Aggregate Vol / OI</p>
          <p className="mt-1.5 text-xl font-semibold text-cyan-300">
            {fmtRatio(report.overallVolOi)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Call {fmtRatio(report.callVolOi)} · Put {fmtRatio(report.putVolOi)} · OI{" "}
            {compactInt(report.totalOI)}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-400">
            <Flame size={12} className="text-amber-300" />
            High Turnover (&ge; 1.5&times;)
          </p>
          <p className="mt-1.5 text-xl font-semibold text-amber-300">
            {report.hotContractsCount.toLocaleString()}
          </p>
          <p className="mt-1 truncate text-[11px] text-zinc-400">
            {report.topRatioContract
              ? `Peak: ${fmtStrike(report.topRatioContract.strike)}${report.topRatioContract.optionType[0].toUpperCase()} · ${fmtRatio(report.topRatioContract.volOiRatio)}`
              : "No contract above threshold"}
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
          <p className="text-[10px] uppercase tracking-wider text-zinc-400">Notional &amp; Key Strike</p>
          <p className="mt-1.5 text-xl font-semibold text-zinc-100">
            {compactUsd(report.totalNotionalProxy)}
          </p>
          <p className="mt-1 truncate text-[11px] text-zinc-400">
            {report.topVolumeStrike
              ? `Top Vol ${fmtStrike(report.topVolumeStrike.strike)} (${compactInt(report.topVolumeStrike.totalVolume)})`
              : "No active strike"}
            {report.topRatioStrike
              ? ` · Peak Vol/OI ${fmtStrike(report.topRatioStrike.strike)}`
              : ""}
          </p>
        </div>
      </div>

      {/* Filter & View controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-zinc-400">
          <label className="flex items-center gap-1.5">
            Expiry
            <select
              aria-label="Volume OI expiry filter"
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

          <label className="flex items-center gap-1.5">
            Range
            <select
              aria-label="Volume OI strike range"
              value={String(rangePct)}
              onChange={(e) =>
                setRangePct(e.target.value === "all" ? "all" : Number(e.target.value))
              }
              className={control}
            >
              <option value="5">&plusmn;5% spot</option>
              <option value="10">&plusmn;10% spot</option>
              <option value="15">&plusmn;15% spot</option>
              <option value="25">&plusmn;25% spot</option>
              <option value="all">All strikes</option>
            </select>
          </label>

          <label className="flex items-center gap-1.5">
            Side
            <select
              aria-label="Volume OI option side"
              value={side}
              onChange={(e) => setSide(e.target.value as VolumeSideFilter)}
              className={control}
            >
              <option value="all">Calls + Puts</option>
              <option value="call">Calls only</option>
              <option value="put">Puts only</option>
            </select>
          </label>

          <label className="flex items-center gap-1.5">
            Min Vol
            <select
              aria-label="Minimum volume filter"
              value={String(minVolume)}
              onChange={(e) => setMinVolume(Number(e.target.value))}
              className={control}
            >
              <option value="0">All (&ge; 0)</option>
              <option value="10">&ge; 10</option>
              <option value="50">&ge; 50</option>
              <option value="100">&ge; 100</option>
              <option value="500">&ge; 500</option>
            </select>
          </label>

          <label className="flex items-center gap-1.5">
            Min Vol/OI
            <select
              aria-label="Minimum Vol OI ratio filter"
              value={String(minVolOi)}
              onChange={(e) => setMinVolOi(Number(e.target.value))}
              className={control}
            >
              <option value="0">All</option>
              <option value="0.5">&ge; 0.5&times;</option>
              <option value="1">&ge; 1.0&times;</option>
              <option value="1.5">&ge; 1.5&times;</option>
              <option value="2">&ge; 2.0&times;</option>
            </select>
          </label>
        </div>

        <div
          className="flex gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1"
          role="group"
          aria-label="Volume chart grouping"
        >
          {(
            [
              ["strike", "By Strike"],
              ["expiry", "By Expiry"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={chartView === key}
              onClick={() => setChartView(key)}
              className={`rounded px-3 py-1 text-xs focus-visible:outline focus-visible:outline-cyan-400 cursor-pointer ${
                chartView === key
                  ? "bg-zinc-800 text-cyan-300"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Composed Chart */}
      <div className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {side !== "put" && <span className="text-emerald-400">● Call Volume</span>}
            {side !== "call" && <span className="text-rose-400">● Put Volume</span>}
            <span className="text-cyan-300">― Vol/OI Ratio (&times;)</span>
          </div>
          <span>
            {chartView === "strike"
              ? `${strikeChartData.length} active strikes · Spot ${fmtStrike(data.spot)}`
              : `${expiryChartData.length} expiries`}
          </span>
        </div>

        <div
          className="h-72 w-full min-w-0"
          role="img"
          aria-label={`Option volume and Vol/OI ratio ${chartView === "strike" ? "by strike" : "by expiry"}`}
        >
          {chartView === "strike" ? (
            strikeChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={strikeChartData}
                  margin={{ top: 18, right: 8, bottom: 4, left: 0 }}
                >
                  <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 5" />
                  <XAxis
                    dataKey="strike"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    tick={{ fill: "#a1a1aa", fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => compactInt(Number(v))}
                  />
                  <YAxis
                    yAxisId="vol"
                    width={46}
                    tick={{ fill: "#a1a1aa", fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => compactInt(Number(v))}
                  />
                  <YAxis
                    yAxisId="ratio"
                    orientation="right"
                    width={42}
                    tick={{ fill: "#67e8f9", fontSize: 10 }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `${Number(v).toFixed(1)}×`}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "#09090b",
                      border: "1px solid #3f3f46",
                      borderRadius: 8,
                      fontSize: 11,
                      maxWidth: 230,
                      whiteSpace: "normal",
                    }}
                    labelFormatter={(v) => `Strike ${fmtStrike(Number(v))}`}
                    formatter={(value: unknown, name: string) => {
                      const num = typeof value === "number" ? value : Number(value);
                      if (!Number.isFinite(num)) return ["—", name];
                      return name === "Vol/OI Ratio"
                        ? [`${num.toFixed(2)}×`, name]
                        : [num.toLocaleString(), name];
                    }}
                  />
                  {data.spot > 0 && (
                    <ReferenceLine
                      x={data.spot}
                      yAxisId="vol"
                      ifOverflow="extendDomain"
                      stroke="#22d3ee"
                      strokeDasharray="4 4"
                      label={{ value: "Spot", position: "top", fill: "#22d3ee", fontSize: 10 }}
                    />
                  )}
                  {side !== "put" && (
                    <Bar
                      yAxisId="vol"
                      dataKey="callVolume"
                      name="Call Volume"
                      stackId="volume"
                      fill="#34d399"
                      maxBarSize={14}
                      isAnimationActive={false}
                    />
                  )}
                  {side !== "call" && (
                    <Bar
                      yAxisId="vol"
                      dataKey="putVolume"
                      name="Put Volume"
                      stackId="volume"
                      fill="#fb7185"
                      maxBarSize={14}
                      isAnimationActive={false}
                    />
                  )}
                  <Line
                    yAxisId="ratio"
                    type="monotone"
                    dataKey="volOiRatio"
                    name="Vol/OI Ratio"
                    stroke="#22d3ee"
                    strokeWidth={2}
                    dot={{ r: 2.5, fill: "#22d3ee" }}
                    connectNulls
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <p className="flex h-full items-center justify-center text-center text-xs text-zinc-400">
                Tidak ada strike dengan coverage volume pada filter aktif.
              </p>
            )
          ) : expiryChartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={expiryChartData}
                margin={{ top: 18, right: 8, bottom: 4, left: 0 }}
              >
                <CartesianGrid vertical={false} stroke="#27272a" strokeDasharray="3 5" />
                <XAxis
                  dataKey="expiry"
                  tick={{ fill: "#a1a1aa", fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  yAxisId="vol"
                  width={46}
                  tick={{ fill: "#a1a1aa", fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => compactInt(Number(v))}
                />
                <YAxis
                  yAxisId="ratio"
                  orientation="right"
                  width={42}
                  tick={{ fill: "#67e8f9", fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${Number(v).toFixed(1)}×`}
                />
                <Tooltip
                  contentStyle={{
                    background: "#09090b",
                    border: "1px solid #3f3f46",
                    borderRadius: 8,
                    fontSize: 11,
                    maxWidth: 230,
                    whiteSpace: "normal",
                  }}
                  formatter={(value: unknown, name: string) => {
                    const num = typeof value === "number" ? value : Number(value);
                    if (!Number.isFinite(num)) return ["—", name];
                    return name === "Vol/OI Ratio"
                      ? [`${num.toFixed(2)}×`, name]
                      : [num.toLocaleString(), name];
                  }}
                />
                {side !== "put" && (
                  <Bar
                    yAxisId="vol"
                    dataKey="callVolume"
                    name="Call Volume"
                    stackId="expVol"
                    fill="#34d399"
                    maxBarSize={28}
                    isAnimationActive={false}
                  />
                )}
                {side !== "call" && (
                  <Bar
                    yAxisId="vol"
                    dataKey="putVolume"
                    name="Put Volume"
                    stackId="expVol"
                    fill="#fb7185"
                    maxBarSize={28}
                    isAnimationActive={false}
                  />
                )}
                <Line
                  yAxisId="ratio"
                  type="monotone"
                  dataKey="volOiRatio"
                  name="Vol/OI Ratio"
                  stroke="#22d3ee"
                  strokeWidth={2}
                  dot={{ r: 3, fill: "#22d3ee" }}
                  connectNulls
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <p className="flex h-full items-center justify-center text-center text-xs text-zinc-400">
              Tidak ada expiry dengan coverage volume pada filter aktif.
            </p>
          )}
        </div>
      </div>

      {/* Top Ranked Contracts by Vol/OI Ratio */}
      <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/40">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 p-4">
          <div>
            <h4 className="text-sm font-semibold text-zinc-100">
              Contract Turnover Ranking
            </h4>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              Menampilkan {visibleContracts.length} dari {sortedContracts.length} kontrak dengan data volume terfilter.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-zinc-400">Sort:</span>
            {(
              [
                ["volOiRatio", "Vol/OI"],
                ["volume", "Volume"],
                ["oi", "OI"],
                ["notionalProxy", "Notional"],
              ] as [VolumeSortKey, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sortKey === key}
                onClick={() => setSortKey(key)}
                className={`rounded border px-2 py-1 cursor-pointer ${
                  sortKey === key
                    ? "border-cyan-500/60 bg-cyan-500/15 text-cyan-300"
                    : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}

            {sortedContracts.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="ml-1 flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-zinc-200 hover:border-zinc-500 cursor-pointer"
              >
                <Download size={12} />
                CSV
              </button>
            )}
          </div>
        </div>

        {visibleContracts.length > 0 ? (
          <div className="overflow-x-auto" tabIndex={0} aria-label="Contract Vol/OI ranking table">
            <table className="w-full whitespace-nowrap text-right text-xs">
              <thead className="bg-zinc-950/70 text-zinc-400">
                <tr>
                  <th scope="col" className="px-3 py-2.5 text-left font-medium">
                    Contract
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Expiry
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Strike (% Spot)
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Volume
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    OI (date)
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Vol/OI
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    IV
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Notional proxy
                  </th>
                  {onOpenContract && (
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Desk
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {visibleContracts.map((row) => (
                  <tr
                    key={row.contractSymbol}
                    className="border-t border-zinc-800/80 text-zinc-200 hover:bg-zinc-800/30"
                  >
                    <td className="px-3 py-2 text-left">
                      <span
                        className={`mr-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          row.optionType === "call"
                            ? "bg-emerald-950/60 text-emerald-300"
                            : "bg-rose-950/60 text-rose-300"
                        }`}
                      >
                        {row.optionType === "call" ? "C" : "P"}
                      </span>
                      <span className="text-zinc-300">{row.contractSymbol}</span>
                    </td>
                    <td className="px-3 py-2 text-zinc-300">
                      {row.expiry}{" "}
                      <span className="text-zinc-500">({row.dte}d)</span>
                    </td>
                    <td className="px-3 py-2">
                      {fmtStrike(row.strike)}{" "}
                      <span className="text-zinc-400">
                        ({row.distPct >= 0 ? "+" : ""}
                        {row.distPct.toFixed(1)}%)
                      </span>
                    </td>
                    <td className="px-3 py-2 font-semibold text-zinc-100">
                      {row.volume.toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-zinc-300">
                      {row.oi.toLocaleString()}{" "}
                      {row.oiDate && (
                        <span className="text-[10px] text-zinc-500">· {row.oiDate}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-block rounded border px-2 py-0.5 font-semibold ${ratioBadgeClass(row.volOiRatio)}`}
                      >
                        {fmtRatio(row.volOiRatio)}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-zinc-300">{row.ivPct.toFixed(1)}%</td>
                    <td className="px-3 py-2 text-zinc-300">
                      ${Math.round(row.notionalProxy).toLocaleString()}
                    </td>
                    {onOpenContract && (
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() => onOpenContract(row.contractSymbol)}
                          className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-[11px] text-cyan-300 hover:border-cyan-500 hover:bg-cyan-950/30 cursor-pointer"
                        >
                          Inspect
                          <ArrowUpRight size={11} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-6 text-center text-xs text-zinc-400">
            Tidak ada kontrak yang memenuhi filter minimum volume / Vol/OI ratio saat ini.
          </p>
        )}
      </div>

      {/* Methodology & caveats */}
      <p className="text-[11px] leading-relaxed text-zinc-400">
        Sumber data: Alpaca Options API (<code>/v1beta1/options/bars</code> timeframe <code>1Day</code> untuk volume &amp; OI bertanggal per kontrak). Rasio Vol/OI tinggi menunjukkan perputaran harian relatif terhadap posisi terbuka, tetapi tidak membedakan buy/sell aggressor, sweep, atau pembukaan/penutupan posisi. OI dates:{" "}
        {report.oiDates.length ? report.oiDates.join(", ") : "unavailable"}.
      </p>
    </section>
  );
}

export default memo(VolumeOiAnalysis);

