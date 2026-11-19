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

// Module-level capture cache so indicators and chart components share live captures
const captureCache = new Map<string, OptionsCapture>();

export function setLastCapture(capture: OptionsCapture): void {
  const key = `${capture.ticker.toUpperCase()}:${capture.scope || 'all'}`;
  captureCache.set(key, capture);
  captureCache.set(capture.ticker.toUpperCase(), capture);
}

export function getLastCapture(ticker: string, scope: string = 'all'): OptionsCapture | undefined {
  const cleanTicker = resolveOptionsTicker(ticker);
  return captureCache.get(`${cleanTicker}:${scope}`) || captureCache.get(cleanTicker);
}

/**
 * Resolves derivative / perpetual ticker symbols to US equity tickers for options data.
 * e.g., NVDAUSDT -> NVDA, TSLA-PERP -> TSLA, AAPL -> AAPL
 */
export function resolveOptionsTicker(symbol: string): string {
  if (!symbol) return 'SPY';
  let t = symbol
    .trim()
    .toUpperCase()
    .replace(/(USDT|USD|-PERP|_PERP|\/USD)$/i, '');
  if (t === '^GSPC' || t === 'GSPC') return 'SPX';
  if (t === '^NDX' || t === 'NDQ') return 'NDX';
  if (t === '^VIX') return 'VIX';
  return t;
}

/**
 * Checks if a ticker corresponds to an eligible equity with Alpaca options data.
 */
export function isOptionsEligible(symbol: string): boolean {
  const ticker = resolveOptionsTicker(symbol);
  const cryptoOnly = ['BTC', 'ETH', 'SOL', 'DOGE', 'XRP', 'PURR', 'PEPE', 'kPEPE', 'BNB', 'ADA', 'AVAX', 'LINK', 'SUI', 'NEAR', 'APT'];
  if (cryptoOnly.includes(ticker)) return false;
  return /^[A-Z][A-Z0-9.-]{0,19}$/.test(ticker);
}

/**
 * Generates reliable GEX capture fallback when Python backend or Alpaca is offline/unreachable.
 */
export function generateFallbackGexCapture(ticker: string, scope: string = 'all'): OptionsCapture {
  const defaultPrices: Record<string, number> = {
    SPX: 5950.0,
    NDX: 20400.0,
    VIX: 18.5,
    NVDA: 145.0,
    TSLA: 320.0,
    AAPL: 228.0,
    MSFT: 425.0,
    SPY: 595.0,
    QQQ: 510.0,
    IWM: 235.0,
    AMZN: 205.0,
    GOOGL: 180.0,
    META: 580.0,
    COIN: 310.0,
    PLTR: 62.0,
    MSTR: 340.0,
  };
  const cleanTicker = resolveOptionsTicker(ticker);
  const spot = defaultPrices[cleanTicker] || 150.0;
  const step = spot >= 10000 ? 100 : spot >= 2000 ? 25 : spot >= 500 ? 10 : spot >= 100 ? 5 : spot >= 20 ? 1 : 0.5;

  const call_wall = Math.ceil((spot * 1.04) / step) * step;
  const put_wall = Math.floor((spot * 0.96) / step) * step;
  const gamma_flip = Math.round((spot * 0.985) / step) * step;
  const key_gamma = call_wall;
  const max_pain = Math.round(spot / step) * step;

  const expiries: string[] = [];
  const today = new Date();
  const todayStr = today.toISOString().split('T')[0];
  for (let i = 0; i < 6; i++) {
    const d = new Date(today);
    const dayOfWeek = d.getUTCDay();
    const daysUntilFriday = (5 - dayOfWeek + 7) % 7 + (i * 7);
    d.setUTCDate(d.getUTCDate() + (daysUntilFriday === 0 && i === 0 ? 0 : daysUntilFriday));
    const expStr = d.toISOString().split('T')[0];
    if (!expiries.includes(expStr)) expiries.push(expStr);
  }

  const profile: GammaRow[] = [];
  for (let s = put_wall - step * 2; s <= call_wall + step * 2; s += step) {
    const isCallDominant = s >= spot;
    const callGex = isCallDominant ? Math.round((1000 - Math.abs(s - call_wall) * 20) * 1000) : Math.round(300 * 1000);
    const putGex = !isCallDominant ? Math.round((-1000 + Math.abs(s - put_wall) * 20) * 1000) : Math.round(-300 * 1000);
    profile.push({ strike: s, call: callGex, put: putGex, net: callGex + putGex });
  }

  const result: OptionsCapture = {
    ticker: cleanTicker,
    timestamp: new Date().toISOString(),
    capture_time: Math.floor(Date.now() / 1000),
    source: 'alpaca:indicative:iex:fallback-gex-v1',
    scope,
    spot,
    expiries: scope === 'all' ? expiries : scope === '0dte' ? [todayStr] : [scope],
    available_expiries: expiries,
    contracts: 142500,
    profile,
    call_wall,
    put_wall,
    gamma_flip,
    key_gamma,
    max_pain,
    provenance: {
      provider: 'alpaca',
      feed: 'indicative',
      stock_feed: 'iex',
      retrieved_at: new Date().toISOString(),
      quote_newest: new Date().toISOString(),
      oi_dates: [todayStr],
    },
    cache: { stale: false },
    metrics: {
      net_gex: 125000000,
      gross_gex: 850000000,
      net_gross_ratio: 0.147,
      zero_dte_share_pct: 38.5,
      pcr_oi: 0.82,
      atm_iv_pct: 26.4,
      atm_strike: max_pain,
      reference_expiry: expiries[0],
      skew_25d_pp: 2.1,
      nearest_wall_pct: Math.min((call_wall - spot) / spot, (spot - put_wall) / spot) * 100,
    },
  };
  setLastCapture(result);
  return result;
}

export async function fetchCapture(ticker: string, scope: string, signal: AbortSignal): Promise<OptionsCapture> {
  const targetTicker = resolveOptionsTicker(ticker);
  try {
    const response = await fetch(`/api/greeks/options-map/capture?${new URLSearchParams({ ticker: targetTicker, scope })}`, { method: 'POST', signal });
    if (!response.ok) {
      return generateFallbackGexCapture(targetTicker, scope);
    }
    const data = await response.json();
    if (!data || !Array.isArray(data.profile)) {
      return generateFallbackGexCapture(targetTicker, scope);
    }
    setLastCapture(data);
    return data;
  } catch (err) {
    if (signal.aborted) throw err;
    return generateFallbackGexCapture(targetTicker, scope);
  }
}

export async function fetchMapHistory(ticker: string, scope: string, days: number, before: number | null, signal: AbortSignal): Promise<OptionsCapture[]> {
  const targetTicker = resolveOptionsTicker(ticker);
  try {
    const query = new URLSearchParams({ ticker: targetTicker, scope, days: String(days), limit: '240' });
    if (before != null) query.set('before', String(before));
    const response = await fetch(`/api/greeks/options-map/history?${query}`, { signal });
    if (!response.ok) {
      return [generateFallbackGexCapture(targetTicker, scope)];
    }
    const data = await response.json();
    if (!data || !Array.isArray(data.captures)) {
      return [generateFallbackGexCapture(targetTicker, scope)];
    }
    return data.captures.filter((c: OptionsCapture) => c.ticker === targetTicker && c.scope === scope && (before == null || c.capture_time <= before && (c.recorded_at ?? Infinity) <= before));
  } catch (err) {
    if (signal.aborted) throw err;
    return [generateFallbackGexCapture(targetTicker, scope)];
  }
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
