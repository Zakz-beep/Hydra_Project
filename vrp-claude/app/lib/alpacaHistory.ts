export interface HistoryBar { time: number; open: number; high: number; low: number; close: number; volume: number; vwap: number | null; trades: number | null }
export interface HistoricalContract { symbol: string; ticker: string; expiry: string; side: 'call' | 'put'; strike: number; status?: string }
export interface PriceCoverage { reference_sessions: number; sessions_with_bars: number; sessions_without_bars: string[]; after_expiry_sessions: string[]; basis: string }
export interface PriceSeries { symbol: string; bars: HistoryBar[]; quality: { rejected_rows: number; duplicate_rows: number }; coverage: PriceCoverage }
export const HISTORY_INTERVALS = { '1Min': 7, '5Min': 31, '15Min': 62, '1Hour': 180, '1Day': 730 } as const;
export interface HistoryParameters { ticker: string; symbols: string[]; start: string; end: string; interval: keyof typeof HISTORY_INTERVALS; underlying: boolean; stock_feed: 'iex' | 'sip' }
export interface AlpacaPriceHistory { provider: 'alpaca'; version: string; parameters: HistoryParameters; series: (PriceSeries & HistoricalContract)[]; underlying: (PriceSeries & { feed: string }) | null; captured_at: string; cache_hit: boolean; warnings: string[]; basis: string[]; capabilities: Record<string, boolean> }
export interface AlpacaHistoryStatus { credentials_configured: boolean; earliest_date: string; latest_date: string; stock_feed: string; cached_queries: { captured_at: string; parameters: HistoryParameters }[] }
export interface ContractDiscovery { ticker: string; expiry: string; contracts: HistoricalContract[]; excluded: number; captured_at: string; basis: string }

export async function historyRequest<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(`/api/greeks/alpaca-history/${path}`, { signal, ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : Array.isArray(result.detail) ? result.detail.map((r: { msg: string }) => r.msg).join('; ') : result.error || 'Alpaca history unavailable');
  return result;
}

export function priceSummary(bars: HistoryBar[]) {
  if (!bars.length) return null;
  return { first: bars[0].time, last: bars[bars.length - 1].time, change: (bars[bars.length - 1].close / bars[0].open - 1) * 100,
    high: Math.max(...bars.map(b => b.high)), low: Math.min(...bars.map(b => b.low)), volume: bars.reduce((n, b) => n + b.volume, 0) };
}

export function comparePrices(series: PriceSeries[], cursor: number | null = null) {
  const filtered = series.map(s => ({ ...s, bars: s.bars.filter(b => cursor == null || b.time <= cursor) }));
  if (!filtered.length || filtered.some(s => !s.bars.length)) return { baseline: null, observations: 0, series: [] };
  const maps = filtered.map(s => new Map(s.bars.map(b => [b.time, b.close])));
  const times = filtered[0].bars.map(b => b.time).filter(t => maps.every(m => m.has(t)));
  const baseline = times[0];
  if (baseline == null) return { baseline: null, observations: 0, series: [] };
  return { baseline, observations: times.length, series: filtered.map((s, i) => ({ symbol: s.symbol, points: times.map(t => ({ time: t, value: (maps[i].get(t)! / maps[i].get(baseline)! - 1) * 100 })) })) };
}

export function historyCsv(result: AlpacaPriceHistory) {
  const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const data: unknown[][] = [['symbol', 'kind', 'source', 'interval', 'bar_time_utc', 'open', 'high', 'low', 'close', 'volume', 'vwap', 'trades', 'retrieved_at']];
  for (const s of result.series) for (const b of s.bars) data.push([s.symbol, 'option', 'alpaca-historical-bars', result.parameters.interval, new Date(b.time * 1000).toISOString(), b.open, b.high, b.low, b.close, b.volume, b.vwap, b.trades, result.captured_at]);
  if (result.underlying) for (const b of result.underlying.bars) data.push([result.underlying.symbol, 'stock', `alpaca-${result.underlying.feed}`, result.parameters.interval, new Date(b.time * 1000).toISOString(), b.open, b.high, b.low, b.close, b.volume, b.vwap, b.trades, result.captured_at]);
  return data.map(row => row.map(escape).join(',')).join('\r\n');
}

export function dateOffset(value: string, days: number) { const d = new Date(`${value}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
