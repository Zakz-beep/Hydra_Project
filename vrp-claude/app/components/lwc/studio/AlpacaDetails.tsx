'use client';
import { useEffect, useState } from 'react';
import { ALPACA_LABELS, Bar, Instrument, StockSnapshot } from '../../../lib/chart-studio/types';

export default function AlpacaDetails({ instrument, stock, bar, replay }: { instrument: Instrument; stock?: StockSnapshot; bar?: Bar; replay?: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const fmt = (value?: number) => value == null ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 4 });
  const age = (time?: number) => time ? `${Math.max(0, Math.floor(now / 1000 - time)).toLocaleString()}s ago` : 'Unavailable';
  const quote = stock?.quote; const trade = stock?.trade; const feed = instrument.feed || 'iex';
  return <section className="cs-alpaca-details" aria-label="Alpaca market data">
    <div className="cs-section-heading"><span>ALPACA · {feed.toUpperCase()}</span></div>
    <p className="cs-muted">{ALPACA_LABELS[feed]}{instrument.overnightTradable === true ? ' · 24/5 eligible at catalog capture' : ''}{instrument.overnightHalted ? ' · overnight halted at catalog capture' : ''}</p>
    {replay ? <p className="cs-muted">Current quotes and trades are hidden during replay.</p> : <>
      <dl className="cs-data-details">
        <div><dt>Bid / ask</dt><dd>{fmt(quote?.bid)} / {fmt(quote?.ask)}</dd></div>
        <div><dt>Spread ($)</dt><dd>{quote ? fmt(quote.ask - quote.bid) : '—'}</dd></div>
        <div><dt>Size (round lots)</dt><dd>{fmt(quote?.bidSize)} / {fmt(quote?.askSize)}</dd></div>
        <div><dt>Quote age</dt><dd>{age(quote?.time)}</dd></div>
        <div><dt>Last trade / shares</dt><dd>{fmt(trade?.price)} / {fmt(trade?.size)}</dd></div>
        <div><dt>Trade age</dt><dd>{age(trade?.time)}</dd></div>
      </dl>
      <p className="cs-muted">{feed === 'overnight' ? 'Indicative quote; delayed/modified trade. Historical candles use delayed BOATS.' : feed === 'delayed_sip' ? 'Delayed observations; not current executable prices.' : 'Observation age is separate from connection status. No aggressor side or L2 book is supplied.'}</p>
      {stock?.note && <p className="cs-muted" role="status">{stock.note}</p>}
    </>}
    <dl className="cs-data-details"><div><dt>Last bar VWAP</dt><dd>{fmt(bar?.vwap)}</dd></div><div><dt>Last bar trades</dt><dd>{fmt(bar?.trades)}</dd></div><div><dt>Last candle (ET)</dt><dd>{bar ? new Date(bar.time * 1000).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}</dd></div></dl>
  </section>;
}
