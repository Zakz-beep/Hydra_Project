export type DealerProfile = 'short_puts' | 'short_calls' | 'short_both' | 'long_puts';

export interface VannaHotspot {
  expiry: string;
  strike: number;
  hedge_shares: number;
  hedge_notional: number;
  contracts: number;
  oi: number;
}

export interface VannaScenario {
  ticker: string;
  snapshot_timestamp: string;
  spot: number;
  expiry: string;
  shock_pp: number;
  profile: DealerProfile;
  participation: number;
  total_hedge_shares: number;
  total_hedge_notional: number;
  peak_strike: VannaHotspot;
  hotspots: VannaHotspot[];
  by_expiry: { expiry: string; hedge_shares: number; hedge_notional: number }[];
  eligible_contracts: number;
  excluded_by_scenario: number;
  quote_newest: string | null;
  oi_dates: string[];
  basis: string;
}

export interface IvWatch {
  symbol: string;
  feed: string;
  stock_feed: string;
  captured_at: string;
  quote_timestamp: string | null;
  spot_timestamp: string | null;
  spot: number | null;
  bid: number | null;
  ask: number | null;
  mid?: number;
  iv: number | null;
  native_iv: number | null;
  reason: string | null;
  basis: string;
}

type QuoteInput = { bid: number; ask: number; timestamp: string };

function normalCdf(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.2316419 * z);
  const polynomial = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const lower = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) * polynomial;
  return x >= 0 ? 1 - lower : lower;
}

function bsmPrice(spot: number, strike: number, years: number, rate: number, iv: number, side: 'call' | 'put'): number {
  const root = Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate + iv * iv / 2) * years) / (iv * root);
  const d2 = d1 - iv * root;
  const discounted = strike * Math.exp(-rate * years);
  return side === 'call'
    ? spot * normalCdf(d1) - discounted * normalCdf(d2)
    : discounted * normalCdf(-d2) - spot * normalCdf(-d1);
}

/** Quote-event IV uses a sampled spot. It is unavailable when observations diverge. */
export function streamQuoteIv(
  quote: QuoteInput, spot: number, spotTimestamp: string, strike: number, dte: number,
  rate: number, side: 'call' | 'put', now = Date.now(),
): number | null {
  const qt = Date.parse(quote.timestamp), st = Date.parse(spotTimestamp);
  if (![qt, st, spot, strike, dte, rate, quote.bid, quote.ask].every(Number.isFinite) ||
    spot <= 0 || strike <= 0 || dte < 0 || quote.bid <= 0 || quote.ask < quote.bid ||
    qt > now + 60_000 || st > now + 60_000 || now - qt > 120_000 || now - st > 120_000 ||
    Math.abs(qt - st) > 120_000) return null;
  const mid = (quote.bid + quote.ask) / 2;
  if ((quote.ask - quote.bid) / mid > .3) return null;
  const years = Math.max(dte, .5) / 365;
  const lowPrice = bsmPrice(spot, strike, years, rate, .01, side);
  const highPrice = bsmPrice(spot, strike, years, rate, 5, side);
  if (!(lowPrice + 1e-4 < mid && mid < highPrice - 1e-4)) return null;
  let low = .01, high = 5;
  for (let i = 0; i < 60; i++) {
    const probe = (low + high) / 2;
    if (bsmPrice(spot, strike, years, rate, probe, side) < mid) low = probe;
    else high = probe;
  }
  const result = (low + high) / 2;
  return Math.abs(bsmPrice(spot, strike, years, rate, result, side) - mid) <= .005 ? result : null;
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', signal });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : `Vanna request failed (${response.status}).`);
  return body as T;
}

export function loadVannaScenario(input: {
  ticker: string; expiry: string; shock: number; profile: DealerProfile; participation: number; snapshot: string;
}, signal?: AbortSignal): Promise<VannaScenario> {
  const params = new URLSearchParams({
    ticker: input.ticker, expiry: input.expiry, shock_pp: String(input.shock),
    profile: input.profile, participation: String(input.participation), snapshot: input.snapshot,
  });
  return getJson<VannaScenario>(`/api/greeks/vanna-lab?${params}`, signal);
}

export function loadIvWatch(symbol: string, signal?: AbortSignal): Promise<IvWatch> {
  return getJson<IvWatch>(`/api/greeks/vanna-lab/iv-watch?symbol=${encodeURIComponent(symbol)}`, signal);
}
