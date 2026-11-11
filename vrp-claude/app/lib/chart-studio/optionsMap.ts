import type { OptionsProvenance } from '../greeks';
export interface GammaRow { strike: number; call: number; put: number; net: number }
export interface OptionsCapture {
  ticker: string; timestamp: string; capture_time: number; recorded_at?: number; source: string; scope: string; spot: number;
  expiries: string[]; available_expiries: string[]; contracts: number; profile: GammaRow[];
  call_wall: number | null; put_wall: number | null; gamma_flip: number | null; key_gamma: number | null; max_pain: number | null;
  provenance: OptionsProvenance; cache: { stale?: boolean; refreshing?: boolean; refresh_error?: string | null };
  archived_new?: boolean; archive_warning?: string;
  metrics: { net_gex: number | null; gross_gex: number | null; net_gross_ratio: number | null; zero_dte_share_pct: number | null; pcr_oi: number | null; atm_iv_pct: number | null; atm_strike: number | null; reference_expiry: string | null; skew_25d_pp: number | null; nearest_wall_pct: number | null };
}
export type LevelKey = 'call_wall' | 'put_wall' | 'gamma_flip' | 'key_gamma';
export const LEVELS: { key: LevelKey; label: string; color: string }[] = [
  { key: 'call_wall', label: 'Call wall', color: '#45c9b0' },
  { key: 'put_wall', label: 'Put wall', color: '#ed8095' },
  { key: 'gamma_flip', label: 'Gamma flip', color: '#eab86b' },
  { key: 'key_gamma', label: 'Largest gross gamma', color: '#95a8ff' },
];
export interface LevelLine { price: number; color: string; title: string }
export const fmt = (n?: number | null, digits = 2) => n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: digits });
export const money = (n?: number | null) => n == null || !Number.isFinite(n) ? '—' : new Intl.NumberFormat('en-US', { notation: 'compact', style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(n);
export function levelLines(capture: OptionsCapture | null, replay: boolean): LevelLine[] {
  if (!capture || replay) return [];
  return LEVELS.flatMap(l => capture[l.key] != null && capture[l.key]! > 0 ? [{ price: capture[l.key]!, color: l.color, title: `${l.label} · NOW${capture.cache.stale ? ' (stale)' : ''}` }] : []);
}
export async function fetchCapture(ticker: string, scope: string, signal: AbortSignal): Promise<OptionsCapture> {
  const response = await fetch(`/api/greeks/options-map/capture?${new URLSearchParams({ ticker, scope })}`, { method: 'POST', signal });
  const data = await response.json(); if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : data.error || 'Options snapshot unavailable');
  if (data.ticker !== ticker || data.scope !== scope || !Array.isArray(data.profile)) throw new Error('Options capture identity mismatch');
  return data;
}
export async function fetchMapHistory(ticker: string, scope: string, days: number, before: number | null, signal: AbortSignal): Promise<OptionsCapture[]> {
  const query = new URLSearchParams({ ticker, scope, days: String(days), limit: '240' }); if (before != null) query.set('before', String(before));
  const response = await fetch(`/api/greeks/options-map/history?${query}`, { signal });
  const data = await response.json(); if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : data.error || 'Capture archive unavailable');
  if (data.ticker !== ticker || data.scope !== scope || !Array.isArray(data.captures)) throw new Error('Archive identity mismatch');
  return data.captures.filter((c: OptionsCapture) => c.ticker === ticker && c.scope === scope && c.source === data.source && (before == null || c.capture_time <= before && (c.recorded_at ?? Infinity) <= before));
}
export function captureIdentity(c: OptionsCapture) { return `${c.ticker}|${c.source}|${c.scope}|${c.expiries.join(',')}`; }
export function alertEligibility(c: OptionsCapture | null, price: { value: number; time: number } | null, now: number): string {
  if (!c || !c.contracts) return 'Load an eligible options capture first.';
  if (c.cache.stale || now - c.capture_time > 600 || c.capture_time > now + 30) return 'Alerts paused: model capture is stale.';
  const quoteTime = Date.parse(c.provenance.quote_newest || '') / 1000;
  if (!Number.isFinite(quoteTime) || now - quoteTime > 1200 || quoteTime > now + 30) return 'Alerts paused: options observations are stale or missing.';
  if (!price || !Number.isFinite(price.value) || price.value <= 0 || !Number.isFinite(price.time) || now - price.time > 180 || price.time > now + 30) return 'Alerts paused: no fresh underlying observation (≤180s).';
  return '';
}
export interface LevelAlert { id: string; time: number; kind: 'near' | 'cross' | 'migration'; level: LevelKey; message: string; ticker: string; scope: string; source: string; capture_time: number; observed_at: number; price: number }
export interface AlertState { identity: string; capture: OptionsCapture; price: { value: number; time: number }; near: Partial<Record<LevelKey, boolean>>; cooldown: Record<string, number> }
export function advanceAlerts(previous: AlertState | null, capture: OptionsCapture, price: { value: number; time: number }, now: number, threshold: number): { state: AlertState | null; events: LevelAlert[] } {
  if (alertEligibility(capture, price, now)) return { state: null, events: [] };
  const identity = captureIdentity(capture); const events: LevelAlert[] = [];
  const same = previous?.identity === identity && price.time >= previous.price.time && price.time - previous.price.time <= 240;
  const next: AlertState = { identity, capture, price, near: same ? { ...previous.near } : {}, cooldown: same ? { ...previous.cooldown } : {} };
  const emit = (kind: LevelAlert['kind'], key: LevelKey, message: string) => {
    const id = `${kind}:${key}`; if (now - (next.cooldown[id] ?? -Infinity) < 60) return;
    next.cooldown[id] = now;
    events.push({ id: `${identity}:${id}:${now}:${price.time}`, time: now, kind, level: key, message, ticker: capture.ticker, scope: capture.scope, source: capture.source, capture_time: capture.capture_time, observed_at: price.time, price: price.value });
  };
  for (const { key, label } of LEVELS) {
    const level = capture[key]; if (level == null || level <= 0) continue;
    const distance = Math.abs(price.value - level) / level * 100;
    const moved = same && previous.capture[key] !== level;
    if (moved) {
      if (previous.capture[key] != null) emit('migration', key, `${label} moved ${fmt(previous.capture[key])} → ${fmt(level)}`);
      next.near[key] = distance <= threshold;
      continue; // A moving level is not a price crossing.
    }
    if (!same) { next.near[key] = distance <= threshold; continue; }
    if (price.time <= previous.price.time) continue;
    if (!next.near[key] && distance <= threshold) { emit('near', key, `Price entered ${fmt(threshold)}% of ${label} (${fmt(level)})`); next.near[key] = true; }
    if (distance > threshold * 1.5) next.near[key] = false;
    if (previous.price.value < level && price.value >= level || previous.price.value > level && price.value <= level) emit('cross', key, `Observed price crossed ${label} ${price.value >= level ? 'up' : 'down'} at ${fmt(level)}`);
  }
  return { state: next, events };
}
export type ScanMetric = 'nearest_wall_pct' | 'net_gex' | 'gross_gex' | 'atm_iv_pct' | 'skew_25d_pp' | 'zero_dte_share_pct' | 'pcr_oi';
export function sortScan(rows: OptionsCapture[], metric: ScanMetric, descending: boolean) {
  return [...rows].sort((a, b) => {
    const x = a.metrics[metric], y = b.metrics[metric];
    if (x == null) return y == null ? a.ticker.localeCompare(b.ticker) : 1;
    if (y == null) return -1;
    return (descending ? y - x : x - y) || a.ticker.localeCompare(b.ticker);
  });
}
export function scanTickers(value: string): string[] {
  const tickers = Array.from(new Set(value.toUpperCase().split(/[\s,;]+/).filter(Boolean)));
  if (!tickers.length || tickers.length > 12 || tickers.some(t => !/^[A-Z][A-Z0-9.-]{0,19}$/.test(t))) throw new Error('Enter 1–12 US equity symbols, separated by commas.');
  return tickers;
}
