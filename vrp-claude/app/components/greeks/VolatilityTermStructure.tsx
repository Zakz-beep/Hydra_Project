"use client";

import { memo, useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Compass, Layers3, Orbit, Pause, Play, RotateCcw, Sparkles } from "lucide-react";
import {
  buildVolatilitySurface,
  normalizeSviBranch,
  type SurfaceAxisMode,
  type SurfaceModel,
  type SurfaceOptions,
  type SurfaceSide,
  type VolatilitySurfaceInput,
} from "../../lib/volatilitySurface";
import SviBranchComparison from "./SviBranchComparison";
import {
  SURFACE_CAMERA_PRESETS,
  type SurfaceCameraPreset,
  type SurfacePalette,
  type SurfaceRotationMode,
} from "./VolatilitySurfacePlot";
import VolatilitySurfaceSlices from "./VolatilitySurfaceSlices";

const Plot = dynamic(() => import("./VolatilitySurfacePlot"), {
  ssr: false,
  loading: () => (
    <div role="status" className="flex h-full items-center justify-center text-sm text-zinc-400">
      Loading surface renderer…
    </div>
  ),
});

const field =
  "mt-1 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400";
const pillGroup = "flex flex-wrap gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1";
const pillBtn = (active: boolean, tone: "cyan" | "emerald" = "cyan") =>
  `rounded px-2.5 py-1.5 text-[11px] font-mono transition-colors focus-visible:outline focus-visible:outline-cyan-400 ${
    active
      ? tone === "emerald"
        ? "bg-emerald-950/70 text-emerald-300 ring-1 ring-emerald-700/60"
        : "bg-zinc-800 text-cyan-300"
      : "text-zinc-400 hover:text-zinc-100"
  }`;

const defaultOptions: SurfaceOptions = {
  side: "otm",
  minOI: 10,
  rangePct: 15,
  quality: "smooth",
};

interface VolatilityTermStructureProps {
  data: VolatilitySurfaceInput;
  scopeKey?: string;
  axisMode?: SurfaceAxisMode;
  onAxisModeChange?: (mode: SurfaceAxisMode) => void;
  model?: SurfaceModel;
  onModelChange?: (model: SurfaceModel) => void;
}

