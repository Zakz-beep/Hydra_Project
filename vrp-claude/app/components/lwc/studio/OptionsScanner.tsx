'use client';
import { useEffect, useRef, useState } from 'react';
import { Instrument } from '../../../lib/chart-studio/types';
import { fetchCapture, fmt, money, OptionsCapture, ScanMetric, scanTickers, sortScan } from '../../../lib/chart-studio/optionsMap';

const columns: [ScanMetric, string][] = [['nearest_wall_pct', 'Wall distance %'], ['net_gex', 'Net GEX'], ['gross_gex', 'Gross GEX'], ['zero_dte_share_pct', '0DTE share %'], ['atm_iv_pct', 'ATM IV %'], ['skew_25d_pp', '25Δ skew pp'], ['pcr_oi', 'Put/call OI']];
export default function OptionsScanner({ instrument, watchlistSeed, disabled, onInstrument }: { instrument: Instrument; watchlistSeed: string; disabled: boolean; onInstrument: (i: Instrument) => void }) {
  const [input, setInput] = useState(() => { try { return localStorage.getItem('vrp.options-map.scan.v1') || `${/^[A-Z][A-Z0-9.-]{0,19}$/.test(watchlistSeed) && instrument.provider !== 'hyperliquid' ? watchlistSeed + ', ' : ''}SPY, QQQ, AAPL, NVDA`; } catch { return 'SPY, QQQ, AAPL, NVDA'; } });
  const [scope, setScope] = useState('all'); const [rows, setRows] = useState<OptionsCapture[]>([]); const [failures, setFailures] = useState<{ ticker: string; message: string }[]>([]);
  const [metric, setMetric] = useState<ScanMetric>('nearest_wall_pct'); const [descending, setDescending] = useState(false);
  const [running, setRunning] = useState(false); const [status, setStatus] = useState('Run a scan to capture the watchlist.');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { if (disabled) { controller.current?.abort(); setRunning(false); setRows([]); setFailures([]); setStatus('Scanner paused during replay.'); } }, [disabled]);
  async function run() {
    let tickers: string[]; try { tickers = scanTickers(input); } catch (e) { setStatus((e as Error).message); return; }
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    setRows([]); setFailures([]); setRunning(true);
    try { localStorage.setItem('vrp.options-map.scan.v1', tickers.join(', ')); } catch { /* Session input remains usable. */ }
    for (let i = 0; i < tickers.length; i++) {
      const ticker = tickers[i];
      if (request.signal.aborted) break;
      setStatus(`Capturing ${ticker} · ${i + 1}/${tickers.length}`);
      try { const row = await fetchCapture(ticker, scope, request.signal); if (!request.signal.aborted) setRows(old => [...old, row]); }
      catch (e) { if (!request.signal.aborted) setFailures(old => [...old, { ticker, message: e instanceof Error ? e.message : 'Capture failed' }]); }
    }
    if (controller.current === request && !request.signal.aborted) { setRunning(false); setStatus(`Finished ${tickers.length} symbols · results retain their individual capture times.`); }
  }
  function stop() { controller.current?.abort(); setRunning(false); setStatus('Stopped. Completed rows retained; remaining symbols were not requested.'); }
  function sort(key: ScanMetric) { if (metric === key) setDescending(v => !v); else { setMetric(key); setDescending(key !== 'nearest_wall_pct'); } }
  const sorted = sortScan(rows, metric, descending);
  return <div className="om-scanner">
    <div className="om-controls"><label className="om-watchlist">Symbols<input aria-label="Scanner symbols" value={input} maxLength={300} disabled={running} onChange={e => setInput(e.target.value)} placeholder="SPY, QQQ, AAPL" /></label><label>Scope<select aria-label="Scanner expiry scope" value={scope} disabled={running} onChange={e => { setScope(e.target.value); setRows([]); setFailures([]); }}><option value="all">All eligible expiries</option><option value="0dte">0DTE</option></select></label><button disabled={disabled || running} onClick={() => void run()}>Run scan</button>{running && <button onClick={stop}>Stop scan</button>}</div>
    <p className="om-message" role="status">{disabled ? 'Scanner paused during replay.' : status}</p>
    <div className="om-table-wrap"><table><thead><tr><th>Symbol / capture</th>{columns.map(([key, label]) => <th key={key} aria-sort={metric === key ? descending ? 'descending' : 'ascending' : 'none'}><button onClick={() => sort(key)}>{label}{metric === key ? descending ? ' ↓' : ' ↑' : ''}</button></th>)}<th>IV reference / provenance</th></tr></thead><tbody>{sorted.map(row => <tr key={row.ticker}><td><button disabled={disabled} onClick={() => onInstrument({ provider: 'alpaca', symbol: row.ticker, name: row.ticker, feed: instrument.provider === 'alpaca' ? instrument.feed || 'iex' : 'iex' })}>{row.ticker} ↗</button><small>{new Date(row.capture_time * 1000).toLocaleString()}{row.cache.stale || Date.now() / 1000 - row.capture_time > 600 ? ' · STALE' : ''}</small><small>{row.scope} · {row.contracts} contracts</small></td>{columns.map(([key]) => <td key={key}>{key === 'net_gex' || key === 'gross_gex' ? money(row.metrics[key]) : fmt(row.metrics[key])}</td>)}<td><span>{row.metrics.reference_expiry || '—'} · ATM {fmt(row.metrics.atm_strike)}</span><small>{row.provenance.feed} / {row.provenance.stock_feed} · OI {row.provenance.oi_dates?.join(', ') || 'unknown'}</small><small>Quote newest {row.provenance.quote_newest ? new Date(row.provenance.quote_newest).toLocaleString() : 'unknown'}</small>{row.archive_warning && <small className="om-error">{row.archive_warning}</small>}</td></tr>)}</tbody></table></div>
    {failures.map(f => <p className="om-error" role="alert" key={f.ticker}>{f.ticker}: {f.message}</p>)}
    <p className="om-footnote">Call-positive / put-negative model GEX · USD per 1% spot move. Explicit scan · up to 12 symbols · sequential captures, not a synchronized market snapshot. Click column headers to rank; missing metrics sort last. ATM IV pairs calls/puts at the nearest common strike in the earliest eligible expiry; skew uses the nearest absolute 25Δ contract on each side within ±15Δ. 0DTE share is gross gamma in the selected universe. No IV rank, inferred trade direction, or prediction of returns. Captures are stored in the same local archive.</p>
  </div>;
}


