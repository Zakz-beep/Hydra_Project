export type SureRange = '2y' | '3y' | '5y';

export interface SureConfig {
  range: SureRange;
  blend: number;
  tc_bps: number;
  warmup: number;
  step: number;
  purge: boolean;
  lag_us10y: boolean;
  exec_delay: boolean;
}

export interface SureStrategyMetric {
  model: string;
  total_ret_pct: number;
  cagr_pct: number;
  ann_vol_pct: number;
  sharpe: number;
  max_dd_pct: number;
  calmar: number;
  ann_turnover: number;
  avg_exposure_pct: number;
}

export interface SureRegimeProfile {
  regime_id: number;
  regime: string;
  days: number;
  share_pct?: number;
  mean_rv_pct?: number;
  mean_vix?: number | null;
  tail_shock_rate_pct?: number;
  ann_spx_ret_pct?: number;
}

export interface SurePolicyRow {
  state: number;
  label: string;
  vol_bucket: string;
  trend_bucket: string;
  rate_bucket: string;
  train_days: number;
  seed_votes_pct: number[];
  consensus_weight_pct: number;
  is_active_today: boolean;
}

export interface SureRecentRow {
  date: string;
  spx: number;
  vix: number | null;
  us10y: number;
  us10y_chg_20d_bp: number;
  rv_pct: number;
  har_vol_pct: number;
  bocpd_vol_pct: number;
  regime_id: number;
  regime: string;
  break_dir: string;
  cp5d: number;
  sure_pct: number;
  bocpd_pct: number;
  rl_pct: number;
}

export interface SureTimeseriesRow {
  date: string;
  spx: number;
  vix: number | null;
  us10y: number;
  us10y_chg_20d_bp: number;
  rv_pct: number;
  har_vol_pct: number;
  bocpd_vol_pct: number;
  cp5d: number;
  regime_id: number;
  regime_code: string;
  break_dir: string;
  hmm_p0: number;
  hmm_p1: number;
  hmm_p2: number;
  w_sure_pct: number;
  w_sure50_pct: number;
  w_bocpd_pct: number;
  w_rl_pct: number;
  w_hmm_pct: number;
  eq_sure: number;
  eq_sure50: number;
  eq_bocpd: number;
  eq_rl: number;
  eq_hmm: number;
  eq_spx: number;
  dd_sure: number;
  dd_spx: number;
  dd_bocpd: number;
  dd_rl: number;
}

export interface SureDashboardResponse {
  asof_date: string;
  last_refit_date: string;
  generated_at: string;
  provenance: {
    source: string;
    rv_method: string;
    vix_non_null_bars: number;
    total_bars: number;
    cache_hit?: boolean;
    cache_fallback?: boolean;
    cache_age_minutes?: number;
    live_fetch_error?: string;
  };
  config: {
    source: string;
    range_str: string;
    warmup: number;
    step: number;
    blend_bocpd: number;
    blend_label: string;
    tc_bps: number;
    purge: boolean;
    lag_us10y: boolean;
    exec_delay: boolean;
  };
  market: {
    spx_close: number;
    spx_ret_1d_pct: number;
    trend_20d_pct: number;
    vix_close: number | null;
    us10y_close: number;
    us10y_chg_20d_bp: number;
    rv_ann_pct: number;
    vrp_pct: number | null;
  };
  module1_regime_label: {
    regime_id: number;
    code: string;
    name: string;
    break_direction: string;
    display_label: string;
    hmm_state: number;
    hmm_causal_probs: [number, number, number];
    rl_state_id: number;
    rl_state_label: string;
  };
  module2_risk_gauge: {
    har_pred_vol_pct: number;
    har_includes_vix: boolean;
    bocpd_pred_vol_pct: number;
    bocpd_cp5d_prob: number;
  };
  module3_allocation: {
    blend_label: string;
    sure_coresat_pct: number;
    sure_coresat_50_50_pct: number;
    bocpd_core_pct: number;
    rl_5seed_satellite_pct: number;
    hmm_weight_pct: number;
    rl_seed_votes_pct: number[];
  };
  guardrails: {
    rl_cost_warning: string;
    exec_timing_note: string;
    decoupling_note: string;
    forensic_notes: string[];
  };
  recent_tail: SureRecentRow[];
  backtest: {
    eval_range: string;
    eval_days: number;
    summary_metrics: SureStrategyMetric[];
    yearly_returns_pct: Record<string, Record<string, number>>;
    regime_profiles: SureRegimeProfile[];
  };
  policy: {
    rv_terciles_pct: { q33: number; q66: number };
    active_state: number;
    policy_table: SurePolicyRow[];
  };
  timeseries: SureTimeseriesRow[];
}