function VolatilityTermStructure({
  data,
  axisMode: controlledAxis,
  onAxisModeChange,
  model: controlledModel,
  onModelChange,
}: VolatilityTermStructureProps) {
  const [options, setOptions] = useState(defaultOptions);
  const [localModel, setLocalModel] = useState<SurfaceModel>("raw_svi");
  const [localAxis, setLocalAxis] = useState<SurfaceAxisMode>("moneyness");
  const [mode, setMode] = useState<"surface" | "heatmap">("surface");
  const [reset, setReset] = useState(0);
  const [cameraPreset, setCameraPreset] = useState<SurfaceCameraPreset>("isometric");
  const [presetNonce, setPresetNonce] = useState(0);
  const [rotationMode, setRotationMode] = useState<SurfaceRotationMode>("orbit");
  const [autoRotate, setAutoRotate] = useState(false);
  const [showContours, setShowContours] = useState(true);
  const [showObserved, setShowObserved] = useState(true);
  const [palette, setPalette] = useState<SurfacePalette>("oceanic");
  const [plotError, setPlotError] = useState<string | null>(null);

  const activeModel = controlledModel ?? localModel;
  const activeBranch = normalizeSviBranch(activeModel);
  const activeAxis = controlledAxis ?? localAxis;

  const modelBadge =
    activeBranch === "ssvi"
      ? "SSVI"
      : activeBranch === "essvi"
        ? "eSSVI"
        : activeBranch === "raw_svi"
          ? "Raw SVI"
          : "Cubic Hermite";

  const setModel = (next: SurfaceModel) => {
    setLocalModel(next);
    onModelChange?.(next);
    setPlotError(null);
  };

  const setAxisMode = (next: SurfaceAxisMode) => {
    setLocalAxis(next);
    onAxisModeChange?.(next);
    setPlotError(null);
  };

  const onError = useCallback((error: Error) => setPlotError(error.message || "Renderer unavailable"), []);
  const handleUserInteract = useCallback(() => setAutoRotate(false), []);

  const grid = useMemo(
    () =>
      buildVolatilitySurface(data, {
        ...options,
        model: activeModel,
        axisMode: activeAxis,
      }),
    [data, options, activeModel, activeAxis],
  );

  const update = (patch: Partial<SurfaceOptions>) => {
    setOptions((current) => ({ ...current, ...patch }));
    setPlotError(null);
  };
  const changeMode = (value: typeof mode) => {
    setMode(value);
    if (value === "heatmap") setAutoRotate(false);
    setPlotError(null);
  };

  const selectPreset = (preset: SurfaceCameraPreset) => {
    setAutoRotate(false);
    setCameraPreset(preset);
    setPresetNonce((n) => n + 1);
  };

  const resetView = () => {
    setAutoRotate(false);
    setCameraPreset("isometric");
    setReset((value) => value + 1);
  };

  const svi = grid.svi;

  return (
    <section
      aria-label="Volatility term structure analysis"
      className="min-w-0 space-y-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="mb-2 flex flex-wrap items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-cyan-400">
            <Layers3 size={14} />
            <span>Volatility lab</span>
            <span className="rounded border border-cyan-800/70 bg-cyan-950/50 px-1.5 py-0.5 text-[9px] text-cyan-200">
              {modelBadge}
            </span>
          </p>
          <h3 className="text-base font-semibold text-zinc-100">3D Volatility Term Structure</h3>
          <p className="mt-1 text-xs text-zinc-400">
            {activeBranch === "ssvi"
              ? "Gatheral-Jacquier Power-Law SSVI anchored to monotone ATM variance θ(T) with global (ρ, η, γ)."
              : activeBranch === "essvi"
                ? "Hendriks-Martini Extended SSVI allowing per-expiry skew ρ(T) & ψ(T) under strict calendar constraints."
                : activeBranch === "raw_svi"
                  ? "Gatheral Raw SVI calibration per expiry with total-variance w(k, T) term interpolation."
                  : "Actual expiries. Continuous shape-preserving cubic Hermite view of the smile."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className={pillGroup} role="group" aria-label="Surface volatility model">
            {(
              [
                ["raw_svi", "Raw SVI", "cyan"],
                ["ssvi", "SSVI", "emerald"],
                ["essvi", "eSSVI", "emerald"],
                ["interpolated", "Hermite", "cyan"],
              ] as const
            ).map(([key, label, tone]) => {
              const pressed = key === "raw_svi" ? activeBranch === "raw_svi" : activeModel === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setModel(key)}
                  aria-pressed={pressed}
                  className={pillBtn(pressed, tone)}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className={pillGroup} role="group" aria-label="Surface horizontal axis">
            {(
              [
                ["moneyness", "Moneyness %"],
                ["log_moneyness", "ln(K/S)"],
                ["strike", "Strike $"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setAxisMode(key)}
                aria-pressed={activeAxis === key}
                className={pillBtn(activeAxis === key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={pillGroup}>
            {(["surface", "heatmap"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => changeMode(value)}
                aria-pressed={mode === value}
                className={pillBtn(mode === value)}
              >
                {value === "surface" ? "3D surface" : "Heatmap"}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={resetView}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-500 hover:text-white focus-visible:outline focus-visible:outline-cyan-400"
          >
            <RotateCcw size={13} />
            Reset view
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <label className="text-xs text-zinc-400">
          Options used
          <select
            aria-label="Surface option side"
            className={field}
            value={options.side}
            onChange={(e) => update({ side: e.target.value as SurfaceSide })}
          >
            <option value="otm">OTM puts + calls</option>
            <option value="all">All · OI weighted</option>
            <option value="call">Calls only</option>
            <option value="put">Puts only</option>
          </select>
        </label>
        <label className="text-xs text-zinc-400">
          Strike range
          <select
            aria-label="Surface strike range"
            className={field}
            value={options.rangePct}
            onChange={(e) => update({ rangePct: Number(e.target.value) })}
          >
            {[5, 10, 15, 30].map((n) => (
              <option key={n} value={n}>
                ±{n}% of spot
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-zinc-400">
          Minimum open interest
          <select
            aria-label="Surface minimum OI"
            className={field}
            value={options.minOI}
            onChange={(e) => update({ minOI: Number(e.target.value) })}
          >
            {[0, 10, 100, 500].map((n) => (
              <option key={n} value={n}>
                {n === 0 ? "Include zero OI" : `${n}+ contracts`}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-zinc-400">
          Rendering
          <select
            aria-label="Surface rendering quality"
            className={field}
            value={options.quality}
            onChange={(e) => update({ quality: e.target.value as SurfaceOptions["quality"] })}
          >
            <option value="smooth">Smooth</option>
            <option value="fast">Lightweight</option>
          </select>
        </label>
      </div>

      {!grid.reason && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/60 px-3 py-2 text-[11px] font-mono">
          {mode === "surface" ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-500">
                <Compass size={12} className="text-cyan-400" /> View
              </span>
              <div className="flex flex-wrap gap-1" role="group" aria-label="Surface camera preset">
                {(Object.keys(SURFACE_CAMERA_PRESETS) as SurfaceCameraPreset[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => selectPreset(key)}
                    aria-pressed={cameraPreset === key}
                    className={`rounded px-2 py-1 text-[11px] transition-colors ${
                      cameraPreset === key
                        ? "bg-cyan-950/70 text-cyan-200 ring-1 ring-cyan-800/70"
                        : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                    }`}
                  >
                    {SURFACE_CAMERA_PRESETS[key].label}
                  </button>
                ))}
              </div>

              <span className="hidden h-4 w-px bg-zinc-800 sm:inline-block" />

              <div className="flex items-center gap-1" role="group" aria-label="Surface rotation mode">
                <Orbit size={12} className="mr-0.5 text-zinc-500" />
                {(
                  [
                    ["turntable", "Turntable"],
                    ["orbit", "Free orbit"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setRotationMode(key)}
                    aria-pressed={rotationMode === key}
                    className={`rounded px-2 py-1 text-[11px] ${
                      rotationMode === key
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                aria-pressed={autoRotate}
                onClick={() => setAutoRotate((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] transition-colors ${
                  autoRotate
                    ? "border-cyan-700 bg-cyan-950/70 text-cyan-200"
                    : "border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700"
                }`}
              >
                {autoRotate ? <Pause size={11} /> : <Play size={11} />}
                {autoRotate ? "Pause spin" : "Auto spin"}
              </button>
            </div>
          ) : (
            <span className="text-zinc-400">2D IV Heatmap · drag to inspect local cluster</span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {mode === "surface" && (
              <>
                <button
                  type="button"
                  aria-pressed={showContours}
                  onClick={() => setShowContours((v) => !v)}
                  className={`rounded border px-2 py-1 text-[11px] ${
                    showContours
                      ? "border-cyan-800/70 bg-cyan-950/50 text-cyan-200"
                      : "border-zinc-800 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Contours
                </button>
                <button
                  type="button"
                  aria-pressed={showObserved}
                  onClick={() => setShowObserved((v) => !v)}
                  className={`rounded border px-2 py-1 text-[11px] ${
                    showObserved
                      ? "border-amber-700/60 bg-amber-950/40 text-amber-200"
                      : "border-zinc-800 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Observed pts ({grid.observedPoints.length})
                </button>
              </>
            )}

            <label className="flex items-center gap-1.5 text-zinc-400">
              <Sparkles size={11} className="text-cyan-400" />
              <select
                aria-label="Surface color palette"
                value={palette}
                onChange={(e) => setPalette(e.target.value as SurfacePalette)}
                className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400"
              >
                <option value="oceanic">Oceanic</option>
                <option value="viridis">Viridis</option>
                <option value="plasma">Plasma</option>
                <option value="thermal">Thermal</option>
              </select>
            </label>
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-between gap-2 text-[11px] font-mono text-zinc-400">
        <span>
          {grid.smiles.length} actual expiries · {grid.observed.toLocaleString()} observed strike/expiry points
          {grid.excludedExpiries > 0 ? ` · ${grid.excludedExpiries} sparse expiries excluded` : ""}
        </span>
        <span>
          {mode === "surface"
            ? `${rotationMode === "turntable" ? "Turntable rotate" : "Free orbit"} · pinch/scroll to zoom`
            : "Drag to zoom · double-click to reset"}
        </span>
      </div>

      {grid.reason ? (
        <div role="status" className="rounded-lg border border-amber-800/50 bg-amber-950/10 p-6 text-sm text-amber-200">
          {grid.reason}
        </div>
      ) : plotError ? (
        <div role="alert" className="rounded-lg border border-amber-800/50 p-6 text-sm text-amber-200">
          The 3D renderer is unavailable.{" "}
          <button type="button" className="underline" onClick={() => changeMode("heatmap")}>
            Open the 2D heatmap
          </button>
          <p className="mt-2 text-xs">{plotError}</p>
        </div>
      ) : (
        <div
          className="h-80 min-w-0 rounded-lg border border-zinc-800/80 bg-[radial-gradient(ellipse_at_center,rgba(14,116,144,0.10),rgba(9,9,11,0.85))] sm:h-[460px]"
          data-testid="volatility-plot"
          role="img"
          aria-label={`Volatility ${mode}. ${grid.smiles.length} actual expiries. Detailed expiry values are available below.`}
        >
          <Plot
            grid={grid}
            ticker={data.ticker}
            mode={mode}
            reset={reset}
            cameraPreset={cameraPreset}
            presetNonce={presetNonce}
            rotationMode={rotationMode}
            autoRotate={autoRotate}
            showContours={showContours}
            showObserved={showObserved}
            palette={palette}
            onUserInteract={handleUserInteract}
            onError={onError}
          />
        </div>
      )}

      {svi && !grid.reason && (
        <div className="min-w-0 space-y-3 overflow-hidden rounded-lg border border-zinc-800/80 bg-zinc-950/50 p-3">
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4" aria-label="SVI calibration diagnostics">
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="text-[10px] font-mono uppercase tracking-wide text-zinc-500">{modelBadge} Fit RMSE</p>
              <p className="mt-1 font-mono text-base font-semibold text-cyan-300">
                {svi.avgRmsePp !== null ? `${svi.avgRmsePp.toFixed(2)} pp` : "—"}
              </p>
              <p className="mt-0.5 font-mono text-[10px] text-zinc-400">
                Worst slice: {svi.maxRmsePp !== null ? `${svi.maxRmsePp.toFixed(2)} pp` : "—"}
              </p>
            </div>
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="text-[10px] font-mono uppercase tracking-wide text-zinc-500">Slices Calibrated</p>
              <p className="mt-1 font-mono text-base font-semibold text-zinc-100">
                {svi.calibratedCount} / {svi.totalSlices}
              </p>
              <p className="mt-0.5 font-mono text-[10px] text-zinc-400">
                {svi.branch === "ssvi" && svi.ssviGlobal
                  ? `ρ ${svi.ssviGlobal.rho.toFixed(3)} · η ${svi.ssviGlobal.eta.toFixed(2)} · γ ${svi.ssviGlobal.gamma.toFixed(2)}`
                  : svi.branch === "essvi"
                    ? `${svi.totalSlices * 3} params · per-tenor (θ, ψ, ρ)`
                    : `${svi.underdeterminedCount > 0 ? `${svi.underdeterminedCount} sparse · ` : ""}${svi.fallbackCount > 0 ? `${svi.fallbackCount} fallback` : "Full 5-param Raw SVI"}`}
              </p>
            </div>
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="text-[10px] font-mono uppercase tracking-wide text-zinc-500">Butterfly Arbitrage</p>
              <p
                className={`mt-1 font-mono text-base font-semibold ${
                  svi.butterflyFreeCount === svi.totalSlices - svi.fallbackCount
                    ? "text-emerald-300"
                    : "text-amber-300"
                }`}
              >
                {svi.butterflyFreeCount} / {svi.totalSlices - svi.fallbackCount} free
              </p>
              <p className="mt-0.5 font-mono text-[10px] text-zinc-400">
                {svi.branch === "ssvi" && svi.ssviTheorems
                  ? `max θφ(1+|ρ|)=${svi.ssviTheorems.maxThetaPhi.toFixed(2)} < 4`
                  : "Gatheral g(k) ≥ 0 & Lee slope < 2"}
              </p>
            </div>
            <div className="rounded border border-zinc-800/80 bg-zinc-900/50 p-2.5">
              <p className="text-[10px] font-mono uppercase tracking-wide text-zinc-500">Calendar Monotonicity</p>
              <p
                className={`mt-1 font-mono text-base font-semibold ${
                  svi.calendarFree ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {svi.calendarFree ? "No crossings" : `${svi.calendarCrossings} crossings`}
              </p>
              <p className="mt-0.5 font-mono text-[10px] text-zinc-400">
                {svi.calendarFree
                  ? svi.branch === "essvi" && svi.essviTheorems
                    ? `Wing slopes ${svi.essviTheorems.wingMonotonicityOk ? "monotone" : "checked"} · ∂w/∂T ≥ 0`
                    : "Total variance ∂w/∂T ≥ 0"
                  : `${svi.violatingPairs.length} pair(s) · gap ${(svi.worstCalendarGap * 1e4).toFixed(2)}e-4`}
              </p>
            </div>
          </div>

          <details className="min-w-0 max-w-full overflow-hidden text-xs text-zinc-400">
            <summary className="cursor-pointer py-1 font-mono text-[11px] text-zinc-300 focus-visible:outline focus-visible:outline-cyan-400">
              {modelBadge} calibrated parameters per expiry ({svi.slices.length} slices)
            </summary>
            <div className="mt-2 max-h-56 overflow-x-auto" tabIndex={0}>
              <table className="w-full whitespace-nowrap text-right font-mono text-[11px]">
                <thead className="text-zinc-500">
                  <tr>
                    {(svi.branch === "raw_svi"
                      ? ["Expiry", "DTE", "Status", "a", "b", "ρ", "m", "σ", "ATM IV", "RMSE", "Lee", "Min g(k)"]
                      : ["Expiry", "DTE", "Status", "θ", "φ", "ψ", "ρ", "m_eq", "ATM IV", "RMSE", "Lee", "Min g(k)"]
                    ).map((col) => (
                      <th scope="col" className="p-1.5 font-normal" key={col}>
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {svi.slices.map((s) => (
                    <tr key={s.expiry} className="border-t border-zinc-800/80 text-zinc-300">
                      <td className="p-1.5 text-left">{s.expiry}</td>
                      <td className="p-1.5">{s.dte}</td>
                      <td className="p-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            s.status === "calibrated"
                              ? "bg-emerald-950/60 text-emerald-300"
                              : s.status === "underdetermined"
                                ? "bg-amber-950/60 text-amber-300"
                                : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                      {svi.branch === "raw_svi" || !s.ssviParams ? (
                        <>
                          <td className="p-1.5">{s.params.a.toFixed(5)}</td>
                          <td className="p-1.5">{s.params.b.toFixed(4)}</td>
                          <td className="p-1.5">{s.params.rho.toFixed(3)}</td>
                          <td className="p-1.5">{s.params.m.toFixed(3)}</td>
                          <td className="p-1.5">{s.params.sigma.toFixed(3)}</td>
                        </>
                      ) : (
                        <>
                          <td className="p-1.5">{s.ssviParams.theta.toFixed(5)}</td>
                          <td className="p-1.5">{s.ssviParams.phi.toFixed(2)}</td>
                          <td className="p-1.5">{s.ssviParams.psi.toFixed(4)}</td>
                          <td className="p-1.5">{s.ssviParams.rho.toFixed(3)}</td>
                          <td className="p-1.5">{s.params.m.toFixed(3)}</td>
                        </>
                      )}
                      <td className="p-1.5 text-cyan-300">{s.atmVolPct.toFixed(2)}%</td>
                      <td className="p-1.5">{s.rmseVolPp.toFixed(2)} pp</td>
                      <td className="p-1.5">{s.leeSlope.toFixed(3)}</td>
                      <td className={`p-1.5 ${s.butterflyFree ? "text-emerald-300" : "text-amber-300"}`}>
                        {s.minDensityG.toFixed(3)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}

      <p className="text-xs leading-relaxed text-zinc-400">
        {activeBranch
          ? `${modelBadge} fitted in log-moneyness k = ln(K/S), then evaluated across total variance w(k, T) across expiries.`
          : "Smooth cubic Hermite interpolation between observed IVs; no extrapolation beyond shared strike coverage."}
        {grid.xStrikes.length > 0 && (
          <>
            {" "}
            Range:{" "}
            <span className="font-mono text-zinc-200">
              ${grid.xStrikes[0].toFixed(2)}–${grid.xStrikes.at(-1)!.toFixed(2)}
            </span>{" "}
            ({((grid.xStrikes[0] / data.spot) * 100).toFixed(1)}%–
            {((grid.xStrikes.at(-1)! / data.spot) * 100).toFixed(1)}% spot).
          </>
        )}{" "}
        {options.side === "otm" && "OTM uses puts below spot and calls above spot."}{" "}
        {activeBranch
          ? "Static no-arbitrage metrics (g(k), calendar w) are diagnostic only."
          : "Interpolated values are visual estimates, not additional quotes or an arbitrage-free calibration."}
      </p>

      <VolatilitySurfaceSlices grid={grid} spot={data.spot} />

      <SviBranchComparison
        smiles={grid.smiles}
        spot={data.spot}
        rangePct={options.rangePct}
        axisMode={activeAxis}
        activeModel={activeModel}
        onSelectModel={(branch) => setModel(branch)}
      />
    </section>
  );
}

// The API returns the same immutable snapshot with fresh cache metadata every
// 15 seconds. Redraw only when the snapshot or surface axis/model controls change.
export default memo(
  VolatilityTermStructure,
  (a, b) =>
    a.scopeKey === b.scopeKey &&
    a.axisMode === b.axisMode &&
    a.model === b.model &&
    a.data.ticker === b.data.ticker &&
    a.data.timestamp === b.data.timestamp &&
    a.data.spot === b.data.spot &&
    a.data.data_source === b.data.data_source,
);
