// Server-only adapter. Never import this module from a client component.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AlpacaFeed, Bar, Dataset, Instrument, Interval, StockQuote, StockSnapshot, StockTrade, normalizeBars } from './types';

export function alpacaCredentials() {
  if (typeof window !== 'undefined') throw new Error('Alpaca credentials are server-only');
  const local: Record<string, string> = {};
  try {
    for (const line of readFileSync(resolve(process.cwd(), '../python/.env.alpaca'), 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (match) local[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  } catch { /* Process environment can supply credentials in deployments. */ }
  const key = process.env.APCA_API_KEY_ID || local.APCA_API_KEY_ID;
  const secret = process.env.APCA_API_SECRET_KEY || local.APCA_API_SECRET_KEY;
  const account = process.env.ALPACA_ACCOUNT_ENV || local.ALPACA_ACCOUNT_ENV || 'paper';
  if (!key || !secret) throw new Error('Configure APCA_API_KEY_ID and APCA_API_SECRET_KEY in python/.env.alpaca on the server.');
  if (!['paper', 'live'].includes(account)) throw new Error('ALPACA_ACCOUNT_ENV must be paper or live.');
  return { key, secret, account };
}

export async function alpacaGet(path: string, params: URLSearchParams, trading = false): Promise<any> {
  const credentials = alpacaCredentials();
  const host = trading ? (credentials.account === 'paper' ? 'https://paper-api.alpaca.markets' : 'https://api.alpaca.markets') : 'https://data.alpaca.markets';
  const response = await fetch(`${host}${path}?${params}`, {
    headers: { 'APCA-API-KEY-ID': credentials.key, 'APCA-API-SECRET-KEY': credentials.secret },
    signal: AbortSignal.timeout(15000), redirect: 'error', cache: 'no-store',
  });
  if (!response.ok) {
    // Do not echo upstream response bodies, URLs or credentials to the browser.
    const hint = response.status === 403 ? 'Feed access denied. Select an entitled feed; no automatic fallback.' : response.status === 401 ? 'Check the server credentials and account environment.' : response.status === 429 ? 'Rate limit reached. Retry shortly.' : 'Provider request failed. Retry shortly.';
    throw new Error(`Alpaca ${response.status}: ${hint}`);
  }
  return response.json();
}

const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : NaN;
export function alpacaBar(row: Record<string, unknown>): Bar {
  return { time: Date.parse(String(row.t)) / 1000, open: number(row.o), high: number(row.h), low: number(row.l), close: number(row.c), volume: number(row.v), ...(Number.isFinite(number(row.vw)) ? { vwap: number(row.vw) } : {}), ...(Number.isFinite(number(row.n)) ? { trades: number(row.n) } : {}) };
}
export function alpacaQuote(row: Record<string, unknown>): StockQuote | undefined {
  const quote = { bid: number(row.bp), ask: number(row.ap), bidSize: number(row.bs), askSize: number(row.as), time: Date.parse(String(row.t)) / 1000 };
  return Object.values(quote).every(Number.isFinite) && quote.bid > 0 && quote.ask >= quote.bid && quote.bidSize >= 0 && quote.askSize >= 0 && quote.time > 0 ? quote : undefined;
}
export function alpacaTrade(row: Record<string, unknown>): StockTrade | undefined {
  const trade = { price: number(row.p), size: number(row.s), time: Date.parse(String(row.t)) / 1000 };
  return Object.values(trade).every(Number.isFinite) && trade.price > 0 && trade.size >= 0 && trade.time > 0 ? trade : undefined;
}

const notes: Record<AlpacaFeed, string> = {
  iex: 'IEX single-exchange prices and volume, not consolidated market coverage',
  sip: 'SIP consolidated US equities · real-time entitlement required',
  delayed_sip: 'SIP history ends 16 minutes before capture · delayed stream',
  boats: 'BOATS overnight only, 20:00–04:00 America/New_York · real-time entitlement required',
  overnight: 'BOATS historical bars end 16 minutes before capture · overnight quotes are indicative; trades delayed/modified',
};
export function alpacaFeedNote(feed: AlpacaFeed) { return notes[feed]; }

export async function getAlpacaSnapshot(symbol: string, feed: AlpacaFeed): Promise<StockSnapshot> {
  if (feed === 'delayed_sip') return { note: 'Latest REST snapshot is not requested for delayed SIP; observations arrive through the delayed stream.' };
  try {
    const raw = await alpacaGet(`/v2/stocks/${encodeURIComponent(symbol)}/snapshot`, new URLSearchParams({ feed }));
    return { quote: raw.latestQuote ? alpacaQuote(raw.latestQuote) : undefined, trade: raw.latestTrade ? alpacaTrade(raw.latestTrade) : undefined };
  } catch (error) { return { note: error instanceof Error ? error.message : 'Snapshot unavailable' }; }
}

export async function getAlpacaBars(instrument: Instrument, interval: Interval): Promise<Dataset> {
  const feed = instrument.feed || 'iex';
  const delayed = feed === 'delayed_sip' || feed === 'overnight';
  const end = Date.now() - (delayed ? 16 * 60000 : 0);
  const days = { '1m': 7, '5m': 30, '15m': 60, '1h': 180, '4h': 365, '1d': 5 * 365 }[interval];
  const timeframe = { '1m': '1Min', '5m': '5Min', '15m': '15Min', '1h': '1Hour', '4h': '4Hour', '1d': '1Day' }[interval];
  const params = new URLSearchParams({ symbols: instrument.symbol, timeframe, feed: feed === 'overnight' ? 'boats' : feed === 'delayed_sip' ? 'sip' : feed, adjustment: 'raw', start: new Date(end - days * 86400000).toISOString(), end: new Date(end).toISOString(), sort: 'desc', limit: '10000' });
  const bars: Bar[] = []; const tokens = new Set<string>(); let capped = false;
  for (let page = 0; page < 20; page++) {
    const raw = await alpacaGet('/v2/stocks/bars', params);
    const rows = raw.bars?.[instrument.symbol] ?? [];
    if (!Array.isArray(rows)) throw new Error('Alpaca returned invalid candle history');
    bars.push(...normalizeBars(rows.map(alpacaBar)));
    const token = raw.next_page_token;
    if (!token) break;
    if (bars.length >= 20000) { capped = true; break; }
    if (tokens.has(token) || page === 19) throw new Error('Alpaca candle pagination incomplete. Retry with a shorter timeframe.');
    tokens.add(token); params.set('page_token', token);
  }
  const normalized = normalizeBars(bars).slice(-20000);
  if (!normalized.length) throw new Error(`No ${feed.toUpperCase()} candles for ${instrument.symbol} in this window. Overnight availability and feed coverage vary by symbol.`);
  return { bars: normalized, timezone: 'America/New_York', currency: 'USD', asOf: Date.now(), stock: await getAlpacaSnapshot(instrument.symbol, feed), note: `Alpaca · ${notes[feed]} · native ${timeframe} · raw OHLC · volume in shares · ${days}-day request${capped ? ', capped at latest 20,000 bars' : ''} · only sessions returned by this feed; no filled gaps or combined 24h series` };
}

let catalog: { expires: number; account: string; rows: Instrument[] } | undefined;
let catalogPending: Promise<Instrument[]> | undefined;
export function alpacaAsset(a: Record<string, any>): Instrument {
  const flag = (name: string): boolean | undefined => typeof a[name] === 'boolean' ? a[name] : Array.isArray(a.attributes) ? a.attributes.includes(name) : undefined;
  return { provider: 'alpaca', symbol: a.symbol, name: a.name || a.symbol, venue: a.exchange, overnightTradable: flag('overnight_tradable'), overnightHalted: flag('overnight_halted') };
}
export async function getAlpacaCatalog(): Promise<Instrument[]> {
  const { account } = alpacaCredentials();
  if (catalog && catalog.account === account && catalog.expires > Date.now()) return catalog.rows;
  if (catalogPending) return catalogPending;
  catalogPending = (async () => {
    const rows = await alpacaGet('/v2/assets', new URLSearchParams({ status: 'active', asset_class: 'us_equity' }), true);
    if (!Array.isArray(rows)) throw new Error('Alpaca asset catalog unavailable');
    const result: Instrument[] = rows.filter(a => a.status === 'active' && a.class === 'us_equity' && typeof a.symbol === 'string' && /^[A-Z][A-Z0-9.-]{0,19}$/.test(a.symbol)).map(alpacaAsset);
    catalog = { expires: Date.now() + 5 * 60000, account, rows: result }; return result;
  })();
  try { return await catalogPending; } finally { catalogPending = undefined; }
}
