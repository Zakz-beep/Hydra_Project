"use client";

import { useMemo, useState } from "react";
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
  ReferenceLine,
  Legend,
} from "recharts";
import { ShieldAlert, ShieldCheck, Zap, ArrowUp, ArrowDown, Target } from "lucide-react";

interface StrikeProfileItem {
  strike: number;
  callGex: number;
  putGex: number;
  netGex: number;
  callOi: number;
  putOi: number;
}

interface GexWallProps {
  spot: number;
  gammaFlip: number | null;
  chainItems: Array<{
    strike: number;
    call_oi?: number;
    put_oi?: number;
    net_gex?: number;
    dte_bucket?: number;
  }>;
  ticker: string;
}

function fmtMoney(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `$${n.toFixed(2)}`;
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

export default function GexWallVisualizer({
  spot,
  gammaFlip,
  chainItems,
  ticker,
}: GexWallProps) {
  const [rangeFilter, setRangeFilter] = useState<number>(10); // default +/- 10%
  const [metricMode, setMetricMode] = useState<"gex" | "oi">("gex");

  // Aggregate strikes across DTE buckets
  const aggregatedStrikes = useMemo(() => {
    const map = new Map<number, StrikeProfileItem>();

    for (const item of chainItems) {
      const k = item.strike;
      if (!Number.isFinite(k) || k <= 0) continue;

      const existing = map.get(k) || {
        strike: k,
        callGex: 0,
        putGex: 0,
        netGex: 0,
        callOi: 0,
        putOi: 0,
      };

      const net = item.net_gex || 0;
      if (net >= 0) {
        existing.callGex += net;
      } else {
        existing.putGex += Math.abs(net); // positive value for separate bar
      }
      existing.netGex += net;
      existing.callOi += item.call_oi || 0;
      existing.putOi += item.put_oi || 0;

      map.set(k, existing);
    }

    return Array.from(map.values()).sort((a, b) => a.strike - b.strike);
  }, [chainItems]);

  // Identify Key Walls
  const keyLevels = useMemo(() => {
    let callWall: StrikeProfileItem | null = null;
    let putWall: StrikeProfileItem | null = null;
    let maxNetGexStrike: StrikeProfileItem | null = null;
    let minNetGexStrike: StrikeProfileItem | null = null;

    for (const item of aggregatedStrikes) {
      if (!callWall || item.callGex > callWall.callGex) {
        callWall = item;
      }
      if (!putWall || item.putGex > putWall.putGex) {
        putWall = item;
      }
      if (!maxNetGexStrike || item.netGex > maxNetGexStrike.netGex) {
        maxNetGexStrike = item;
      }
      if (!minNetGexStrike || item.netGex < minNetGexStrike.netGex) {
        minNetGexStrike = item;
      }
    }

    return {
      callWallStrike: callWall?.strike ?? (spot * 1.03),
      callWallValue: callWall?.callGex ?? 0,
      putWallStrike: putWall?.strike ?? (spot * 0.97),
      putWallValue: putWall?.putGex ?? 0,
      maxNetGexStrike: maxNetGexStrike?.strike ?? spot,
      minNetGexStrike: minNetGexStrike?.strike ?? spot,
    };
  }, [aggregatedStrikes, spot]);

  // Filter strikes within % of spot
  const chartData = useMemo(() => {
    if (rangeFilter === 0) return aggregatedStrikes;
    const maxDiff = spot * (rangeFilter / 100);
    return aggregatedStrikes.filter((item) => Math.abs(item.strike - spot) <= maxDiff);
  }, [aggregatedStrikes, spot, rangeFilter]);

  const callDistPct = ((keyLevels.callWallStrike - spot) / spot) * 100;
  const putDistPct = ((keyLevels.putWallStrike - spot) / spot) * 100;
  const flipDistPct = gammaFlip ? ((gammaFlip - spot) / spot) * 100 : null;

  return (
    <div className="space-y-4 font-mono">
      {/* ── Key Wall Level Cards ────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* Call Wall (Major Resistance) */}
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
              <ShieldAlert size={14} />
              Tembok Call (Call Wall)
            </span>
            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
              RESISTANCE
            </span>
          </div>
          <p className="mt-2 text-2xl font-black text-white">
            {fmtMoney(keyLevels.callWallStrike)}
          </p>
          <div className="mt-1 flex items-center justify-between text-xs text-zinc-400">
            <span>Call GEX: {fmtGex(keyLevels.callWallValue)}</span>
            <span className="text-emerald-400 font-semibold">
              {callDistPct >= 0 ? `+${callDistPct.toFixed(2)}%` : `${callDistPct.toFixed(2)}%`}
            </span>
          </div>
        </div>

        {/* Put Wall (Major Support) */}
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-rose-400">
              <ShieldCheck size={14} />
              Tembok Put (Put Wall)
            </span>
            <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
              SUPPORT
            </span>
          </div>
          <p className="mt-2 text-2xl font-black text-white">
            {fmtMoney(keyLevels.putWallStrike)}
          </p>
          <div className="mt-1 flex items-center justify-between text-xs text-zinc-400">
            <span>Put GEX: {fmtGex(keyLevels.putWallValue)}</span>
            <span className="text-rose-400 font-semibold">
              {putDistPct >= 0 ? `+${putDistPct.toFixed(2)}%` : `${putDistPct.toFixed(2)}%`}
            </span>
          </div>
        </div>

        {/* Gamma Flip Boundary */}
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan-400">
              <Zap size={14} />
              Batas Gamma Flip
            </span>
            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
              REGIME PIVOT
            </span>
          </div>
          <p className="mt-2 text-2xl font-black text-white">
            {gammaFlip ? fmtMoney(gammaFlip) : "None Modeled"}
          </p>
          <div className="mt-1 flex items-center justify-between text-xs text-zinc-400">
            <span>Regime Threshold</span>
            {flipDistPct !== null && (
              <span className="text-cyan-400 font-semibold">
                {flipDistPct >= 0 ? `+${flipDistPct.toFixed(2)}%` : `${flipDistPct.toFixed(2)}%`}
              </span>
            )}
          </div>
        </div>

        {/* Current Spot Price Pin */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-300">
              <Target size={14} className="text-amber-400" />
              Spot Price ({ticker})
            </span>
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300">
              ATM PIN
            </span>
          </div>
          <p className="mt-2 text-2xl font-black text-amber-300">
            {fmtMoney(spot)}
          </p>
          <div className="mt-1 flex items-center justify-between text-xs text-zinc-400">
            <span>Rentang Range: ±{rangeFilter}%</span>
            <span>{chartData.length} Strikes</span>
          </div>
        </div>
      </div>

      {/* ── Main Tembok GEX Chart Profile ────────────────────────────── */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 pb-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
              Profil Tembok GEX &amp; Distribusi Strike ({ticker})
            </h3>
            <p className="text-[11px] text-zinc-400">
              Hijau = Call GEX (Resistensi Market Maker) · Merah = Put GEX (Support Bawah) · Garis Kuning = Net GEX
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Metric Mode */}
            <div className="flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
              <button
                type="button"
                onClick={() => setMetricMode("gex")}
                className={`rounded px-2.5 py-1 text-xs cursor-pointer ${
                  metricMode === "gex"
                    ? "bg-zinc-800 text-cyan-300 font-bold"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                GEX ($)
              </button>
              <button
                type="button"
                onClick={() => setMetricMode("oi")}
                className={`rounded px-2.5 py-1 text-xs cursor-pointer ${
                  metricMode === "oi"
                    ? "bg-zinc-800 text-cyan-300 font-bold"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Open Interest (OI)
              </button>
            </div>

            {/* Range Filters */}
            <div className="flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
              {[
                [5, "±5%"],
                [10, "±10%"],
                [15, "±15%"],
                [0, "All"],
              ].map(([pct, label]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setRangeFilter(Number(pct))}
                  className={`rounded px-2 py-1 text-xs cursor-pointer ${
                    rangeFilter === pct
                      ? "bg-zinc-800 text-cyan-300 font-bold"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Visual GEX Profile Chart */}
        <div className="h-[360px] w-full min-w-0">
          {chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-zinc-500">
              Tidak ada strike yang memenuhi kriteria filter.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={chartData}
                margin={{ top: 20, right: 20, left: 10, bottom: 5 }}
              >
                <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="strike"
                  tick={{ fill: "#a1a1aa", fontSize: 10, fontFamily: "monospace" }}
                  tickFormatter={(v) => `$${v}`}
                />
                <YAxis
                  tick={{ fill: "#a1a1aa", fontSize: 10, fontFamily: "monospace" }}
                  tickFormatter={(v) => (metricMode === "gex" ? fmtGex(v) : v.toLocaleString())}
                  width={75}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#09090b",
                    borderColor: "#3f3f46",
                    fontSize: "11px",
                    fontFamily: "monospace",
                    borderRadius: "8px",
                  }}
                  formatter={(val: number, name: string) => [
                    metricMode === "gex" ? fmtGex(val) : val.toLocaleString(),
                    name,
                  ]}
                  labelFormatter={(lbl) => `Strike $${lbl}`}
                />
                <Legend wrapperStyle={{ fontSize: "11px", fontFamily: "monospace" }} />

                <ReferenceLine y={0} stroke="#52525b" />
                <ReferenceLine
                  x={spot}
                  stroke="#fbbf24"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  label={{
                    value: `SPOT $${spot.toFixed(2)}`,
                    fill: "#fbbf24",
                    fontSize: 10,
                    position: "top",
                  }}
                />
                <ReferenceLine
                  x={keyLevels.callWallStrike}
                  stroke="#34d399"
                  strokeWidth={2}
                  strokeDasharray="3 3"
                  label={{
                    value: `CALL WALL $${keyLevels.callWallStrike.toFixed(2)}`,
                    fill: "#34d399",
                    fontSize: 10,
                    position: "insideTopRight",
                  }}
                />
                <ReferenceLine
                  x={keyLevels.putWallStrike}
                  stroke="#fb7185"
                  strokeWidth={2}
                  strokeDasharray="3 3"
                  label={{
                    value: `PUT WALL $${keyLevels.putWallStrike.toFixed(2)}`,
                    fill: "#fb7185",
                    fontSize: 10,
                    position: "insideTopLeft",
                  }}
                />
                {gammaFlip && (
                  <ReferenceLine
                    x={gammaFlip}
                    stroke="#22d3ee"
                    strokeWidth={1.5}
                    strokeDasharray="2 2"
                    label={{
                      value: `FLIP $${gammaFlip.toFixed(2)}`,
                      fill: "#22d3ee",
                      fontSize: 10,
                      position: "bottom",
                    }}
                  />
                )}

                {metricMode === "gex" ? (
                  <>
                    <Bar
                      dataKey="callGex"
                      name="Call GEX (Wall)"
                      fill="#10b981"
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="putGex"
                      name="Put GEX (Wall)"
                      fill="#ef4444"
                      isAnimationActive={false}
                    />
                    <Line
                      dataKey="netGex"
                      name="Net GEX Curve"
                      stroke="#facc15"
                      strokeWidth={2}
                      dot={false}
                      type="monotone"
                      isAnimationActive={false}
                    />
                  </>
                ) : (
                  <>
                    <Bar
                      dataKey="callOi"
                      name="Call OI"
                      fill="#06b6d4"
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="putOi"
                      name="Put OI"
                      fill="#f43f5e"
                      isAnimationActive={false}
                    />
                  </>
                )}
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Market Making Microstructure Explanations */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-zinc-800/80 pt-3 text-[11px] text-zinc-400">
          <div className="flex items-start gap-2">
            <span className="rounded bg-emerald-500/20 p-1 text-emerald-400">
              <ArrowUp size={12} />
            </span>
            <div>
              <strong className="text-zinc-200">Perilaku di Tembok Call (Call Wall):</strong>
              <p className="mt-0.5">
                Market maker berada dalam posisi Long Call Gamma tinggi. Ketika harga spot mendekati strike ini, dealer menjual underlying untuk hedging delta, menciptakan efek resistensi yang kuat (meredam kenaikan).
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <span className="rounded bg-rose-500/20 p-1 text-rose-400">
              <ArrowDown size={12} />
            </span>
            <div>
              <strong className="text-zinc-200">Perilaku di Tembok Put (Put Wall):</strong>
              <p className="mt-0.5">
                Konsentrasi Put Gamma tertinggi. Saat harga spot anjlok mendekati Put Wall, dealer membeli underlying untuk menutup delta short, bertindak sebagai lantai support institusional.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

