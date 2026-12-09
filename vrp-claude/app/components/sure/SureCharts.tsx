'use client';

import React from 'react';
import {
  Area,
  AreaChart,
  Brush,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { REGIME_STYLES, SureTimeseriesRow } from '@/app/lib/sure';

const axisProps = {
  stroke: '#64748b',
  fontSize: 10,
  tickLine: false,
  axisLine: false,
};

const shortDate = (d: unknown) => {
  const s = String(d || '');
  return s.length >= 10 ? s.slice(2, 10) : s;
};

export function RegimeExposureChart({
  data,
  blendLabel,
}: {
  data: SureTimeseriesRow[];
  blendLabel: string;
}) {
  return (
    <div className="h-[340px] w-full" role="img" aria-label="SPX Close and SURE Core-Satellite Target Exposure">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 10, right: 12, bottom: 4, left: 0 }}>
          <defs>
            <linearGradient id="sureWeightFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#22d3ee" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#1e293b" strokeDasharray="3 5" />
          <XAxis {...axisProps} dataKey="date" minTickGap={55} tickFormatter={shortDate} />
          <YAxis
            {...axisProps}
            yAxisId="spx"
            domain={['auto', 'auto']}
            width={56}
            tickFormatter={(v) => `${Math.round(Number(v))}`}
          />
          <YAxis
            {...axisProps}
            yAxisId="pct"
            orientation="right"
            domain={[0, 140]}
            width={44}
            tickFormatter={(v) => `${v}%`}
          />
          <Tooltip
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as SureTimeseriesRow | undefined;
              if (!active || !p) return null;
              const meta = REGIME_STYLES[p.regime_id] || REGIME_STYLES[1];
              return (
                <div className="bg-[#0b0e14]/95 border border-slate-700 rounded-md p-2.5 text-[11px] font-mono shadow-xl space-y-1">
                  <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-1">
                    <span className="text-zinc-200 font-bold">{p.date}</span>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${meta.badgeClass}`}>
                      {meta.code}: {meta.name}
                      {p.regime_id === 2 && p.break_dir !== 'NONE' ? ` (${p.break_dir})` : ''}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-slate-300">
                    <span>SPX Close:</span>
                    <span className="text-right font-bold text-zinc-100">{p.spx.toLocaleString()}</span>
                    <span>SURE {blendLabel}:</span>
                    <span className="text-right font-bold text-cyan-400">{p.w_sure_pct.toFixed(1)}%</span>
                    <span>BOCPD Core:</span>
                    <span className="text-right text-emerald-400">{p.w_bocpd_pct.toFixed(1)}%</span>
                    <span>RL 5S Sat:</span>
                    <span className="text-right text-indigo-300">{p.w_rl_pct.toFixed(1)}%</span>
                    <span>BOCPD cp5d:</span>
                    <span className="text-right text-amber-400">{(p.cp5d * 100).toFixed(1)}%</span>
                  </div>
                </div>
              );
            }}
          />
          <ReferenceLine yAxisId="pct" y={100} stroke="#334155" strokeDasharray="4 4" />
          <Area
            yAxisId="pct"
            type="stepAfter"
            dataKey="w_sure_pct"
            name={`SURE ${blendLabel} (%)`}
            stroke="#22d3ee"
            strokeWidth={1.6}
            fill="url(#sureWeightFill)"
            isAnimationActive={false}
          />
          <Line
            yAxisId="spx"
            type="linear"
            dataKey="spx"
            name="SPX Close"
            stroke="#f8fafc"
            strokeWidth={1.7}
            dot={false}
            isAnimationActive={false}
          />
          <Brush
            dataKey="date"
            height={22}
            stroke="#334155"
            fill="#0b0e14"
            travellerWidth={8}
            tickFormatter={shortDate}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function VolatilityGaugeChart({ data }: { data: SureTimeseriesRow[] }) {
  return (
    <div className="h-[260px] w-full" role="img" aria-label="HAR-RV VIX, BOCPD Vol, Realized Vol, and VIX">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -6 }}>
          <CartesianGrid stroke="#1e293b" strokeDasharray="3 5" />
          <XAxis {...axisProps} dataKey="date" minTickGap={55} tickFormatter={shortDate} />
          <YAxis {...axisProps} width={44} domain={['auto', 'auto']} tickFormatter={(v) => `${v}%`} />
          <Tooltip
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as SureTimeseriesRow | undefined;
              if (!active || !p) return null;
              return (
                <div className="bg-[#0b0e14]/95 border border-slate-700 rounded-md p-2.5 text-[11px] font-mono shadow-xl space-y-1">
                  <div className="text-zinc-200 font-bold border-b border-slate-800 pb-1">{p.date}</div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                    <span className="text-slate-400">VIX Close:</span>
                    <span className="text-right text-amber-300 font-semibold">{p.vix != null ? `${p.vix.toFixed(2)}%` : '—'}</span>
                    <span className="text-slate-400">HAR-RV Forecast:</span>
                    <span className="text-right text-cyan-400 font-semibold">{p.har_vol_pct.toFixed(2)}%</span>
                    <span className="text-slate-400">BOCPD Vol:</span>
                    <span className="text-right text-emerald-400 font-semibold">{p.bocpd_vol_pct.toFixed(2)}%</span>
                    <span className="text-slate-400">Realized Vol:</span>
                    <span className="text-right text-slate-200">{p.rv_pct.toFixed(2)}%</span>
                  </div>
                </div>
              );
            }}
          />
          <Line type="linear" dataKey="vix" name="VIX (%)" stroke="#fbbf24" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="har_vol_pct" name="HAR-RV (+VIX)" stroke="#22d3ee" strokeWidth={1.8} dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="bocpd_vol_pct" name="BOCPD Vol" stroke="#34d399" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="rv_pct" name="Realized Vol" stroke="#94a3b8" strokeWidth={1} strokeOpacity={0.7} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function HmmProbChart({ data }: { data: SureTimeseriesRow[] }) {
  const rows = React.useMemo(
    () =>
      data.map((d) => {
        const low = Number((d.hmm_p0 * 100).toFixed(1));
        const mid = Number(Math.min(100 - low, d.hmm_p1 * 100).toFixed(1));
        const high = Number(Math.max(0, 100 - low - mid).toFixed(1));
        return {
          date: d.date,
          low,
          mid,
          high,
          cp5d: Number((d.cp5d * 100).toFixed(1)),
        };
      }),
    [data]
  );

  return (
    <div className="h-[260px] w-full" role="img" aria-label="Causal HMM State Probabilities and BOCPD Changepoint">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -6 }}>
          <CartesianGrid stroke="#1e293b" strokeDasharray="3 5" />
          <XAxis {...axisProps} dataKey="date" minTickGap={55} tickFormatter={shortDate} />
          <YAxis {...axisProps} width={44} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} />
          <Tooltip
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload;
              if (!active || !p) return null;
              return (
                <div className="bg-[#0b0e14]/95 border border-slate-700 rounded-md p-2.5 text-[11px] font-mono shadow-xl space-y-1">
                  <div className="text-zinc-200 font-bold border-b border-slate-800 pb-1">{p.date}</div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                    <span className="text-emerald-400">HMM LowVol:</span>
                    <span className="text-right">{p.low}%</span>
                    <span className="text-cyan-400">HMM MidVol:</span>
                    <span className="text-right">{p.mid}%</span>
                    <span className="text-rose-400">HMM HighVol:</span>
                    <span className="text-right">{p.high}%</span>
                    <span className="text-amber-300">BOCPD cp5d:</span>
                    <span className="text-right font-bold">{p.cp5d}%</span>
                  </div>
                </div>
              );
            }}
          />
          <ReferenceLine y={30} stroke="#f59e0b" strokeDasharray="3 3" />
          <Area type="monotone" dataKey="low" stackId="hmm" stroke="#10b981" fill="#10b981" fillOpacity={0.35} isAnimationActive={false} />
          <Area type="monotone" dataKey="mid" stackId="hmm" stroke="#06b6d4" fill="#06b6d4" fillOpacity={0.35} isAnimationActive={false} />
          <Area type="monotone" dataKey="high" stackId="hmm" stroke="#f43f5e" fill="#f43f5e" fillOpacity={0.45} isAnimationActive={false} />
          <Line type="linear" dataKey="cp5d" stroke="#fbbf24" strokeWidth={1.6} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function EquityCurveChart({
  data,
  blendLabel,
}: {
  data: SureTimeseriesRow[];
  blendLabel: string;
}) {
  return (
    <div className="h-[320px] w-full" role="img" aria-label="Walk-Forward Strategy Cumulative Equity Comparison">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 12, bottom: 4, left: 0 }}>
          <CartesianGrid stroke="#1e293b" strokeDasharray="3 5" />
          <XAxis {...axisProps} dataKey="date" minTickGap={55} tickFormatter={shortDate} />
          <YAxis {...axisProps} width={52} domain={['auto', 'auto']} tickFormatter={(v) => `${Number(v).toFixed(0)}`} />
          <Tooltip
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as SureTimeseriesRow | undefined;
              if (!active || !p) return null;
              return (
                <div className="bg-[#0b0e14]/95 border border-slate-700 rounded-md p-2.5 text-[11px] font-mono shadow-xl space-y-1">
                  <div className="text-zinc-200 font-bold border-b border-slate-800 pb-1">{p.date} (Base 100)</div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                    <span className="text-cyan-400">SURE {blendLabel}:</span>
                    <span className="text-right font-bold">{p.eq_sure.toFixed(2)}</span>
                    <span className="text-emerald-400">BOCPD Core:</span>
                    <span className="text-right">{p.eq_bocpd.toFixed(2)}</span>
                    <span className="text-indigo-300">RL 5-Seed:</span>
                    <span className="text-right">{p.eq_rl.toFixed(2)}</span>
                    <span className="text-amber-300">Optimal HMM:</span>
                    <span className="text-right">{p.eq_hmm.toFixed(2)}</span>
                    <span className="text-slate-300">SPX B&amp;H 1.0x:</span>
                    <span className="text-right">{p.eq_spx.toFixed(2)}</span>
                  </div>
                </div>
              );
            }}
          />
          <ReferenceLine y={100} stroke="#334155" strokeDasharray="4 4" />
          <Line type="linear" dataKey="eq_sure" name={`SURE ${blendLabel}`} stroke="#22d3ee" strokeWidth={2.2} dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="eq_bocpd" name="BOCPD Core" stroke="#34d399" strokeWidth={1.6} dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="eq_rl" name="RL 5-Seed" stroke="#818cf8" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="eq_hmm" name="Optimal HMM" stroke="#fbbf24" strokeWidth={1.3} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="eq_spx" name="SPX Buy & Hold" stroke="#94a3b8" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Brush dataKey="date" height={22} stroke="#334155" fill="#0b0e14" travellerWidth={8} tickFormatter={shortDate} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DrawdownChart({
  data,
  blendLabel,
}: {
  data: SureTimeseriesRow[];
  blendLabel: string;
}) {
  return (
    <div className="h-[240px] w-full" role="img" aria-label="Walk-Forward Drawdown Comparison">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -4 }}>
          <CartesianGrid stroke="#1e293b" strokeDasharray="3 5" />
          <XAxis {...axisProps} dataKey="date" minTickGap={55} tickFormatter={shortDate} />
          <YAxis {...axisProps} width={48} domain={['auto', 0]} tickFormatter={(v) => `${Number(v).toFixed(0)}%`} />
          <Tooltip
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as SureTimeseriesRow | undefined;
              if (!active || !p) return null;
              return (
                <div className="bg-[#0b0e14]/95 border border-slate-700 rounded-md p-2.5 text-[11px] font-mono shadow-xl space-y-1">
                  <div className="text-zinc-200 font-bold border-b border-slate-800 pb-1">{p.date} Drawdown</div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                    <span className="text-cyan-400">SURE {blendLabel}:</span>
                    <span className="text-right font-bold">{p.dd_sure.toFixed(2)}%</span>
                    <span className="text-emerald-400">BOCPD Core:</span>
                    <span className="text-right">{p.dd_bocpd.toFixed(2)}%</span>
                    <span className="text-rose-400">SPX Buy &amp; Hold:</span>
                    <span className="text-right">{p.dd_spx.toFixed(2)}%</span>
                  </div>
                </div>
              );
            }}
          />
          <ReferenceLine y={0} stroke="#334155" />
          <Area type="linear" dataKey="dd_spx" name="SPX B&H DD" stroke="#f43f5e" fill="#f43f5e" fillOpacity={0.14} strokeWidth={1.3} isAnimationActive={false} />
          <Area type="linear" dataKey="dd_bocpd" name="BOCPD DD" stroke="#34d399" fill="#34d399" fillOpacity={0.10} strokeWidth={1.3} isAnimationActive={false} />
          <Area type="linear" dataKey="dd_sure" name={`SURE ${blendLabel} DD`} stroke="#22d3ee" fill="#22d3ee" fillOpacity={0.22} strokeWidth={2} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
