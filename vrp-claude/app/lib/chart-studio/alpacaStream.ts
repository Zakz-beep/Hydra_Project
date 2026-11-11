import { alpacaCredentials, alpacaQuote, alpacaTrade } from './alpaca';
import { AlpacaFeed, StockSnapshot } from './types';

type Listener = (message: object) => void;
type Channel = { listeners: Set<Listener>; stock: StockSnapshot; dirty: boolean };
type Hub = { channels: Map<string, Channel>; socket: WebSocket | null; authenticated: boolean; status: string; stopped: boolean; attempts: number; retry?: ReturnType<typeof setTimeout>; authTimer?: ReturnType<typeof setTimeout>; flush?: ReturnType<typeof setInterval> };
const hubs = new Map<AlpacaFeed, Hub>();
const channels = (symbols: string[], feed: AlpacaFeed) => ({ quotes: symbols, trades: symbols, bars: symbols, ...(feed === 'overnight' || feed === 'boats' ? {} : { updatedBars: symbols }) });

// One authenticated connection per feed, shared by all symbols/timeframes/clients.
// Native REST bars remain authoritative: trades/quotes never manufacture OHLCV.
export function subscribeAlpaca(symbol: string, feed: AlpacaFeed, listener: Listener) {
  const credentials = alpacaCredentials();
  let hub = hubs.get(feed);
  if (!hub) {
    hub = { channels: new Map(), socket: null, authenticated: false, stopped: false, status: 'Connecting', attempts: 0 };
    hubs.set(feed, hub);
  }
  const h = hub;
  if (!h.channels.has(symbol) && h.channels.size >= 30) throw new Error('Alpaca stream symbol limit reached. Close an unused chart.');
  const existing = h.channels.get(symbol);
  const channel = existing || { listeners: new Set<Listener>(), stock: {}, dirty: false };
  channel.listeners.add(listener); h.channels.set(symbol, channel);
  listener({ type: 'status', status: h.status });
  if (channel.stock.quote || channel.stock.trade) listener({ type: 'stock', stock: channel.stock });
  const broadcast = (message: object) => h.channels.forEach(c => c.listeners.forEach(fn => fn(message)));
  const status = (value: string) => { h.status = value; broadcast({ type: 'status', status: value }); };
  const connect = () => {
    if (h.stopped || !h.channels.size) return;
    h.authenticated = false; status('Connecting');
    const version = feed === 'boats' || feed === 'overnight' ? 'v1beta1' : 'v2';
    const ws = new WebSocket(`wss://stream.data.alpaca.markets/${version}/${feed}`); h.socket = ws;
    h.authTimer = setTimeout(() => ws.close(), 20000);
    ws.onopen = () => ws.send(JSON.stringify({ action: 'auth', key: credentials.key, secret: credentials.secret }));
    ws.onmessage = event => {
      if (h.stopped) return;
      try {
        const messages = JSON.parse(String(event.data));
        if (!Array.isArray(messages)) return;
        for (const msg of messages) {
          if (msg.T === 'success' && msg.msg === 'authenticated') {
            h.authenticated = true;
            ws.send(JSON.stringify({ action: 'subscribe', ...channels(Array.from(h.channels.keys()), feed) }));
            status('Subscribing');
          } else if (msg.T === 'subscription') {
            clearTimeout(h.authTimer); h.attempts = 0;
            if (h.status !== 'Connected') status('Connected');
          } else if (msg.T === 'error') {
            // Auth, entitlement, connection and symbol limits require user action.
            h.stopped = true;
            status(`Alpaca stream unavailable (${Number(msg.code) || 'error'}). Check feed entitlement / connection limit; REST history remains available.`);
            ws.close();
          } else if (typeof msg.S === 'string') {
            const c = h.channels.get(msg.S); if (!c) continue;
            if (msg.T === 'q') { const quote = alpacaQuote(msg); if (quote && (!c.stock.quote || quote.time >= c.stock.quote.time)) { c.stock.quote = quote; c.dirty = true; } }
            if (msg.T === 't') { const trade = alpacaTrade(msg); if (trade && (!c.stock.trade || trade.time >= c.stock.trade.time)) { c.stock.trade = trade; c.dirty = true; } }
            if (msg.T === 'b' || msg.T === 'u' || msg.T === 'c' || msg.T === 'x') c.listeners.forEach(fn => fn({ type: 'refresh' }));
          }
        }
      } catch { /* Ignore malformed control frames; never expose upstream payloads. */ }
    };
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      clearTimeout(h.authTimer); h.authenticated = false;
      if (h.stopped || !h.channels.size) return;
      status('Reconnecting · possible observation gap');
      h.retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(h.attempts++, 5)));
    };
  };
  if (!h.socket) {
    h.flush = setInterval(() => h.channels.forEach(c => {
      if (c.dirty) { c.dirty = false; c.listeners.forEach(fn => fn({ type: 'stock', stock: { ...c.stock } })); }
    }), 500);
    connect();
  } else if (!existing && h.authenticated && !h.stopped) h.socket.send(JSON.stringify({ action: 'subscribe', ...channels([symbol], feed) }));
  let removed = false;
  return () => {
    if (removed) return; removed = true;
    channel.listeners.delete(listener);
    if (!channel.listeners.size) {
      h.channels.delete(symbol);
      if (h.authenticated && !h.stopped && h.socket?.readyState === WebSocket.OPEN) h.socket.send(JSON.stringify({ action: 'unsubscribe', ...channels([symbol], feed) }));
    }
    if (!h.channels.size) {
      h.stopped = true; clearTimeout(h.retry); clearTimeout(h.authTimer); clearInterval(h.flush); h.socket?.close(); hubs.delete(feed);
    }
  };
}
