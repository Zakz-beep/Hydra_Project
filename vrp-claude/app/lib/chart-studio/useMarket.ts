'use client';
import { useEffect, useState } from 'react';
import { Bar, Dataset, Instrument, Interval, MarketContext, StockSnapshot, keyOf, marketQuery, mergeBar } from './types';
const mergeStock = (old: StockSnapshot | undefined, next: StockSnapshot | undefined): StockSnapshot => ({ ...old, ...next, quote: (old?.quote?.time || 0) > (next?.quote?.time || 0) ? old?.quote : next?.quote || old?.quote, trade: (old?.trade?.time || 0) > (next?.trade?.time || 0) ? old?.trade : next?.trade || old?.trade });
export function useMarket(instrument: Instrument, interval: Interval, refresh: number) {
  const [data, setData] = useState<(Dataset & { _key: string }) | null>(null);
  const requestKey = `${keyOf(instrument)}:${interval}`;
  const [status, setStatus] = useState('Loading');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true; let loaded = false; let buffer: Bar[] = []; let controller = new AbortController(); let poll: ReturnType<typeof setInterval>; let market: MarketContext | undefined;
    const query = marketQuery(instrument, interval);
    let stock: StockSnapshot | undefined; let streamStatus = 'Connecting'; let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    setData(null); setStatus('Loading'); setError('');
    async function load() {
      controller.abort(); controller = new AbortController(); const own = controller;
      loaded = false;
      try {
        const response = await fetch(`/api/chart-studio/bars?${query}`, { signal: own.signal });
        const result = await response.json(); if (!response.ok) throw new Error(result.error || 'History unavailable');
        if (!active || own.signal.aborted) return;
        for (const bar of buffer) result.bars = mergeBar(result.bars, bar);
        stock = mergeStock(stock, result.stock);
        buffer = []; loaded = true; setData({ ...result, market, stock, _key: requestKey }); setError('');
        setStatus(instrument.provider === 'yahoo' ? 'Snapshot · 20s' : instrument.provider === 'alpaca' ? streamStatus : 'Connected');
      } catch (e) { if (active && !own.signal.aborted) { setError(e instanceof Error ? e.message : 'Data unavailable'); setStatus('Stale / unavailable'); loaded = true; } }
    }
    void load();
    let source: EventSource | undefined;
    if (instrument.provider !== 'yahoo') {
      source = new EventSource(`/api/chart-studio/stream?${query}`);
      source.onmessage = event => {
        if (!active) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'bar') {
            if (!loaded) { buffer.push(msg.bar); buffer = buffer.slice(-5000); }
            else setData(previous => previous ? { ...previous, bars: mergeBar(previous.bars, msg.bar), asOf: Date.now() } : previous);
            setStatus('Live');
          } else if (msg.type === 'stock') { stock = mergeStock(stock, msg.stock); setData(previous => previous ? { ...previous, stock } : previous); }
          else if (msg.type === 'refresh' && !refreshTimer) { refreshTimer = setTimeout(() => { refreshTimer = undefined; if (active) void load(); }, 11000); }
          else if (msg.type === 'context') { market = msg.market; setData(previous => previous ? { ...previous, market } : previous); }
          else if (msg.type === 'status') { streamStatus = msg.status; setStatus(msg.status); if (msg.status === 'Connected') void load(); }
        } catch { setError('Invalid market update'); }
      };
      source.onerror = () => { if (active) { streamStatus = 'Reconnecting'; setStatus(streamStatus); } };
      poll = setInterval(() => { if (active) void load(); }, 60000);
    } else poll = setInterval(() => { if (active) void load(); }, 20000);
    return () => { active = false; controller.abort(); source?.close(); clearInterval(poll); clearTimeout(refreshTimer); };
  }, [instrument.provider, instrument.symbol, instrument.feed, interval, refresh, requestKey]);
  return { data: data?._key === requestKey ? data : null, status, error };
}
