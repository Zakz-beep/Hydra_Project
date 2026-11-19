"use client";

import { memo, useMemo, useState } from "react";
import { GitCompareArrows } from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { evalSviIV, type SviBranch } from "../../lib/svi";
import {
  buildSviBranchComparison,
  coordFromStrike,
  formatSurfaceCoord,
  normalizeSviBranch,
  strikeFromCoord,
  type ExpirySmile,
  type SurfaceAxisMode,
  type SurfaceModel,
} from "../../lib/volatilitySurface";

interface SviBranchComparisonProps {
  smiles: ExpirySmile[];
  spot: number;
  rangePct: number;
  axisMode: SurfaceAxisMode;
  activeModel: SurfaceModel;
  onSelectModel: (branch: SviBranch) => void;
}

const BRANCH_META: Record<
  SviBranch,
  { name: string; tag: string; color: string; strokeDash?: string; borderActive: string; bgActive: string; badge: string }
> = {
  raw_svi: {
    name: "Raw SVI",
    tag: "5N params · Per-expiry",
    color: "#22d3ee",
    borderActive: "border-cyan-500/70",
    bgActive: "bg-cyan-950/25",
    badge: "bg-cyan-950/80 text-cyan-200 border-cyan-700/70",
  },
  ssvi: {
    name: "SSVI",
    tag: "N+3 params · Power-law",
    color: "#34d399",
    strokeDash: "5 4",
    borderActive: "border-emerald-500/70",
    bgActive: "bg-emerald-950/25",
    badge: "bg-emerald-950/80 text-emerald-200 border-emerald-700/70",
  },
  essvi: {
    name: "eSSVI",
    tag: "3N params · Tenor-adaptive",
    color: "#a78bfa",
    borderActive: "border-violet-500/70",
    bgActive: "bg-violet-950/25",
    badge: "bg-violet-950/80 text-violet-200 border-violet-700/70",
  },
};

const BRANCH_ORDER: SviBranch[] = ["raw_svi", "ssvi", "essvi"];

const axisStyle = { fill: "#a1a1aa", fontSize: 10, fontFamily: "ui-monospace, monospace" };
const tipStyle = {
  background: "#09090b",
  border: "1px solid #3f3f46",
  borderRadius: 8,
  fontSize: 11,
  maxWidth: 205,
  whiteSpace: "normal" as const,
};

function adaptiveIvDecimals(values: Array<number | null | undefined>): number {
  const finite = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (finite.length < 2) return 1;
  return Math.max(...finite) - Math.min(...finite) < 4 ? 1 : 0;
}

