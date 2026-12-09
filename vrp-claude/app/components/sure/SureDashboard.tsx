'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Cpu,
  Download,
  Gauge,
  Layers,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  DEFAULT_SURE_CONFIG,
  REGIME_STYLES,
  SureConfig,
  SureDashboardResponse,
  SureRange,
  downloadSureData,
  fetchSureDashboard,
} from '@/app/lib/sure';
import {
  DrawdownChart,
  EquityCurveChart,
  HmmProbChart,
  RegimeExposureChart,
  VolatilityGaugeChart,
} from './SureCharts';

type SureTab = 'live' | 'backtest' | 'policy' | 'forensics';

const TABS: { id: SureTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'live', label: 'Live Regime & Charts', icon: Activity },
  { id: 'backtest', label: 'Walk-Forward Backtest', icon: TrendingUp },
  { id: 'policy', label: '12-State Q-Policy', icon: Cpu },
  { id: 'forensics', label: 'Forensics & Guardrails', icon: ShieldCheck },
];

const BLEND_OPTIONS = [
  { value: 0.70, label: '70/30 CoreSat (Default)' },
  { value: 0.50, label: '50/50 Balanced' },
  { value: 1.00, label: '100/0 Pure BOCPD Core' },
  { value: 0.00, label: '0/100 Pure RL 5-Seed' },
];

const TC_OPTIONS = [
  { value: 0, label: '0 bps' },
  { value: 2, label: '2 bps (Base)' },
  { value: 5, label: '5 bps' },
  { value: 10, label: '10 bps (Stress)' },
];

