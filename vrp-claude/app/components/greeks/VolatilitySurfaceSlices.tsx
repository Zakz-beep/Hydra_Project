"use client";

import { useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { evalSviIV } from "../../lib/svi";
import {
  coordFromStrike,
  formatSurfaceCoord,
  interpolateSmile,
  isSviModel,
  smileIV,
  strikeFromCoord,
  type SurfaceGrid,
  type SurfaceModel,
} from "../../lib/volatilitySurface";

const modelDisplayName = (model: SurfaceModel): string => {
  if (model === "ssvi") return "SSVI";
  if (model === "essvi") return "eSSVI";
  if (model === "raw_svi" || model === "svi") return "Raw SVI";
  return "Hermite";
};

const fmt = (value: number | null, suffix = "%") =>
  value === null || !Number.isFinite(value) ? "Unavailable" : `${value.toFixed(2)}${suffix}`;

const ivTickDecimals = (values: Array<number | null>): number => {
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (finite.length < 2) return 1;
  const span = Math.max(...finite) - Math.min(...finite);
  return span < 4 ? 1 : 0;
};
const axis = { fill: "#a1a1aa", fontSize: 10, fontFamily: "ui-monospace, monospace" };
const tip = {
  background: "#09090b",
  border: "1px solid #3f3f46",
  borderRadius: 8,
  fontSize: 11,
  maxWidth: 200,
  whiteSpace: "normal" as const,
};

export default function VolatilitySurfaceSlices({ grid, spot }: { grid: SurfaceGrid; spot: number }) {
  const [expiry, setExpiry] = useState("");
  const [sliceView, setSliceView] = useState<"smile" | "residuals">("smile");
  const selected = grid.smiles.find((s) => s.expiry === expiry) ?? grid.smiles[0];
  const isSvi = isSviModel(grid.modelUsed);
  const branchLabel = modelDisplayName(grid.modelUsed);
  const sviSlice = useMemo(
    () => (selected && grid.svi ? grid.svi.slices.find((s) => s.expiry === selected.expiry) ?? null : null),
    [grid.svi, selected],
  );
  const useSvi = Boolean(sviSlice && isSvi && sviSlice.status !== "fallback");

  const evalAtStrike = (
    smile: SurfaceGrid["smiles"][number],
    strike: number,
  ): number | null => {
    const sl = isSvi ? grid.svi?.slices.find((s) => s.expiry === smile.expiry) : null;
    if (sl && sl.status !== "fallback" && spot > 0 && strike > 0) {
      return evalSviIV(Math.log(strike / spot), sl.t, sl.params);
    }
    return smileIV(smile, strike);
  };

  const term = useMemo(
    () =>
      grid.smiles.map((s) => ({
        expiry: s.expiry,
        dte: s.dte,
        iv: evalAtStrike(s, spot),
      })),
    [grid.smiles, grid.svi, grid.modelUsed, spot],
  );

  const sliceData = useMemo(() => {
    if (!selected || spot <= 0) return [];
    const lowK = Math.max(1e-4, grid.xStrikes[0] ?? selected.points[0].strike);
    const highK = Math.max(lowK + 1e-4, grid.xStrikes.at(-1) ?? selected.points.at(-1)!.strike);
    const hermite = interpolateSmile(
      selected.points.map((p) => p.strike),
      selected.points.map((p) => p.iv),
    );

    const observed = selected.points
      .filter((p) => p.strike >= lowK && p.strike <= highK)
      .map((p) => {
        const x = coordFromStrike(p.strike, spot, grid.axisMode);
        const curve = useSvi && sviSlice ? evalSviIV(Math.log(p.strike / spot), sviSlice.t, sviSlice.params) : hermite(p.strike);
        return {
          x,
          strike: p.strike,
          observed: p.iv,
          curve,
          residual: curve !== null ? p.iv - curve : null,
        };
      });

    const lowX = coordFromStrike(lowK, spot, grid.axisMode);
    const highX = coordFromStrike(highK, spot, grid.axisMode);
    const smooth = Array.from({ length: 96 }, (_, i) => {
      const x = lowX + ((highX - lowX) * i) / 95;
      const kStrike = strikeFromCoord(x, spot, grid.axisMode);
      const curve =
        useSvi && sviSlice && kStrike > 0
          ? evalSviIV(Math.log(kStrike / spot), sviSlice.t, sviSlice.params)
          : hermite(kStrike);
      return {
        x,
        strike: kStrike,
        observed: null as number | null,
        curve,
        residual: null as number | null,
      };
    });

    return [...observed, ...smooth].sort((a, b) => a.x - b.x);
  }, [selected, grid.xStrikes, grid.axisMode, spot, useSvi, sviSlice]);

  const residualBars = useMemo(() => {
    if (!sviSlice || spot <= 0) return [];
    const lowK = grid.xStrikes[0] ?? 0;
    const highK = grid.xStrikes.at(-1) ?? Infinity;
    return sviSlice.points
      .filter((p) => p.strike >= lowK && p.strike <= highK)
      .map((p) => ({
        x: coordFromStrike(p.strike, spot, grid.axisMode),
        label: formatSurfaceCoord(coordFromStrike(p.strike, spot, grid.axisMode), grid.axisMode),
        strike: p.strike,
        residualPp: Number(p.residualPp.toFixed(3)),
        observedIv: p.observedIv,
        fittedIv: p.fittedIv,
      }));
  }, [sviSlice, grid.xStrikes, grid.axisMode, spot]);

  if (!selected) return null;

  const atm = evalAtStrike(selected, spot);
  const putWing = evalAtStrike(selected, spot * 0.95);
  const callWing = evalAtStrike(selected, spot * 1.05);
  const skew = putWing !== null && callWing !== null ? putWing - callWing : null;
  const front = term[0].iv;
  const back = term[term.length - 1].iv;
  const spread = term.length > 1 && front !== null && back !== null ? back - front : null;
  const atmX = coordFromStrike(spot, spot, grid.axisMode);

  const metrics = [
    {
      title: "Selected expiry ATM",
      value: fmt(atm),
      detail: `${selected.expiry} · ${useSvi ? `${branchLabel} fit` : "Interpolated"}`,
    },
    {
      title: "95% − 105% moneyness skew",
      value: fmt(skew, " pp"),
      detail: "Put-wing IV minus call-wing IV",
    },
    {
      title: "Back − front ATM",
      value: fmt(spread, " pp"),
      detail: term.length > 1 ? `${term[0].dte}D → ${term[term.length - 1].dte}D` : "Requires two expiries",
    },
  ];

  const xLabelFormatter = (v: number) => {
    const val = Number(v);
    const kStrike = strikeFromCoord(val, spot, grid.axisMode);
    if (grid.axisMode === "strike") return `K $${kStrike.toFixed(2)} (${((kStrike / spot) * 100).toFixed(1)}%)`;
    return `${formatSurfaceCoord(val, grid.axisMode)} · K $${kStrike.toFixed(2)}`;
  };
  const sliceDecimals = ivTickDecimals(sliceData.flatMap((d) => [d.curve, d.observed]));
  const termDecimals = ivTickDecimals(term.map((t) => t.iv));

  return (
    <div className="space-y-4 border-t border-zinc-800 pt-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {metrics.map((m) => (
          <div key={m.title} className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="text-[10px] font-mono uppercase tracking-wide text-zinc-400">{m.title}</p>
            <p className="mt-2 font-mono text-xl text-cyan-300">{m.value}</p>
            <p className="mt-1 text-xs text-zinc-400">{m.detail}</p>
          </div>
        ))}
      </div>

      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <section className="min-w-0 rounded-lg border border-zinc-800/80 bg-zinc-950/40 p-3">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-medium text-zinc-100">Expiry smile</h4>
              {useSvi && (
                <div className="flex rounded border border-zinc-800 bg-zinc-950 p-0.5 text-[10px] font-mono">
                  <button
                    type="button"
                    aria-pressed={sliceView === "smile"}
                    onClick={() => setSliceView("smile")}
                    className={`rounded px-2 py-0.5 ${
                      sliceView === "smile" ? "bg-cyan-950 text-cyan-300" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Curve
                  </button>
                  <button
                    type="button"
                    aria-pressed={sliceView === "residuals"}
                    onClick={() => setSliceView("residuals")}
                    className={`rounded px-2 py-0.5 ${
                      sliceView === "residuals" ? "bg-cyan-950 text-cyan-300" : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Residuals
                  </button>
                </div>
              )}
            </div>
            <select
              aria-label="Smile expiry"
              value={selected.expiry}
              onChange={(e) => setExpiry(e.target.value)}
              className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs font-mono text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400"
            >
              {grid.smiles.map((s) => (
                <option key={s.expiry} value={s.expiry}>
                  {s.expiry} · {s.dte}D
                </option>
              ))}
            </select>
          </div>

          <div className="h-56 overflow-hidden">
            {sliceView === "residuals" && useSvi ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={residualBars} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" vertical={false} strokeDasharray="3 4" />
                  <XAxis dataKey="label" tick={axis} interval="preserveStartEnd" />
                  <YAxis width={46} tick={axis} tickFormatter={(v) => `${Number(v).toFixed(1)}`} />
                  <Tooltip
                    contentStyle={tip}
                    formatter={(v: number) => [`${v >= 0 ? "+" : ""}${Number(v).toFixed(2)} pp`, "Obs − SVI"]}
                    labelFormatter={(_, payload) => {
                      const p = payload?.[0]?.payload;
                      return p ? `Strike $${p.strike.toFixed(2)} (Obs ${p.observedIv.toFixed(2)}% / SVI ${p.fittedIv.toFixed(2)}%)` : "";
                    }}
                  />
                  <ReferenceLine y={0} stroke="#52525b" />
                  <Bar dataKey="residualPp" name="Observed − SVI (pp)" isAnimationActive={false}>
                    {residualBars.map((entry, idx) => (
                      <Cell key={idx} fill={entry.residualPp >= 0 ? "#22d3ee" : "#fb7185"} />
                    ))}
                  </Bar>
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={sliceData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" vertical={false} strokeDasharray="3 4" />
                  <XAxis
                    dataKey="x"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    tick={axis}
                    tickFormatter={(v) => formatSurfaceCoord(Number(v), grid.axisMode)}
                  />
                  <YAxis
                    width={46}
                    tick={axis}
                    domain={["auto", "auto"]}
                    tickFormatter={(v) => `${Number(v).toFixed(sliceDecimals)}%`}
                  />
                  <Tooltip
                    contentStyle={tip}
                    labelFormatter={(v) => xLabelFormatter(Number(v))}
                    formatter={(v: number) => fmt(v)}
                  />
                  <ReferenceLine x={atmX} stroke="#71717a" strokeDasharray="3 3" />
                  <Line
                    name={useSvi ? `${branchLabel} fit IV` : "Interpolated IV"}
                    dataKey="curve"
                    stroke="#22d3ee"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Scatter
                    name="Observed IV (OI weighted)"
                    dataKey="observed"
                    fill="#fbbf24"
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>

          <p className="mt-2 text-xs text-zinc-400">
            {sliceView === "residuals" && useSvi ? (
              <span>Positive cyan bars: market IV above {branchLabel} curve; rose bars: market IV below {branchLabel} curve.</span>
            ) : (
              <>
                <span className="text-amber-300">● Observed IV</span> ·{" "}
                <span className="text-cyan-300">― {useSvi ? `${branchLabel} calibrated fit` : "Interpolated curve"}</span> · Dashed line: ATM (
                {formatSurfaceCoord(atmX, grid.axisMode)})
              </>
            )}
          </p>

          {useSvi && sviSlice && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-zinc-800 bg-zinc-950/70 px-2.5 py-2 font-mono text-[10px] text-zinc-300">
              <span>RMSE {sviSlice.rmseVolPp.toFixed(2)} pp</span>
              {sviSlice.ssviParams ? (
                <>
                  <span>θ {sviSlice.ssviParams.theta.toFixed(5)}</span>
                  <span>φ {sviSlice.ssviParams.phi.toFixed(2)}</span>
                  <span>ψ {sviSlice.ssviParams.psi.toFixed(4)}</span>
                  <span>ρ {sviSlice.ssviParams.rho.toFixed(3)}</span>
                </>
              ) : (
                <>
                  <span>ρ {sviSlice.params.rho.toFixed(3)}</span>
                  <span>b {sviSlice.params.b.toFixed(3)}</span>
                  <span>m {sviSlice.params.m >= 0 ? "+" : ""}{sviSlice.params.m.toFixed(3)}</span>
                  <span>σ {sviSlice.params.sigma.toFixed(3)}</span>
                </>
              )}
              <span className={sviSlice.butterflyFree ? "text-emerald-300" : "text-amber-300"}>
                {sviSlice.butterflyFree ? "Butterfly OK" : `g_min ${sviSlice.minDensityG.toFixed(3)}`}
              </span>
            </div>
          )}
        </section>

        <section className="min-w-0 rounded-lg border border-zinc-800/80 bg-zinc-950/40 p-3">
          <h4 className="mb-3 py-1 text-sm font-medium text-zinc-100">ATM term structure</h4>
          <div className="h-56 overflow-hidden">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={term} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#27272a" vertical={false} strokeDasharray="3 4" />
                <XAxis
                  dataKey="dte"
                  type="number"
                  domain={["dataMin", "dataMax"]}
                  tick={axis}
                  tickFormatter={(v) => `${v}D`}
                />
                <YAxis
                  width={46}
                  tick={axis}
                  domain={["auto", "auto"]}
                  tickFormatter={(v) => `${Number(v).toFixed(termDecimals)}%`}
                />
                <Tooltip
                  contentStyle={tip}
                  labelFormatter={(v) => `${v} days to expiry`}
                  formatter={(v: number) => fmt(v)}
                />
                <Line
                  name={isSvi ? `${branchLabel} ATM IV` : "ATM IV at spot"}
                  dataKey="iv"
                  stroke="#34d399"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-xs text-zinc-400">
            {isSvi
              ? `ATM implied volatility evaluated from calibrated ${branchLabel} slices at k = 0 across expiries.`
              : "ATM IV sampled at spot for each actual expiry. Missing coverage stays unavailable."}
          </p>
        </section>
      </div>

      <details className="min-w-0 max-w-full overflow-hidden text-xs text-zinc-400">
        <summary className="cursor-pointer py-2 focus-visible:outline focus-visible:outline-cyan-400">
          Read expiry values as a table
        </summary>
        <div className="max-h-56 overflow-auto" tabIndex={0} aria-label="Expiry IV values">
          <table className="w-full whitespace-nowrap text-right font-mono">
            <thead>
              <tr>
                {[
                  "Expiry",
                  "DTE",
                  "ATM (100%)",
                  "95% moneyness",
                  "105% moneyness",
                  ...(grid.modelUsed === "svi" ? ["SVI RMSE"] : []),
                ].map((t) => (
                  <th scope="col" className="p-2" key={t}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.smiles.map((s) => {
                const sl = grid.svi?.slices.find((item) => item.expiry === s.expiry);
                return (
                  <tr key={s.expiry} className="border-t border-zinc-800">
                    <td className="p-2">{s.expiry}</td>
                    <td className="p-2">{s.dte}</td>
                    <td className="p-2">{fmt(evalAtStrike(s, spot))}</td>
                    <td className="p-2">{fmt(evalAtStrike(s, spot * 0.95))}</td>
                    <td className="p-2">{fmt(evalAtStrike(s, spot * 1.05))}</td>
                    {grid.modelUsed === "svi" && (
                      <td className="p-2">{sl && sl.status !== "fallback" ? `${sl.rmseVolPp.toFixed(2)} pp` : "—"}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
