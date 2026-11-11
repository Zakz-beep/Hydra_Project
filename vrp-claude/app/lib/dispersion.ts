export type ETF = "SPY" | "QQQ" | "IWM";
export interface AnalysisInput {
  etf: ETF; target_dte: number; lookback: number; watchlist: string[];
  min_oi: number; max_spread_pct: number;
}
export interface SourceCache { stale: boolean; hit?: boolean; captured_at?: string; error: string | null }
export interface Provenance {
  provider: string; feed: string; stock_feed: string; retrieved_at: string;
  spot_timestamp: string; spot_basis: string; oi_dates: string[];
  spot_source_timestamp?: string; spot_timestamp_basis?: string;
  quote_oldest: string; quote_newest: string; warnings: string[];
  eligible_contracts: number; excluded: Record<string, number>; pagination_complete: boolean;
}
export interface OptionLeg {
  contract_symbol: string; strike: number; expiry: string; type: string;
  iv: number; iv_source: string; bid: number; ask: number; spread_pct: number;
  oi: number; oi_date: string; volume: number | null; quote_timestamp: string; quote_age_minutes: number;
}
export interface MarketPoint { strike: number; market_iv: number; type: "call" | "put"; oi: number; quote_timestamp: string }
export interface Candidate {
  ticker: string; name: string; weight: number | null; is_holding: boolean;
  spot: number | null; expiry: string | null; dte: number | null; atm_iv: number | null;
  rv: number | null; rv_samples: number; price_asof: string | null;
  iv_rv_gap: number | null; beta: number | null; correlation: number | null; paired_samples: number;
  spread_pct: number | null; min_oi: number | null; eligible: boolean; reasons: string[]; errors: string[];
  call: OptionLeg | null; put: OptionLeg | null; provenance: Provenance | null;
  cache: Record<string, SourceCache>; smile_points: MarketPoint[];
}
export interface Holdings {
  rows: { symbol: string; name: string; weight: number }[];
  coverage: number; holdings_asof: string | null; retrieved_at: string | null;
  source: string; scope_hash: string | null; cache: SourceCache;
}
export interface Analysis {
  version: 2; timestamp: string; scope: AnalysisInput & { holdings_hash: string | null };
  expiry: string | null; holdings: Holdings; benchmark: Candidate; candidates: Candidate[];
  expiry_selection?: { listed_nearest: string | null; reason: string };
  rankings: { iv_below_rv: string[]; iv_above_rv: string[] };
  session: { regular_session: boolean; reference_session: string; session_open: string; session_close: string };
  summary: {
    selected_basket_iv: number | null; iv_weight_coverage: number; eligible_candidates: number;
    candidate_count: number; selected_basket_realized_correlation: number | null;
    implied_correlation: null; signal: null; trade_blueprint: null; unavailable_reason: string;
  };
  correlation_matrix: { tickers: string[]; values: (number | null)[][]; samples: number[][] };
  provider: { provider: string; feed: string; stock_feed: string; credentials_configured: boolean };
  stale: boolean; quality: string; errors: string[];
}
export interface SVIResponse {
  version: 2; ticker: string; timestamp: string; spot: number | null;
  expiry: string | null; dte: number | null; T: number | null;
  params: Record<string, number> | null; rmse: number | null; fit_quality: string;
  butterfly_check: boolean | null; market_points: MarketPoint[];
  curve_points: { strike: number; svi_iv: number }[]; assumptions: string;
  provenance: Provenance | null; cache?: Record<string, SourceCache>; errors?: string[];
}
export interface ScanResponse {
  timestamp: string; dte: number; window_days: number;
  scan_results: { index: ETF; error: string | null; description?: string; errors?: string[];
    coverage?: number; stale?: boolean; summary: Analysis["summary"] | null; benchmark?: Candidate }[];
}
export function fmt(value: number | null | undefined, digits = 2) {
  return value == null || !Number.isFinite(value) ? "—" : value.toFixed(digits);
}
export function normalizedInput(input: AnalysisInput): AnalysisInput {
  const watchlist = Array.from(new Set(input.watchlist.map(t => t.trim().toUpperCase().replace(/\./g, "-")).filter(Boolean))).sort();
  if (watchlist.length > 20 || watchlist.some(t => !/^[A-Z][A-Z0-9.\-]{0,14}$/.test(t)))
    throw new Error("Watchlist: maksimal 20 ticker saham/ETF AS.");
  if (![7,14,30].includes(input.target_dte) || ![20,60,120].includes(input.lookback) ||
      !Number.isInteger(input.min_oi) || input.min_oi < 10 || input.min_oi > 1000000 ||
      !Number.isFinite(input.max_spread_pct) || input.max_spread_pct <= 0 || input.max_spread_pct > 100)
    throw new Error("Periksa DTE, lookback, OI minimal (10–1.000.000), dan spread (0–100%).");
  return { etf: input.etf, target_dte: input.target_dte, lookback: input.lookback, watchlist,
    min_oi: input.min_oi, max_spread_pct: input.max_spread_pct };
}
export function scopeKey(input: AnalysisInput) { return JSON.stringify(normalizedInput(input)); }
async function response<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = body?.detail ?? body?.error;
    throw new Error(typeof detail === "string" ? detail : `Dispersion HTTP ${res.status}`);
  }
  return body as T;
}
export function fetchAnalysis(input: AnalysisInput, refresh: boolean, signal: AbortSignal) {
  return fetch("/api/dispersion/analysis", { method: "POST", signal, cache: "no-store",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...normalizedInput(input), refresh }) }).then(response<Analysis>);
}
export function fetchScan(input: AnalysisInput, refresh: boolean, signal: AbortSignal) {
  return fetch(`/api/dispersion/scan?dte=${input.target_dte}&window=${input.lookback}&force=${refresh}`,
    { signal, cache: "no-store" }).then(response<ScanResponse>);
}
export function fetchSVI(row: Candidate, signal: AbortSignal) {
  const query = new URLSearchParams({ ticker: row.ticker, dte: String(row.dte ?? 14) });
  if (row.expiry) query.set("expiry", row.expiry);
  if (row.provenance) query.set("capture", row.provenance.retrieved_at);
  return fetch(`/api/dispersion/svi?${query}`, { signal, cache: "no-store" }).then(response<SVIResponse>);
}
export function analysisCSV(data: Analysis) {
  const columns = ["ticker","source","options_feed","stock_feed","analysis_timestamp","option_capture","price_capture",
    "expiry","dte","holdings_source","holdings_capture","holdings_asof","holding_weight","etf_coverage","target_dte","lookback",
    "min_oi_filter","max_spread_pct_filter","spot","spot_timestamp","atm_iv_pct","rv_pct","rv_samples","price_asof","iv_rv_gap_pp",
    "beta","correlation","eligible","reasons","call_contract","call_iv_pct","call_bid","call_ask","call_oi","call_oi_date","call_quote",
    "put_contract","put_iv_pct","put_bid","put_ask","put_oi","put_oi_date","put_quote"];
  const escape = (v: unknown) => {
    let s = v == null ? "" : String(v);
    if (typeof v === "string" && /^[=+@-]/.test(s)) s = "'"+s;
    return '"'+s.replace(/"/g, '""')+'"';
  };
  const rows = [data.benchmark, ...data.candidates].map(r => [
    r.ticker,"alpaca",data.provider.feed,data.provider.stock_feed,data.timestamp,r.provenance?.retrieved_at,r.cache.prices?.captured_at,
    r.expiry,r.dte,data.holdings.source,data.holdings.retrieved_at,data.holdings.holdings_asof,r.weight,data.holdings.coverage,
    data.scope.target_dte,data.scope.lookback,data.scope.min_oi,data.scope.max_spread_pct,r.spot,r.provenance?.spot_timestamp,
    r.atm_iv,r.rv,r.rv_samples,r.price_asof,r.iv_rv_gap,r.beta,r.correlation,r.eligible,r.reasons.join(" | "),
    r.call?.contract_symbol,r.call?.iv,r.call?.bid,r.call?.ask,r.call?.oi,r.call?.oi_date,r.call?.quote_timestamp,
    r.put?.contract_symbol,r.put?.iv,r.put?.bid,r.put?.ask,r.put?.oi,r.put?.oi_date,r.put?.quote_timestamp
  ]);
  return [columns,...rows].map(row => row.map(escape).join(",")).join("\r\n");
}