export default function SureDashboard({ ticker = 'SPX' }: { ticker?: string }) {
  const [config, setConfig] = useState<SureConfig>(DEFAULT_SURE_CONFIG);
  const [data, setData] = useState<SureDashboardResponse | null>(null);
  const [activeTab, setActiveTab] = useState<SureTab>('live');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runEngine = useCallback(
    async (cfg: SureConfig, forceRefresh = false) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setIsLoading(true);
      setErrorMsg(null);

      try {
        const res = await fetchSureDashboard(cfg, ctrl.signal, forceRefresh);
        if (abortRef.current === ctrl) {
          setData(res);
        }
      } catch (err: unknown) {
        if (ctrl.signal.aborted) return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to run SPX SURE engine.');
      } finally {
        if (abortRef.current === ctrl) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    void runEngine(DEFAULT_SURE_CONFIG, false);
    return () => {
      abortRef.current?.abort();
    };
  }, [runEngine]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runEngine(config, false);
  };

  const regimeId = data?.module1_regime_label.regime_id ?? 1;
  const regimeStyle = REGIME_STYLES[regimeId] || REGIME_STYLES[1];
  const cp5dPct = data ? data.module2_risk_gauge.bocpd_cp5d_prob * 100 : 0;
  const hmmProbs = data?.module1_regime_label.hmm_causal_probs ?? [0, 0, 0];

  const topSharpeModel = data?.backtest.summary_metrics[0]?.model;
  const yearsList = data ? Object.keys(data.backtest.yearly_returns_pct).sort() : [];
  const yearlyModels = data ? data.backtest.summary_metrics.map((m) => m.model) : [];

  return (
    <div className="space-y-3 font-mono text-zinc-100">
      {/* Header & Provenance Banner */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3.5 md:p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-bold tracking-widest uppercase px-2 py-0.5 rounded bg-cyan-950/80 border border-cyan-700/60 text-cyan-300">
                SPX UNIFIED REGIME ENGINE (SURE)
              </span>
              {data && (
                <span className="text-[11px] text-slate-400">
                  As-of <b className="text-zinc-200">{data.asof_date}</b> · Last Refit{' '}
                  <b className="text-cyan-300">{data.last_refit_date}</b>
                </span>
              )}
              {data?.provenance && (
                <span
                  className={`text-[10px] px-2 py-0.5 rounded border ${
                    data.provenance.cache_fallback
                      ? 'bg-amber-950/80 border-amber-700/60 text-amber-300'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  {data.provenance.cache_fallback
                    ? `Cached fallback (${data.provenance.cache_age_minutes ?? 0}m ago)`
                    : data.provenance.cache_hit
                    ? `Yahoo Live (Cached ${data.provenance.cache_age_minutes ?? 0}m)`
                    : `Yahoo Live (${data.provenance.total_bars} bars)`}
                </span>
              )}
            </div>
            <h1 className="text-lg md:text-xl font-bold text-zinc-100 tracking-tight">
              SPX Causal Regime, HAR-RV+VIX / BOCPD Gauge &amp; Core-Satellite Allocation
            </h1>
            <p className="text-xs text-slate-400 font-sans">
              Decouples priority regime labels (R0–R4) from Student-t BOCPD volatility sizing and 5-seed Tabular Q-Learning.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={!data}
              onClick={() => data && downloadSureData(data, 'csv')}
              className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-xs text-slate-200 flex items-center gap-1.5 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              disabled={!data}
              onClick={() => data && downloadSureData(data, 'json')}
              className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded text-xs text-slate-200 flex items-center gap-1.5 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>JSON</span>
            </button>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => void runEngine(config, true)}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-xs text-cyan-300 flex items-center gap-1.5 disabled:opacity-50"
              title="Force live Yahoo Finance refresh"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {ticker !== 'SPX' && (
          <div className="px-3 py-2 rounded border border-slate-800 bg-slate-900/60 text-[11px] text-slate-300 font-sans flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
            <span>
              Command ticker <b>{ticker}</b> aktif, namun modul SURE secara khusus memodelkan <b>SPX (^GSPC + ^VIX + ^TNX)</b>.
            </span>
          </div>
        )}

        {/* Controls Form */}
        <form onSubmit={handleSubmit} className="pt-2 border-t border-slate-800/80 grid grid-cols-2 md:grid-cols-6 gap-2.5 items-end text-xs">
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">History Range</span>
            <select
              aria-label="History Range"
              value={config.range}
              disabled={isLoading}
              onChange={(e) => setConfig((c) => ({ ...c, range: e.target.value as SureRange }))}
              className="w-full bg-[#121722] border border-slate-700 rounded px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-cyan-500"
            >
              <option value="2y">2 Years</option>
              <option value="3y">3 Years</option>
              <option value="5y">5 Years (Full)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Core-Sat Blend</span>
            <select
              aria-label="Core-Satellite Blend"
              value={config.blend}
              disabled={isLoading}
              onChange={(e) => setConfig((c) => ({ ...c, blend: Number(e.target.value) }))}
              className="w-full bg-[#121722] border border-slate-700 rounded px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-cyan-500"
            >
              {BLEND_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 block">One-Way Cost</span>
            <select
              aria-label="Transaction Cost"
              value={config.tc_bps}
              disabled={isLoading}
              onChange={(e) => setConfig((c) => ({ ...c, tc_bps: Number(e.target.value) }))}
              className="w-full bg-[#121722] border border-slate-700 rounded px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-cyan-500"
            >
              {TC_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <div className="col-span-2 flex flex-wrap items-center gap-3 bg-[#121722] border border-slate-800 rounded px-2.5 py-1.5 min-h-[34px]">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Forensics:</span>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={config.purge}
                disabled={isLoading}
                onChange={(e) => setConfig((c) => ({ ...c, purge: e.target.checked }))}
                className="accent-cyan-500"
              />
              <span>Purge -1d</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={config.lag_us10y}
                disabled={isLoading}
                onChange={(e) => setConfig((c) => ({ ...c, lag_us10y: e.target.checked }))}
                className="accent-cyan-500"
              />
              <span>Lag 10Y</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={config.exec_delay}
                disabled={isLoading}
                onChange={(e) => setConfig((c) => ({ ...c, exec_delay: e.target.checked }))}
                className="accent-cyan-500"
              />
              <span>Delay t+2</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isLoading ? 'Running…' : 'Run SURE Engine'}</span>
          </button>
        </form>
      </div>

      {/* Error / Loading Status */}
      {errorMsg && (
        <div role="alert" className="p-3 bg-rose-950/70 border border-rose-800 rounded-lg text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {isLoading && !data && (
        <div role="status" className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 bg-[#0b0e14] border border-slate-800 rounded-lg animate-pulse p-4 space-y-3">
              <div className="h-3 w-32 bg-slate-800 rounded" />
              <div className="h-7 w-48 bg-slate-800 rounded" />
              <div className="h-16 w-full bg-slate-900 rounded" />
            </div>
          ))}
        </div>
      )}

      {data && (
        <>
          {/* 3-Module Hero Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {/* Module 1: Causal Regime Label */}
            <div className={`bg-[#0b0e14] border ${regimeStyle.borderClass} rounded-lg p-3.5 space-y-3`}>
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="uppercase tracking-wider font-semibold">Module 1 · Causal Regime</span>
                <span className="text-slate-500">HMM K=3 EMA5</span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className={`px-2.5 py-1 rounded border text-sm font-bold tracking-wide ${regimeStyle.badgeClass}`}>
                  {data.module1_regime_label.display_label}
                </span>
                <span className="text-[11px] text-slate-400">
                  State #{data.module1_regime_label.hmm_state}
                </span>
              </div>

              <p className="text-[11px] text-slate-400 font-sans leading-relaxed">{regimeStyle.summary}</p>

              {/* Causal HMM Probabilities */}
              <div className="space-y-1.5 pt-1 border-t border-slate-800/80 text-[11px]">
                <div className="flex justify-between text-slate-400">
                  <span>HMM Filtered Probs (Low / Mid / High)</span>
                  <span className="text-zinc-200">
                    {(hmmProbs[0] * 100).toFixed(0)}% / {(hmmProbs[1] * 100).toFixed(0)}% / {(hmmProbs[2] * 100).toFixed(0)}%
                  </span>
                </div>
                <div className="h-2 w-full rounded bg-slate-900 overflow-hidden flex">
                  <div style={{ width: `${hmmProbs[0] * 100}%` }} className="bg-emerald-500" title="LowVol" />
                  <div style={{ width: `${hmmProbs[1] * 100}%` }} className="bg-cyan-500" title="MidVol" />
                  <div style={{ width: `${hmmProbs[2] * 100}%` }} className="bg-rose-500" title="HighVol" />
                </div>
                <div className="text-[11px] text-cyan-300 pt-0.5 truncate" title={data.module1_regime_label.rl_state_label}>
                  {data.module1_regime_label.rl_state_label}
                </div>
              </div>
            </div>

            {/* Module 2: Risk & Break Gauge */}
            <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3.5 space-y-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="uppercase tracking-wider font-semibold flex items-center gap-1.5">
                  <Gauge className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Module 2 · Risk &amp; Break Gauge</span>
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300">
                  {data.module2_risk_gauge.har_includes_vix ? 'HAR-RV + VIX' : 'HAR-RV'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center bg-[#101520] border border-slate-800/80 rounded p-2">
                <div>
                  <div className="text-[10px] text-slate-400">HAR Pred Vol</div>
                  <div className="text-base font-bold text-cyan-400">{data.module2_risk_gauge.har_pred_vol_pct.toFixed(2)}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">BOCPD Vol</div>
                  <div className="text-base font-bold text-emerald-400">{data.module2_risk_gauge.bocpd_pred_vol_pct.toFixed(2)}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">BOCPD cp5d</div>
                  <div className={`text-base font-bold ${cp5dPct > 30 ? 'text-amber-400' : 'text-zinc-100'}`}>
                    {cp5dPct.toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* Changepoint Trigger Bar */}
              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between text-slate-400">
                  <span>5d Changepoint Break Trigger (30% cap)</span>
                  <span className={cp5dPct > 30 ? 'text-amber-400 font-bold' : 'text-emerald-400'}>
                    {cp5dPct > 30 ? 'TRIGGERED' : 'Normal'}
                  </span>
                </div>
                <div className="relative h-2 w-full rounded bg-slate-900 overflow-hidden">
                  <div
                    style={{ width: `${Math.min(100, cp5dPct)}%` }}
                    className={cp5dPct > 30 ? 'h-full bg-amber-500' : 'h-full bg-cyan-500'}
                  />
                  <div style={{ left: '30%' }} className="absolute top-0 bottom-0 w-0.5 bg-white/80" />
                </div>
              </div>

              {/* Market Snapshot */}
              <div className="grid grid-cols-4 gap-1.5 pt-1 border-t border-slate-800/80 text-[11px]">
                <div>
                  <span className="text-slate-500 block text-[10px]">SPX</span>
                  <b className="text-zinc-100">{data.market.spx_close.toLocaleString()}</b>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">VIX</span>
                  <b className="text-amber-300">{data.market.vix_close?.toFixed(2) ?? '—'}</b>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">RV / VRP</span>
                  <b className="text-zinc-200">
                    {data.market.rv_ann_pct.toFixed(1)}% / {data.market.vrp_pct != null ? `${data.market.vrp_pct.toFixed(1)}%` : '—'}
                  </b>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">US10Y (20d)</span>
                  <b className={data.market.us10y_chg_20d_bp > 25 ? 'text-orange-400' : 'text-zinc-200'}>
                    {data.market.us10y_close.toFixed(2)}% ({data.market.us10y_chg_20d_bp >= 0 ? '+' : ''}
                    {data.market.us10y_chg_20d_bp.toFixed(0)}bp)
                  </b>
                </div>
              </div>
            </div>

            {/* Module 3: Core-Satellite Allocation */}
            <div className="bg-[#0b0e14] border border-cyan-800/50 rounded-lg p-3.5 space-y-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="uppercase tracking-wider font-semibold">Module 3 · Core-Satellite</span>
                <span className="px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-800/60 text-cyan-300 text-[10px]">
                  Blend {data.module3_allocation.blend_label}
                </span>
              </div>

              <div className="flex items-baseline justify-between">
                <div>
                  <div className="text-[10px] text-slate-400">SURE Target Equity Weight</div>
                  <div className="text-3xl font-bold text-cyan-400 tracking-tight">
                    {data.module3_allocation.sure_coresat_pct.toFixed(1)}%
                  </div>
                </div>
                <div className="text-right text-[11px]">
                  <div className="text-slate-400">50/50 Ref: <b className="text-zinc-200">{data.module3_allocation.sure_coresat_50_50_pct.toFixed(1)}%</b></div>
                  <div className="text-slate-400">HMM Ref: <b className="text-amber-300">{data.module3_allocation.hmm_weight_pct.toFixed(1)}%</b></div>
                </div>
              </div>

              {/* Core vs Satellite bars */}
              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-emerald-400">BOCPD Core: {data.module3_allocation.bocpd_core_pct.toFixed(1)}%</span>
                  <span className="text-indigo-300">RL 5-Seed Sat: {data.module3_allocation.rl_5seed_satellite_pct.toFixed(1)}%</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="h-2 rounded bg-slate-900 overflow-hidden">
                    <div
                      style={{ width: `${Math.min(100, (data.module3_allocation.bocpd_core_pct / 130) * 100)}%` }}
                      className="h-full bg-emerald-500"
                    />
                  </div>
                  <div className="h-2 rounded bg-slate-900 overflow-hidden">
                    <div
                      style={{ width: `${Math.min(100, (data.module3_allocation.rl_5seed_satellite_pct / 130) * 100)}%` }}
                      className="h-full bg-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* 5 Seed Votes */}
              <div className="pt-1 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-slate-400">RL 5-Seed Votes:</span>
                <div className="flex items-center gap-1 flex-wrap">
                  {data.module3_allocation.rl_seed_votes_pct.map((vote, idx) => (
                    <span
                      key={idx}
                      className={`px-1.5 py-0.5 rounded border font-bold ${
                        vote >= 100
                          ? 'bg-emerald-950/70 border-emerald-700/60 text-emerald-300'
                          : vote >= 50
                          ? 'bg-cyan-950/70 border-cyan-700/60 text-cyan-300'
                          : 'bg-rose-950/70 border-rose-700/60 text-rose-300'
                      }`}
                    >
                      S{idx}:{vote}%
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Sub-Navigation Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-800" role="tablist" aria-label="SPX SURE Views">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-2 rounded-t text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap border-b-2 transition-colors ${
                    active
                      ? 'bg-[#101622] border-cyan-400 text-cyan-300'
                      : 'border-transparent text-slate-400 hover:text-zinc-200 hover:bg-slate-900/50'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: Live Regime & Charts */}
          {activeTab === 'live' && (
            <div className="space-y-3">
              <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      SPX Price vs SURE-{data.config.blend_label} Target Exposure (%)
                    </h2>
                    <p className="text-[11px] text-slate-400 font-sans">
                      White: SPX Close · Cyan shaded area: Causal SURE Core-Satellite equity weight (0%–130%). Drag the brush below to zoom.
                    </p>
                  </div>
                  <span className="text-[11px] text-slate-500">{data.backtest.eval_range}</span>
                </div>
                <RegimeExposureChart data={data.timeseries} blendLabel={data.config.blend_label} />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      Volatility Gauge (VIX · HAR-RV · BOCPD · RV)
                    </h2>
                    <span className="text-[10px] text-slate-400">Annualized %</span>
                  </div>
                  <VolatilityGaugeChart data={data.timeseries} />
                </div>

                <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      Causal HMM Probabilities &amp; BOCPD cp5d
                    </h2>
                    <span className="text-[10px] text-amber-400">Dashed line: 30% break trigger</span>
                  </div>
                  <HmmProbChart data={data.timeseries} />
                </div>
              </div>

              {/* Recent 20-Day Regime Tape */}
              <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden">
                <div className="p-3 border-b border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-200 flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-cyan-400" />
                    <span>Recent 20-Day Regime &amp; Allocation Tape</span>
                  </span>
                  <span className="text-[11px] text-slate-500">Latest {data.recent_tail.length} trading days</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
                      <tr>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3 text-right">SPX</th>
                        <th className="py-2 px-3 text-right">VIX</th>
                        <th className="py-2 px-3 text-right">RV%</th>
                        <th className="py-2 px-3 text-right">HAR%</th>
                        <th className="py-2 px-3 text-right">10Y Δ20d</th>
                        <th className="py-2 px-3">Regime</th>
                        <th className="py-2 px-3 text-right">cp5d</th>
                        <th className="py-2 px-3 text-right">SURE%</th>
                        <th className="py-2 px-3 text-right">BOCPD%</th>
                        <th className="py-2 px-3 text-right">RL%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {[...data.recent_tail].reverse().map((row) => {
                        const st = REGIME_STYLES[row.regime_id] || REGIME_STYLES[1];
                        return (
                          <tr key={row.date} className="hover:bg-slate-900/50">
                            <td className="py-2 px-3 text-slate-300">{row.date}</td>
                            <td className="py-2 px-3 text-right font-semibold">{row.spx.toLocaleString()}</td>
                            <td className="py-2 px-3 text-right text-amber-300">{row.vix?.toFixed(2) ?? '—'}</td>
                            <td className="py-2 px-3 text-right">{row.rv_pct.toFixed(2)}%</td>
                            <td className="py-2 px-3 text-right text-cyan-300">{row.har_vol_pct.toFixed(2)}%</td>
                            <td className={`py-2 px-3 text-right ${row.us10y_chg_20d_bp > 25 ? 'text-orange-400 font-bold' : 'text-slate-400'}`}>
                              {row.us10y_chg_20d_bp >= 0 ? '+' : ''}
                              {row.us10y_chg_20d_bp.toFixed(1)}bp
                            </td>
                            <td className="py-2 px-3">
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${st.badgeClass}`}>
                                {row.regime}
                              </span>
                            </td>
                            <td className={`py-2 px-3 text-right ${row.cp5d > 0.3 ? 'text-amber-400 font-bold' : 'text-slate-400'}`}>
                              {(row.cp5d * 100).toFixed(1)}%
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-cyan-400">{row.sure_pct.toFixed(1)}%</td>
                            <td className="py-2 px-3 text-right text-emerald-400">{row.bocpd_pct.toFixed(1)}%</td>
                            <td className="py-2 px-3 text-right text-indigo-300">{row.rl_pct.toFixed(1)}%</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Walk-Forward Backtest */}
          {activeTab === 'backtest' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      Expanding Walk-Forward Equity Curves (Base 100)
                    </h2>
                    <span className="text-[10px] text-slate-400">
                      {data.backtest.eval_days} OOS days · {data.config.tc_bps} bps cost
                    </span>
                  </div>
                  <EquityCurveChart data={data.timeseries} blendLabel={data.config.blend_label} />
                </div>

                <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      Underwater Drawdown Mitigation (%)
                    </h2>
                    <span className="text-[10px] text-slate-400">SURE vs BOCPD vs SPX Buy &amp; Hold</span>
                  </div>
                  <DrawdownChart data={data.timeseries} blendLabel={data.config.blend_label} />
                </div>
              </div>

              {/* Strategy Scorecard */}
              <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden">
                <div className="p-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                    Strategy Scorecard ({data.backtest.eval_range})
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Sorted by Sharpe · Warmup {data.config.warmup}d · Refit step {data.config.step}d
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
                      <tr>
                        <th className="py-2.5 px-3">Strategy</th>
                        <th className="py-2.5 px-3 text-right">Total Ret</th>
                        <th className="py-2.5 px-3 text-right">CAGR</th>
                        <th className="py-2.5 px-3 text-right">Ann Vol</th>
                        <th className="py-2.5 px-3 text-right">Sharpe</th>
                        <th className="py-2.5 px-3 text-right">Max DD</th>
                        <th className="py-2.5 px-3 text-right">Calmar</th>
                        <th className="py-2.5 px-3 text-right">Turnover/Yr</th>
                        <th className="py-2.5 px-3 text-right">Avg Exp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {data.backtest.summary_metrics.map((m) => {
                        const isSure = m.model.startsWith('SURE');
                        const isTop = m.model === topSharpeModel;
                        return (
                          <tr
                            key={m.model}
                            className={isSure ? 'bg-cyan-950/25 hover:bg-cyan-950/40' : 'hover:bg-slate-900/50'}
                          >
                            <td className="py-2.5 px-3 font-semibold flex items-center gap-2">
                              <span className={isSure ? 'text-cyan-300' : 'text-zinc-200'}>{m.model}</span>
                              {isTop && (
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-700 text-emerald-300 font-bold">
                                  #1 SHARPE
                                </span>
                              )}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-bold ${m.total_ret_pct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {m.total_ret_pct >= 0 ? '+' : ''}
                              {m.total_ret_pct.toFixed(2)}%
                            </td>
                            <td className="py-2.5 px-3 text-right">{m.cagr_pct.toFixed(2)}%</td>
                            <td className="py-2.5 px-3 text-right text-slate-300">{m.ann_vol_pct.toFixed(2)}%</td>
                            <td className="py-2.5 px-3 text-right font-bold text-cyan-300">{m.sharpe.toFixed(2)}</td>
                            <td className="py-2.5 px-3 text-right text-rose-400">{m.max_dd_pct.toFixed(2)}%</td>
                            <td className="py-2.5 px-3 text-right text-zinc-200">{m.calmar.toFixed(2)}</td>
                            <td className="py-2.5 px-3 text-right text-slate-400">{m.ann_turnover.toFixed(2)}x</td>
                            <td className="py-2.5 px-3 text-right text-slate-300">{m.avg_exposure_pct.toFixed(1)}%</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Yearly Returns + Regime Empirical Profile */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden">
                  <div className="p-3 border-b border-slate-800 text-xs font-bold uppercase tracking-wider text-zinc-200">
                    Yearly Returns Breakdown (%)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs whitespace-nowrap">
                      <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
                        <tr>
                          <th className="py-2 px-3">Strategy</th>
                          {yearsList.map((yr) => (
                            <th key={yr} className="py-2 px-3 text-right">{yr}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {yearlyModels.map((modelName) => (
                          <tr key={modelName} className="hover:bg-slate-900/50">
                            <td className="py-2 px-3 font-medium text-zinc-200">{modelName}</td>
                            {yearsList.map((yr) => {
                              const val = data.backtest.yearly_returns_pct[yr]?.[modelName];
                              return (
                                <td
                                  key={yr}
                                  className={`py-2 px-3 text-right font-semibold ${
                                    val == null ? 'text-slate-500' : val >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {val == null ? '—' : `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden">
                  <div className="p-3 border-b border-slate-800 text-xs font-bold uppercase tracking-wider text-zinc-200">
                    Empirical SPX Behavior by Causal Regime (R0..R4)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs whitespace-nowrap">
                      <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
                        <tr>
                          <th className="py-2 px-3">Regime</th>
                          <th className="py-2 px-3 text-right">Days (Share)</th>
                          <th className="py-2 px-3 text-right">Mean RV</th>
                          <th className="py-2 px-3 text-right">Mean VIX</th>
                          <th className="py-2 px-3 text-right">Tail &gt;1.5%</th>
                          <th className="py-2 px-3 text-right">Ann SPX Ret</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {data.backtest.regime_profiles.map((rp) => {
                          const st = REGIME_STYLES[rp.regime_id] || REGIME_STYLES[1];
                          return (
                            <tr key={rp.regime} className="hover:bg-slate-900/50">
                              <td className="py-2 px-3">
                                <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${st.badgeClass}`}>
                                  {rp.regime}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right text-slate-300">
                                {rp.days} {rp.share_pct != null ? `(${rp.share_pct}%)` : ''}
                              </td>
                              <td className="py-2 px-3 text-right">{rp.mean_rv_pct != null ? `${rp.mean_rv_pct.toFixed(2)}%` : '—'}</td>
                              <td className="py-2 px-3 text-right text-amber-300">{rp.mean_vix != null ? rp.mean_vix.toFixed(2) : '—'}</td>
                              <td className="py-2 px-3 text-right text-orange-300">
                                {rp.tail_shock_rate_pct != null ? `${rp.tail_shock_rate_pct.toFixed(1)}%` : '—'}
                              </td>
                              <td
                                className={`py-2 px-3 text-right font-bold ${
                                  rp.ann_spx_ret_pct == null
                                    ? 'text-slate-500'
                                    : rp.ann_spx_ret_pct >= 0
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                                }`}
                              >
                                {rp.ann_spx_ret_pct != null
                                  ? `${rp.ann_spx_ret_pct >= 0 ? '+' : ''}${rp.ann_spx_ret_pct.toFixed(2)}%`
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: 12-State Q-Policy */}
          {activeTab === 'policy' && (
            <div className="space-y-3">
              <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="font-bold text-zinc-200 uppercase tracking-wider">
                    Latest Refit 12-State 5-Seed Tabular Q-Learning Policy
                  </div>
                  <div className="text-[11px] text-slate-400 font-sans">
                    Discrete actions: <span className="font-mono text-zinc-200">[0%, 50%, 100%, 130%]</span> · γ=0.5, risk penalty λ=2.0 · Refit {data.last_refit_date}
                  </div>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700">
                    RV q33: <b className="text-emerald-400">{data.policy.rv_terciles_pct.q33.toFixed(2)}%</b>
                  </span>
                  <span className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700">
                    RV q66: <b className="text-amber-300">{data.policy.rv_terciles_pct.q66.toFixed(2)}%</b>
                  </span>
                  <span className="px-2.5 py-1 rounded bg-cyan-950/80 border border-cyan-700 text-cyan-300">
                    Active Today: <b>S{String(data.policy.active_state).padStart(2, '0')}</b>
                  </span>
                </div>
              </div>

              <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
                      <tr>
                        <th className="py-2.5 px-3">State</th>
                        <th className="py-2.5 px-3">Vol Bucket</th>
                        <th className="py-2.5 px-3">Trend (20d)</th>
                        <th className="py-2.5 px-3">Rates (10Y 20d)</th>
                        <th className="py-2.5 px-3 text-right">Train Days</th>
                        <th className="py-2.5 px-3">5-Seed Votes (S0..S4)</th>
                        <th className="py-2.5 px-3 text-right">Consensus Weight</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {data.policy.policy_table.map((row) => (
                        <tr
                          key={row.state}
                          className={
                            row.is_active_today
                              ? 'bg-cyan-950/35 border-l-2 border-cyan-400'
                              : 'hover:bg-slate-900/50'
                          }
                        >
                          <td className="py-2.5 px-3 font-bold">
                            <span className={row.is_active_today ? 'text-cyan-300' : 'text-zinc-200'}>
                              S{String(row.state).padStart(2, '0')}
                            </span>
                            {row.is_active_today && (
                              <span className="ml-2 text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/60 text-cyan-300 font-bold">
                                ACTIVE TODAY
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                row.vol_bucket === 'LowVol'
                                  ? 'bg-emerald-950 text-emerald-300'
                                  : row.vol_bucket === 'MidVol'
                                  ? 'bg-cyan-950 text-cyan-300'
                                  : 'bg-rose-950 text-rose-300'
                              }`}
                            >
                              {row.vol_bucket}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={row.trend_bucket === 'Trend+' ? 'text-emerald-400' : 'text-rose-400'}>
                              {row.trend_bucket}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={row.rate_bucket === 'RateSurge' ? 'text-orange-400 font-semibold' : 'text-slate-300'}>
                              {row.rate_bucket}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-400">{row.train_days}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1">
                              {row.seed_votes_pct.map((v, idx) => (
                                <span
                                  key={idx}
                                  className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                    v >= 100
                                      ? 'bg-emerald-950/70 border-emerald-800 text-emerald-300'
                                      : v >= 50
                                      ? 'bg-cyan-950/70 border-cyan-800 text-cyan-300'
                                      : 'bg-rose-950/70 border-rose-800 text-rose-300'
                                  }`}
                                >
                                  {v}%
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex items-center gap-2 justify-end">
                              <div className="w-20 h-1.5 bg-slate-900 rounded overflow-hidden">
                                <div
                                  style={{ width: `${Math.min(100, (row.consensus_weight_pct / 130) * 100)}%` }}
                                  className="h-full bg-cyan-400"
                                />
                              </div>
                              <span className="font-bold text-zinc-100 w-12 text-right">
                                {row.consensus_weight_pct.toFixed(1)}%
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: Forensics & Guardrails */}
          {activeTab === 'forensics' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
              <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center gap-2 text-amber-300 font-bold uppercase tracking-wider">
                  <ShieldAlert className="w-4 h-4" />
                  <span>Execution &amp; Cost Guardrails</span>
                </div>
                <div className="p-3 rounded border border-amber-800/50 bg-amber-950/25 space-y-1">
                  <div className="font-semibold text-amber-200">Transaction Cost Decay</div>
                  <p className="text-slate-300 font-sans leading-relaxed">{data.guardrails.rl_cost_warning}</p>
                </div>
                <div className="p-3 rounded border border-cyan-800/50 bg-cyan-950/20 space-y-1">
                  <div className="font-semibold text-cyan-200">Execution Delay Sensitivity</div>
                  <p className="text-slate-300 font-sans leading-relaxed">{data.guardrails.exec_timing_note}</p>
                </div>
                <div className="p-3 rounded border border-emerald-800/50 bg-emerald-950/20 space-y-1">
                  <div className="font-semibold text-emerald-200">Why SURE Decouples Labels from Sizing</div>
                  <p className="text-slate-300 font-sans leading-relaxed">{data.guardrails.decoupling_note}</p>
                </div>
              </div>

              <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center gap-2 text-cyan-300 font-bold uppercase tracking-wider">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Forensic Validation &amp; Provenance</span>
                </div>
                <ul className="space-y-2 font-sans text-slate-300">
                  {data.guardrails.forensic_notes.map((note, idx) => (
                    <li key={idx} className="p-2.5 rounded bg-[#111622] border border-slate-800 leading-relaxed">
                      {note}
                    </li>
                  ))}
                </ul>
                <div className="pt-2 border-t border-slate-800 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="text-slate-400">Source: <b className="text-zinc-200">{data.provenance.source}</b></div>
                  <div className="text-slate-400">RV Proxy: <b className="text-zinc-200">{data.provenance.rv_method}</b></div>
                  <div className="text-slate-400">Total Bars: <b className="text-zinc-200">{data.provenance.total_bars}</b></div>
                  <div className="text-slate-400">VIX Coverage: <b className="text-zinc-200">{data.provenance.vix_non_null_bars}</b></div>
                  <div className="text-slate-400">Purge -1d: <b className="text-zinc-200">{String(data.config.purge)}</b></div>
                  <div className="text-slate-400">Delay t+2: <b className="text-zinc-200">{String(data.config.exec_delay)}</b></div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