export interface RegimeStyleMeta {
  code: string;
  name: string;
  badgeClass: string;
  textClass: string;
  borderClass: string;
  hex: string;
  summary: string;
}

export const REGIME_STYLES: Record<number, RegimeStyleMeta> = {
  0: {
    code: 'R0',
    name: 'CALM_EXPANSION',
    badgeClass: 'bg-emerald-950/80 border-emerald-700/70 text-emerald-300',
    textClass: 'text-emerald-400',
    borderClass: 'border-emerald-700/60',
    hex: '#34d399',
    summary: 'Low volatility & calm yields — full Core-Satellite participation.',
  },
  1: {
    code: 'R1',
    name: 'TRANSITIONAL',
    badgeClass: 'bg-cyan-950/80 border-cyan-700/70 text-cyan-300',
    textClass: 'text-cyan-400',
    borderClass: 'border-cyan-700/60',
    hex: '#22d3ee',
    summary: 'Mid-vol transitional state — Core BOCPD sizes dynamically by predicted vol.',
  },
  2: {
    code: 'R2',
    name: 'BREAK_WATCH',
    badgeClass: 'bg-amber-950/80 border-amber-700/70 text-amber-300',
    textClass: 'text-amber-400',
    borderClass: 'border-amber-700/60',
    hex: '#fbbf24',
    summary: 'BOCPD 5-day changepoint > 30% — Core clamps defensively to 30%.',
  },
  3: {
    code: 'R3',
    name: 'RATE_SHOCK',
    badgeClass: 'bg-orange-950/80 border-orange-700/70 text-orange-300',
    textClass: 'text-orange-400',
    borderClass: 'border-orange-700/60',
    hex: '#fb923c',
    summary: 'US 10Y 20d yield surge > +25 bp — RL satellite trims to defensive stance.',
  },
  4: {
    code: 'R4',
    name: 'CRISIS_STRESS',
    badgeClass: 'bg-rose-950/80 border-rose-700/70 text-rose-300',
    textClass: 'text-rose-400',
    borderClass: 'border-rose-700/60',
    hex: '#fb7185',
    summary: 'HMM high-volatility stress cluster — peak tail-shock risk.',
  },
};

export const DEFAULT_SURE_CONFIG: SureConfig = {
  range: '5y',
  blend: 0.70,
  tc_bps: 2,
  warmup: 60,
  step: 63,
  purge: false,
  lag_us10y: false,
  exec_delay: false,
};

export async function fetchSureDashboard(
  config: SureConfig,
  signal?: AbortSignal,
  forceRefresh = false
): Promise<SureDashboardResponse> {
  const params = new URLSearchParams({
    range: config.range,
    blend: config.blend.toFixed(2),
    tc_bps: String(config.tc_bps),
    warmup: String(config.warmup),
    step: String(config.step),
    purge: String(config.purge),
    lag_us10y: String(config.lag_us10y),
    exec_delay: String(config.exec_delay),
    force_refresh: String(forceRefresh),
  });

  const res = await fetch(`/api/sure?${params.toString()}`, {
    signal,
    cache: 'no-store',
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const detail =
      typeof body?.error === 'string'
        ? body.error
        : typeof body?.detail === 'string'
        ? body.detail
        : `SURE request failed (${res.status})`;
    throw new Error(detail);
  }
  return body as SureDashboardResponse;
}

export function downloadSureData(data: SureDashboardResponse, format: 'json' | 'csv'): void {
  const esc = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const csvRows = [
    [
      'date',
      'spx',
      'vix',
      'us10y',
      'us10y_chg_20d_bp',
      'rv_pct',
      'har_vol_pct',
      'bocpd_vol_pct',
      'cp5d',
      'regime_code',
      'break_dir',
      'w_sure_pct',
      'w_bocpd_pct',
      'w_rl_pct',
      'eq_sure',
      'eq_spx',
      'dd_sure',
      'dd_spx',
    ].join(','),
    ...data.timeseries.map((r) =>
      [
        r.date,
        r.spx,
        r.vix ?? '',
        r.us10y,
        r.us10y_chg_20d_bp,
        r.rv_pct,
        r.har_vol_pct,
        r.bocpd_vol_pct,
        r.cp5d,
        r.regime_code,
        r.break_dir,
        r.w_sure_pct,
        r.w_bocpd_pct,
        r.w_rl_pct,
        r.eq_sure,
        r.eq_spx,
        r.dd_sure,
        r.dd_spx,
      ]
        .map(esc)
        .join(',')
    ),
  ].join('\r\n');

  const content = format === 'json' ? JSON.stringify(data, null, 2) : csvRows;
  const blob = new Blob([content], {
    type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `spx-sure-${data.asof_date}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