function SviBranchComparison({
  smiles,
  spot,
  rangePct,
  axisMode,
  activeModel,
  onSelectModel,
}: SviBranchComparisonProps) {
  const [selectedExpiry, setSelectedExpiry] = useState("");
  const [chartTab, setChartTab] = useState<"overlay" | "residuals" | "term">("overlay");

  const comparison = useMemo(
    () => buildSviBranchComparison(smiles, spot, rangePct),
    [smiles, spot, rangePct],
  );

  const selectedSmile = smiles.find((s) => s.expiry === selectedExpiry) ?? smiles[0];
  const activeBranch = normalizeSviBranch(activeModel);

  const overlayData = useMemo(() => {
    if (!comparison || !selectedSmile || !(spot > 0)) return [];
    const lowRange = Math.max(spot * (1 - rangePct / 100), selectedSmile.points[0]?.strike ?? spot * 0.85);
    const highRange = Math.min(
      spot * (1 + rangePct / 100),
      selectedSmile.points.at(-1)?.strike ?? spot * 1.15,
    );
    if (lowRange >= highRange) return [];

    const rawSlice = comparison.branches.raw_svi.slices.find((s) => s.expiry === selectedSmile.expiry);
    const ssviSlice = comparison.branches.ssvi.slices.find((s) => s.expiry === selectedSmile.expiry);
    const essviSlice = comparison.branches.essvi.slices.find((s) => s.expiry === selectedSmile.expiry);

    const evalBranchAtK = (slice: typeof rawSlice, k: number) =>
      slice && slice.status !== "fallback" ? evalSviIV(k, slice.t, slice.params) : null;

    const observed = selectedSmile.points
      .filter((p) => p.strike >= lowRange && p.strike <= highRange)
      .map((p) => {
        const k = Math.log(p.strike / spot);
        return {
          x: coordFromStrike(p.strike, spot, axisMode),
          strike: p.strike,
          observed: p.iv,
          raw_svi: evalBranchAtK(rawSlice, k),
          ssvi: evalBranchAtK(ssviSlice, k),
          essvi: evalBranchAtK(essviSlice, k),
        };
      });

    const lowX = coordFromStrike(lowRange, spot, axisMode);
    const highX = coordFromStrike(highRange, spot, axisMode);
    const curves = Array.from({ length: 72 }, (_, i) => {
      const x = lowX + ((highX - lowX) * i) / 71;
      const strike = strikeFromCoord(x, spot, axisMode);
      const k = Math.log(Math.max(strike, 1e-4) / spot);
      return {
        x,
        strike,
        observed: null as number | null,
        raw_svi: evalBranchAtK(rawSlice, k),
        ssvi: evalBranchAtK(ssviSlice, k),
        essvi: evalBranchAtK(essviSlice, k),
      };
    });

    return [...observed, ...curves].sort((a, b) => a.x - b.x);
  }, [comparison, selectedSmile, spot, rangePct, axisMode]);

  const residualBars = useMemo(() => {
    if (!comparison || !selectedSmile || !(spot > 0)) return [];
    const lowRange = spot * (1 - rangePct / 100);
    const highRange = spot * (1 + rangePct / 100);
    const rawSlice = comparison.branches.raw_svi.slices.find((s) => s.expiry === selectedSmile.expiry);
    const ssviSlice = comparison.branches.ssvi.slices.find((s) => s.expiry === selectedSmile.expiry);
    const essviSlice = comparison.branches.essvi.slices.find((s) => s.expiry === selectedSmile.expiry);

    return selectedSmile.points
      .filter((p) => p.strike >= lowRange && p.strike <= highRange)
      .map((p) => {
        const k = Math.log(p.strike / spot);
        const rFit = rawSlice && rawSlice.status !== "fallback" ? evalSviIV(k, rawSlice.t, rawSlice.params) : null;
        const sFit = ssviSlice && ssviSlice.status !== "fallback" ? evalSviIV(k, ssviSlice.t, ssviSlice.params) : null;
        const eFit = essviSlice && essviSlice.status !== "fallback" ? evalSviIV(k, essviSlice.t, essviSlice.params) : null;
        return {
          label: formatSurfaceCoord(coordFromStrike(p.strike, spot, axisMode), axisMode),
          strike: p.strike,
          observed: p.iv,
          rawErr: rFit !== null ? Number((rFit - p.iv).toFixed(3)) : null,
          ssviErr: sFit !== null ? Number((sFit - p.iv).toFixed(3)) : null,
          essviErr: eFit !== null ? Number((eFit - p.iv).toFixed(3)) : null,
        };
      });
  }, [comparison, selectedSmile, spot, rangePct, axisMode]);

  const termCompareData = useMemo(() => {
    if (!comparison) return [];
    return comparison.branches.raw_svi.slices.map((rawSlice) => {
      const ssviSlice = comparison.branches.ssvi.slices.find((s) => s.expiry === rawSlice.expiry);
      const essviSlice = comparison.branches.essvi.slices.find((s) => s.expiry === rawSlice.expiry);
      return {
        expiry: rawSlice.expiry,
        dte: rawSlice.dte,
        dteLabel: `${rawSlice.dte}D`,
        rawRmse: rawSlice.status !== "fallback" ? Number(rawSlice.rmseVolPp.toFixed(3)) : null,
        ssviRmse: ssviSlice && ssviSlice.status !== "fallback" ? Number(ssviSlice.rmseVolPp.toFixed(3)) : null,
        essviRmse: essviSlice && essviSlice.status !== "fallback" ? Number(essviSlice.rmseVolPp.toFixed(3)) : null,
        rawRho: rawSlice.status !== "fallback" ? Number(rawSlice.params.rho.toFixed(3)) : null,
        ssviRho: ssviSlice && ssviSlice.status !== "fallback" ? Number(ssviSlice.params.rho.toFixed(3)) : null,
        essviRho: essviSlice && essviSlice.status !== "fallback" ? Number(essviSlice.params.rho.toFixed(3)) : null,
      };
    });
  }, [comparison]);

  if (!comparison || smiles.length < 2) return null;

  const atmX = coordFromStrike(spot, spot, axisMode);
  const overlayDecimals = adaptiveIvDecimals(
    overlayData.flatMap((d) => [d.observed, d.raw_svi, d.ssvi, d.essvi]),
  );

  return (
    <section
      aria-label="SVI branch comparison"
      className="min-w-0 max-w-full space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/55 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="mb-1.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-violet-300">
            <GitCompareArrows size={13} />
            <span>Model benchmark · 3 SVI branches</span>
          </p>
          <h4 className="text-sm font-semibold text-zinc-100">
            Raw SVI vs SSVI vs eSSVI Side-by-Side Comparison
          </h4>
          <p className="mt-1 text-xs text-zinc-400">
            Compares flexibility (fit RMSE), parameter parsimony, and static butterfly / calendar arbitrage guarantees. Click any card to view it in the 3D surface.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
          {comparison.lowestRmseBranch && (
            <span className="rounded border border-cyan-800/70 bg-cyan-950/40 px-2 py-1 text-cyan-200">
              Tightest fit: {BRANCH_META[comparison.lowestRmseBranch].name}
            </span>
          )}
          {comparison.bestArbFreeBranch && (
            <span className="rounded border border-emerald-800/70 bg-emerald-950/40 px-2 py-1 text-emerald-200">
              Best arb-free: {BRANCH_META[comparison.bestArbFreeBranch].name}
            </span>
          )}
        </div>
      </div>

      {/* 3 Branch Scorecard Cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {BRANCH_ORDER.map((branch) => {
          const b = comparison.branches[branch];
          const meta = BRANCH_META[branch];
          const isActive = activeBranch === branch;
          const bflyClean = b.butterflyFreeCount === b.fitSliceCount;
          return (
            <button
              key={branch}
              type="button"
              onClick={() => onSelectModel(branch)}
              aria-pressed={isActive}
              className={`group flex flex-col justify-between rounded-lg border p-3 text-left transition-colors focus-visible:outline focus-visible:outline-cyan-400 ${
                isActive
                  ? `${meta.borderActive} ${meta.bgActive}`
                  : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-700"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span className="font-mono text-xs font-semibold text-zinc-100">{meta.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isActive && (
                      <span className={`rounded border px-1.5 py-0.5 font-mono text-[9px] ${meta.badge}`}>
                        Active
                      </span>
                    )}
                    <span className="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[9px] text-zinc-400">
                      {b.paramCount} params
                    </span>
                  </div>
                </div>

                <p className="mt-1 font-mono text-[10px] text-zinc-400">{meta.tag}</p>

                <div className="mt-3 grid grid-cols-3 gap-2 border-t border-zinc-800/80 pt-2.5 font-mono">
                  <div>
                    <p className="text-[9px] uppercase text-zinc-500">Avg RMSE</p>
                    <p className="mt-0.5 text-sm font-semibold text-zinc-100">
                      {b.avgRmsePp !== null ? `${b.avgRmsePp.toFixed(2)}pp` : "—"}
                    </p>
                    <p className="text-[9px] text-zinc-500">
                      Max {b.maxRmsePp !== null ? `${b.maxRmsePp.toFixed(2)}` : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9px] uppercase text-zinc-500">Butterfly</p>
                    <p className={`mt-0.5 text-sm font-semibold ${bflyClean ? "text-emerald-300" : "text-amber-300"}`}>
                      {b.butterflyFreeCount}/{b.fitSliceCount}
                    </p>
                    <p className="text-[9px] text-zinc-500">g(k) ≥ 0</p>
                  </div>
                  <div>
                    <p className="text-[9px] uppercase text-zinc-500">Calendar</p>
                    <p className={`mt-0.5 text-sm font-semibold ${b.calendarFree ? "text-emerald-300" : "text-rose-300"}`}>
                      {b.calendarFree ? "Free" : `${b.calendarCrossings} cross`}
                    </p>
                    <p className="text-[9px] text-zinc-500">∂w/∂T ≥ 0</p>
                  </div>
                </div>
              </div>

              <div className="mt-2.5 border-t border-zinc-800/60 pt-2 font-mono text-[10px] text-zinc-400">
                {branch === "raw_svi" && "Per-slice (a, b, ρ, m, σ) · highest local freedom, uncoupled across T"}
                {branch === "ssvi" &&
                  `Global ρ ${comparison.ssviGlobal.rho.toFixed(3)} · η ${comparison.ssviGlobal.eta.toFixed(2)} · γ ${comparison.ssviGlobal.gamma.toFixed(2)}`}
                {branch === "essvi" &&
                  `Per-tenor (θ, ψ, ρ) · wing slopes ${comparison.essviTheorems.wingMonotonicityOk ? "monotone" : "adjusted"}`}
              </div>
            </button>
          );
        })}
      </div>

      {/* Comparison Charts Toolbar & Views */}
      <div className="min-w-0 rounded-lg border border-zinc-800/80 bg-zinc-900/40 p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1 rounded border border-zinc-800 bg-zinc-950 p-0.5 font-mono text-[10px]" role="tablist" aria-label="SVI comparison chart view">
            {(
              [
                ["overlay", "Smile Overlay"],
                ["residuals", "Residual Diff"],
                ["term", "Tenor ρ & RMSE"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={chartTab === key}
                onClick={() => setChartTab(key)}
                className={`rounded px-2.5 py-1 transition-colors ${
                  chartTab === key ? "bg-zinc-800 text-cyan-200" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {chartTab !== "term" && selectedSmile && (
            <select
              aria-label="Comparison expiry"
              value={selectedSmile.expiry}
              onChange={(e) => setSelectedExpiry(e.target.value)}
              className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400"
            >
              {smiles.map((s) => (
                <option key={s.expiry} value={s.expiry}>
                  {s.expiry} · {s.dte}D
                </option>
              ))}
            </select>
          )}
        </div>

        {chartTab === "overlay" && (
          <div className="min-w-0">
            <div className="h-64 min-w-0 overflow-hidden">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={overlayData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" vertical={false} strokeDasharray="3 4" />
                  <XAxis
                    dataKey="x"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    tick={axisStyle}
                    tickFormatter={(v) => formatSurfaceCoord(Number(v), axisMode)}
                  />
                  <YAxis
                    width={46}
                    tick={axisStyle}
                    domain={["auto", "auto"]}
                    tickFormatter={(v) => `${Number(v).toFixed(overlayDecimals)}%`}
                  />
                  <Tooltip
                    contentStyle={tipStyle}
                    labelFormatter={(v) => {
                      const val = Number(v);
                      const kStrike = strikeFromCoord(val, spot, axisMode);
                      return `${formatSurfaceCoord(val, axisMode)} · K $${kStrike.toFixed(2)}`;
                    }}
                    formatter={(v: number) => `${Number(v).toFixed(2)}%`}
                  />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                  <ReferenceLine x={atmX} stroke="#71717a" strokeDasharray="3 3" />
                  <Line
                    name="Raw SVI"
                    dataKey="raw_svi"
                    stroke={BRANCH_META.raw_svi.color}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    name="SSVI"
                    dataKey="ssvi"
                    stroke={BRANCH_META.ssvi.color}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    name="eSSVI"
                    dataKey="essvi"
                    stroke={BRANCH_META.essvi.color}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Scatter name="Observed IV" dataKey="observed" fill="#fbbf24" isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 font-mono text-[10px] text-zinc-400">
              {selectedSmile?.expiry} ({selectedSmile?.dte}D) · Overlay of calibrated smiles on shared{" "}
              {axisMode === "moneyness" ? "Moneyness %" : axisMode === "log_moneyness" ? "ln(K/S)" : "Strike $"} axis.
            </p>
          </div>
        )}

        {chartTab === "residuals" && (
          <div className="min-w-0">
            <div className="h-64 min-w-0 overflow-hidden">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={residualBars} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" vertical={false} strokeDasharray="3 4" />
                  <XAxis dataKey="label" tick={axisStyle} interval="preserveStartEnd" />
                  <YAxis width={46} tick={axisStyle} tickFormatter={(v) => `${Number(v).toFixed(1)}`} />
                  <Tooltip
                    contentStyle={tipStyle}
                    formatter={(v: number) => `${v >= 0 ? "+" : ""}${Number(v).toFixed(2)} pp`}
                    labelFormatter={(_, payload) => {
                      const p = payload?.[0]?.payload;
                      return p ? `Strike $${p.strike.toFixed(2)} · Market IV ${p.observed.toFixed(2)}%` : "";
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                  <ReferenceLine y={0} stroke="#52525b" />
                  <Bar name="Raw SVI − Obs (pp)" dataKey="rawErr" fill={BRANCH_META.raw_svi.color} isAnimationActive={false} />
                  <Bar name="SSVI − Obs (pp)" dataKey="ssviErr" fill={BRANCH_META.ssvi.color} isAnimationActive={false} />
                  <Bar name="eSSVI − Obs (pp)" dataKey="essviErr" fill={BRANCH_META.essvi.color} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 font-mono text-[10px] text-zinc-400">
              Model minus market IV (percentage points) per strike for {selectedSmile?.expiry} · closer to 0 indicates tighter fit.
            </p>
          </div>
        )}

        {chartTab === "term" && (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <div className="min-w-0">
              <p className="mb-1.5 font-mono text-[11px] text-zinc-300">Fit RMSE Across Expiries (pp)</p>
              <div className="h-56 min-w-0 overflow-hidden">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={termCompareData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="#27272a" vertical={false} strokeDasharray="3 4" />
                    <XAxis dataKey="dteLabel" tick={axisStyle} />
                    <YAxis width={44} tick={axisStyle} tickFormatter={(v) => `${Number(v).toFixed(2)}`} />
                    <Tooltip contentStyle={tipStyle} formatter={(v: number) => `${Number(v).toFixed(3)} pp`} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Line name="Raw SVI" dataKey="rawRmse" stroke={BRANCH_META.raw_svi.color} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                    <Line name="SSVI" dataKey="ssviRmse" stroke={BRANCH_META.ssvi.color} strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3 }} isAnimationActive={false} />
                    <Line name="eSSVI" dataKey="essviRmse" stroke={BRANCH_META.essvi.color} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="min-w-0">
              <p className="mb-1.5 font-mono text-[11px] text-zinc-300">Skew Correlation ρ(T) by Tenor</p>
              <div className="h-56 min-w-0 overflow-hidden">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={termCompareData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="#27272a" vertical={false} strokeDasharray="3 4" />
                    <XAxis dataKey="dteLabel" tick={axisStyle} />
                    <YAxis width={44} tick={axisStyle} domain={[-1, 1]} tickFormatter={(v) => Number(v).toFixed(2)} />
                    <Tooltip contentStyle={tipStyle} formatter={(v: number) => Number(v).toFixed(3)} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <ReferenceLine y={0} stroke="#3f3f46" strokeDasharray="3 3" />
                    <Line name="Raw SVI ρ" dataKey="rawRho" stroke={BRANCH_META.raw_svi.color} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                    <Line name="SSVI global ρ" dataKey="ssviRho" stroke={BRANCH_META.ssvi.color} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                    <Line name="eSSVI ρ_t" dataKey="essviRho" stroke={BRANCH_META.essvi.color} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Collapsible Full Cross-Branch Parameter Matrix */}
      <details className="min-w-0 max-w-full overflow-hidden text-xs text-zinc-400">
        <summary className="cursor-pointer py-1 font-mono text-[11px] text-zinc-300 focus-visible:outline focus-visible:outline-cyan-400">
          Per-expiry cross-branch comparison matrix ({smiles.length} expiries)
        </summary>
        <div className="mt-2 max-h-64 overflow-x-auto" tabIndex={0}>
          <table className="w-full whitespace-nowrap text-right font-mono text-[11px]">
            <thead className="text-zinc-500">
              <tr>
                {[
                  "Expiry",
                  "DTE",
                  "Raw RMSE",
                  "Raw ρ",
                  "SSVI RMSE",
                  "SSVI θ",
                  "SSVI φ",
                  "eSSVI RMSE",
                  "eSSVI ρ_t",
                  "eSSVI ψ_t",
                  "Min g(k) (R / S / E)",
                ].map((h) => (
                  <th scope="col" key={h} className="p-1.5 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {comparison.branches.raw_svi.slices.map((raw) => {
                const ssvi = comparison.branches.ssvi.slices.find((s) => s.expiry === raw.expiry);
                const essvi = comparison.branches.essvi.slices.find((s) => s.expiry === raw.expiry);
                return (
                  <tr key={raw.expiry} className="border-t border-zinc-800/80 text-zinc-300">
                    <td className="p-1.5 text-left">{raw.expiry}</td>
                    <td className="p-1.5">{raw.dte}</td>
                    <td className="p-1.5 text-cyan-300">{raw.rmseVolPp.toFixed(2)} pp</td>
                    <td className="p-1.5">{raw.params.rho.toFixed(3)}</td>
                    <td className="p-1.5 text-emerald-300">{ssvi ? `${ssvi.rmseVolPp.toFixed(2)} pp` : "—"}</td>
                    <td className="p-1.5">{ssvi?.ssviParams ? ssvi.ssviParams.theta.toFixed(5) : "—"}</td>
                    <td className="p-1.5">{ssvi?.ssviParams ? ssvi.ssviParams.phi.toFixed(2) : "—"}</td>
                    <td className="p-1.5 text-violet-300">{essvi ? `${essvi.rmseVolPp.toFixed(2)} pp` : "—"}</td>
                    <td className="p-1.5">{essvi?.ssviParams ? essvi.ssviParams.rho.toFixed(3) : "—"}</td>
                    <td className="p-1.5">{essvi?.ssviParams ? essvi.ssviParams.psi.toFixed(4) : "—"}</td>
                    <td className="p-1.5">
                      {raw.minDensityG.toFixed(2)} / {ssvi ? ssvi.minDensityG.toFixed(2) : "—"} /{" "}
                      {essvi ? essvi.minDensityG.toFixed(2) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

export default memo(SviBranchComparison);

