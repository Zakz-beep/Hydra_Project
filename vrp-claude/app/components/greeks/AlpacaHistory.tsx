'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlpacaHistoryStatus, AlpacaPriceHistory, ContractDiscovery, HISTORY_INTERVALS, HistoryParameters, comparePrices, dateOffset, historyCsv, historyRequest, priceSummary } from '../../lib/alpacaHistory';
import ContractChart from './ContractChart';
import AlpacaHistoryComparison from './AlpacaHistoryComparison';
import './alpacaHistory.css';

const fmt = (n?: number | null, digits = 2) => n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: digits });
const queryKey = (p: HistoryParameters) => [p.ticker, [...p.symbols].sort().join(','), p.start, p.end, p.interval, p.underlying, p.stock_feed].join('|');
function download(name: string, text: string, mime: string) { const url = URL.createObjectURL(new Blob([text], { type: mime })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }

export default function AlpacaHistory({ ticker }: { ticker: string }) {
  const [status, setStatus] = useState<AlpacaHistoryStatus | null>(null); const [statusError, setStatusError] = useState(''); const [statusVersion, setStatusVersion] = useState(0);
  const [start, setStart] = useState(''); const [end, setEnd] = useState(''); const [interval, setInterval] = useState<HistoryParameters['interval']>('1Day');
  const [expiry, setExpiry] = useState(''); const [side, setSide] = useState('all'); const [strikeMin, setStrikeMin] = useState(''); const [strikeMax, setStrikeMax] = useState('');
  const [symbols, setSymbols] = useState<string[]>([]); const [manual, setManual] = useState(''); const [underlying, setUnderlying] = useState(true); const [feed, setFeed] = useState<'iex' | 'sip'>('iex');
  const [catalog, setCatalog] = useState<ContractDiscovery | null>(null); const [catalogFilter, setCatalogFilter] = useState('');
  const [result, setResult] = useState<AlpacaPriceHistory | null>(null); const [active, setActive] = useState(''); const [tab, setTab] = useState('Candles');
  const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [cursor, setCursor] = useState<number | null>(null); const request = useRef<AbortController | null>(null); const initialized = useRef(false);
  const supported = /^[A-Z][A-Z0-9.]{0,5}$/.test(ticker);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!supported) return;
    const controller = new AbortController(); setStatusError('');
    historyRequest<AlpacaHistoryStatus>(`status?ticker=${encodeURIComponent(ticker)}`, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setStatus(data);
      if (!initialized.current) {
        initialized.current = true; setEnd(data.latest_date); setStart(dateOffset(data.latest_date, -13)); setFeed(data.stock_feed === 'sip' ? 'sip' : 'iex');
        const day = new Date(`${data.latest_date}T12:00:00Z`).getUTCDay(); setExpiry(dateOffset(data.latest_date, (5 - day + 7) % 7));
      }
    }).catch(e => { if (!controller.signal.aborted) setStatusError(e.message); });
    return () => controller.abort();
  }, [ticker, supported, statusVersion]);
  const draft: HistoryParameters = { ticker, symbols, start, end, interval, underlying, stock_feed: feed };
  const dirty = result && queryKey(result.parameters) !== queryKey(draft);
  function addSymbol(symbol: string) { setSymbols(old => old.includes(symbol) ? old : old.length < 4 ? [...old, symbol] : old); }
  function addManual() {
    const values = manual.toUpperCase().split(/[\s,;]+/).filter(Boolean);
    const next = Array.from(new Set([...symbols, ...values]));
    if (next.length > 4 || values.some(s => !/^[A-Z][A-Z0-9.]{0,5}\d{6}[CP]\d{8}$/.test(s) || s.slice(0, -15) !== ticker)) { setError(`Enter at most four OCC contracts with the exact ${ticker} root.`); return; }
    setSymbols(next); setManual(''); setError('');
  }
  async function searchContracts() {
    request.current?.abort(); const controller = new AbortController(); request.current = controller; setBusy('catalog'); setError(''); setCatalog(null); setMessage('');
    const query = new URLSearchParams({ ticker, expiry, side }); if (strikeMin) query.set('strike_min', strikeMin); if (strikeMax) query.set('strike_max', strikeMax);
    try { const data = await historyRequest<ContractDiscovery>(`contracts?${query}`, controller.signal); if (!controller.signal.aborted) setCatalog(data); }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Contract discovery failed'); }
    finally { if (request.current === controller && !controller.signal.aborted) setBusy(''); }
  }
  async function load(refresh = false, saved?: HistoryParameters) {
    const parameters = saved || draft;
    request.current?.abort(); const controller = new AbortController(); request.current = controller; setBusy('history'); setError(''); setMessage('');
    try {
      const data = await historyRequest<AlpacaPriceHistory>('prices', controller.signal, { ...parameters, refresh });
      if (!controller.signal.aborted) {
        if (data.provider !== 'alpaca' || data.parameters.ticker !== ticker || queryKey(data.parameters) !== queryKey(parameters)) throw new Error('Historical response identity mismatch.');
        setResult(data); setActive(data.series.find(s => s.bars.length)?.symbol || data.series[0]?.symbol || ''); setCursor(null); setStatusVersion(v => v + 1);
      }
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'History unavailable'); }
    finally { if (request.current === controller && !controller.signal.aborted) setBusy(''); }
  }
  function stop() { request.current?.abort(); setBusy(''); setMessage('Request cancelled. An already-started server fetch may finish and populate the local cache.'); }
  function restore(p: HistoryParameters) { setSymbols(p.symbols); setStart(p.start); setEnd(p.end); setInterval(p.interval); setUnderlying(p.underlying); setFeed(p.stock_feed); void load(false, p); }
  const selected = result?.series.find(s => s.symbol === active);
  const visibleBars = useMemo(() => selected?.bars.filter(b => cursor == null || b.time <= cursor) || [], [selected, cursor]);
  const summary = useMemo(() => priceSummary(visibleBars), [visibleBars]);
  const comparison = useMemo(() => comparePrices(result ? [...result.series, ...(result.underlying?.bars.length ? [result.underlying] : [])] : [], cursor), [result, cursor]);
  const times = useMemo(() => Array.from(new Set(result?.series.flatMap(s => s.bars.map(b => b.time)) || [])).sort((a, b) => a - b), [result]);
  const catalogRows = catalog?.contracts.filter(c => `${c.symbol} ${c.side} ${c.strike}`.toLowerCase().includes(catalogFilter.toLowerCase())) || [];
  return <section className="ah-panel" aria-label="Alpaca History">
    <header className="ah-heading"><div><span className="ah-eyebrow">ALPACA / HISTORICAL RESEARCH</span><h2>Option price history <span>{ticker}</span></h2><p>Explore contract premiums, volume and the underlying across completed market dates.</p></div><span className="ah-badge">BARS + VOLUME</span></header>
    <div className="ah-capabilities"><span>Historical options since Feb 2024</span><span>Expired contract discovery</span><span>Up to 4 contracts</span><span>Local query cache</span></div>
    <p className="ah-note">Historical OI, IV and Greeks are unavailable in this workspace. GEX/strategy backtests remain in MarketData; the Alpaca snapshot archive is a separate dataset. Historical bars have no indicative/OPRA selector.</p>
    {!supported ? <p role="alert" className="ah-error">Choose a standard US equity/ETF root such as SPY or QQQ. Index/perpetual symbols are not mapped to a different security.</p> : <>
      {statusError && <p role="alert" className="ah-error">{statusError}</p>}
      {status && !status.credentials_configured && <p className="ah-error">Configure the existing server file python/.env.alpaca to fetch new data. Previously cached queries remain readable.</p>}
      <div className="ah-controls"><label>From<input aria-label="Alpaca history start" type="date" value={start} min={status?.earliest_date || '2024-02-01'} max={end || undefined} onChange={e => setStart(e.target.value)} /></label><label>Through<input aria-label="Alpaca history end" type="date" value={end} min={start || undefined} max={status?.latest_date} onChange={e => setEnd(e.target.value)} /></label><label>Bar size<select aria-label="Alpaca history interval" value={interval} onChange={e => setInterval(e.target.value as typeof interval)}>{Object.keys(HISTORY_INTERVALS).map(t => <option key={t}>{t}</option>)}</select></label><label className="ah-checkbox"><input type="checkbox" checked={underlying} onChange={e => setUnderlying(e.target.checked)} />Include underlying</label><label>Stock feed<select aria-label="Historical stock feed" value={feed} onChange={e => setFeed(e.target.value as typeof feed)} disabled={!underlying}><option value="iex">IEX · one exchange</option><option value="sip">SIP · entitlement required</option></select></label></div>
      <div className="ah-controls ah-presets"><span>Window:</span>{[5, 20, 60, 250].map(days => <button key={days} disabled={!end || days > HISTORY_INTERVALS[interval]} onClick={() => setStart(dateOffset(end, -days + 1))}>{days} days</button>)}<small>Maximum {HISTORY_INTERVALS[interval]} calendar days / request · complete New York dates only</small></div>
      <details className="ah-discovery" open><summary>Find contracts · active and expired</summary><div className="ah-controls"><label>Exact expiry<input aria-label="Historical contract expiry" type="date" value={expiry} min="2024-02-01" onChange={e => setExpiry(e.target.value)} /></label><label>Type<select aria-label="Historical contract side" value={side} onChange={e => setSide(e.target.value)}><option value="all">Calls + puts</option><option value="call">Calls</option><option value="put">Puts</option></select></label><label>Strike min<input aria-label="Historical strike minimum" type="number" min="0.001" step="any" value={strikeMin} placeholder="Any" onChange={e => setStrikeMin(e.target.value)} /></label><label>Strike max<input aria-label="Historical strike maximum" type="number" min="0.001" step="any" value={strikeMax} placeholder="Any" onChange={e => setStrikeMax(e.target.value)} /></label><button disabled={!!busy || !expiry} onClick={() => void searchContracts()}>{busy === 'catalog' ? 'Searching…' : 'Find contracts'}</button></div>
        {catalog && <><p className="ah-note">{catalog.ticker} · expiry {catalog.expiry} · {catalog.contracts.length} contracts · {catalog.excluded} excluded · catalog captured {new Date(catalog.captured_at).toLocaleString()}. Current catalog metadata is not historical OI.</p><input className="ah-filter" aria-label="Filter historical contracts" value={catalogFilter} onChange={e => setCatalogFilter(e.target.value)} placeholder="Filter symbol, strike or side…" /><div className="ah-catalog">{catalogRows.slice(0, 300).map(c => <button key={c.symbol} aria-pressed={symbols.includes(c.symbol)} disabled={symbols.length >= 4 && !symbols.includes(c.symbol)} onClick={() => symbols.includes(c.symbol) ? setSymbols(old => old.filter(s => s !== c.symbol)) : addSymbol(c.symbol)}><strong>{fmt(c.strike)} {c.side.toUpperCase()}</strong><span>{c.symbol}</span><small>{c.status}</small></button>)}{!catalogRows.length && <p className="ah-message">No matching contracts. Try another exact expiry or paste a known OCC symbol.</p>}</div>{catalogRows.length > 300 && <p className="ah-note">Showing 300 of {catalogRows.length}; narrow the strike/side filter.</p>}</>}
      </details>
      <div className="ah-controls"><label className="ah-manual">Add OCC symbols<input aria-label="Historical OCC symbols" value={manual} maxLength={120} placeholder={`${ticker}YYMMDDC########`} onChange={e => setManual(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addManual(); }} /></label><button onClick={addManual} disabled={!manual.trim()}>Add contracts</button></div>
      <div className="ah-selected">{symbols.map(s => <button key={s} onClick={() => setSymbols(old => old.filter(v => v !== s))} aria-label={`Remove ${s}`}>{s} <span>×</span></button>)}{!symbols.length && <span>Select or paste a contract to load history.</span>}</div>
      <div className="ah-controls ah-actions"><button className="ah-primary" disabled={!!busy || !symbols.length || !start || !end} onClick={() => void load()}>Load history</button><button disabled={!!busy || !symbols.length || !start || !end} onClick={() => void load(true)}>Refresh from Alpaca</button>{busy && <><span role="status">{busy === 'history' ? 'Loading complete paginated history…' : 'Searching contract catalog…'}</span><button onClick={stop}>Cancel request</button></>}<button onClick={() => setStatusVersion(v => v + 1)}>Refresh configuration</button></div>
      {error && <p className="ah-error" role="alert">{error}</p>}{message && <p className="ah-message" role="status">{message}</p>}
      {!!status?.cached_queries.length && <details className="ah-saved"><summary>Saved queries · {status.cached_queries.length}</summary>{status.cached_queries.map((q, i) => <button key={i} disabled={!!busy} onClick={() => restore(q.parameters)}>{q.parameters.start} → {q.parameters.end} · {q.parameters.interval} · {q.parameters.symbols.length} contracts · {q.parameters.underlying ? q.parameters.stock_feed : 'options only'}<small>{q.parameters.symbols.join(', ')} · {new Date(q.captured_at).toLocaleString()}</small></button>)}</details>}
    </>}
    {result && <div className="ah-results">
      <div className="ah-results-heading"><div><strong>{result.parameters.start} → {result.parameters.end}</strong><span>{result.parameters.interval} · {result.cache_hit ? 'LOCAL CACHE' : 'ALPACA RETRIEVAL'} · captured {new Date(result.captured_at).toLocaleString()}</span></div><div className="ah-controls"><button onClick={() => download(`${ticker}-alpaca-history.json`, JSON.stringify(result, null, 2), 'application/json')}>Export JSON</button><button onClick={() => download(`${ticker}-alpaca-history.csv`, historyCsv(result), 'text/csv')}>Export CSV</button></div></div>
      {dirty && <p className="ah-message">Inputs changed. Showing the last completed request above; load history to apply the new selection.</p>}
      {result.warnings.map((w, i) => <p key={i} role="alert" className="ah-error">{w}</p>)}
      <nav className="ah-tabs" aria-label="Alpaca history views">{['Candles', 'Compare', 'Coverage'].map(t => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</nav>
      <div className="ah-controls"><label>Contract<select aria-label="Chart historical contract" value={active} onChange={e => setActive(e.target.value)}>{result.series.map(s => <option key={s.symbol}>{s.symbol}</option>)}</select></label><button disabled={!times.length} onClick={() => setCursor(cursor == null ? times[0] : null)}>{cursor == null ? 'Start replay' : 'Exit replay'}</button>{cursor != null && <><input aria-label="Alpaca historical replay" type="range" min="0" max={Math.max(0, times.length - 1)} value={Math.max(0, times.indexOf(cursor))} onChange={e => setCursor(times[Number(e.target.value)])} /><time>{new Date(cursor * 1000).toLocaleString()}</time><button disabled={cursor === times.at(-1)} onClick={() => setCursor(times[Math.min(times.length - 1, times.indexOf(cursor) + 1)])}>Next bar</button></>}</div>
      {cursor != null && <p className="ah-note">Replay shows the full OHLC of each selected bar; its timestamp marks the bar start, not when its close became known. Exports and coverage describe the full loaded request.</p>}
      {tab === 'Candles' && <><div className="ah-metrics"><article><span>Observed price change</span><strong>{fmt(summary?.change)}{summary ? '%' : ''}</strong><small>first open → last close</small></article><article><span>Reported volume</span><strong>{fmt(summary?.volume, 0)}</strong><small>contracts in visible bars</small></article><article><span>Premium range</span><strong>{fmt(summary?.low)} – {fmt(summary?.high)}</strong><small>USD per option unit</small></article><article><span>Bars observed</span><strong>{visibleBars.length.toLocaleString()}</strong><small>no missing-bar fill</small></article></div><ContractChart bars={visibleBars} />{result.underlying && <details className="ah-underlying"><summary>Underlying price · {result.underlying.symbol} / {result.underlying.feed.toUpperCase()} · raw prices</summary><p className="ah-note">Underlying volume is shares. This chart uses its own native bars, including available extended-session observations.</p><ContractChart bars={result.underlying.bars.filter(b => cursor == null || b.time <= cursor)} /></details>}</>}
      {tab === 'Compare' && <AlpacaHistoryComparison data={comparison} />}
      {tab === 'Coverage' && <div className="ah-coverage">{[...result.series, ...(result.underlying ? [result.underlying] : [])].map(s => <article key={s.symbol}><h3>{s.symbol}</h3><p>{s.bars.length.toLocaleString()} bars · {s.coverage.sessions_with_bars}/{s.coverage.reference_sessions} reference sessions have observations · rejected {s.quality.rejected_rows}, duplicates {s.quality.duplicate_rows}</p><p className="ah-note">{s.coverage.basis}</p><details><summary>Sessions without bars ({s.coverage.sessions_without_bars.length})</summary><p>{s.coverage.sessions_without_bars.join(' · ') || 'None in the reference window.'}</p></details>{!!s.coverage.after_expiry_sessions.length && <p className="ah-note">After expiry, excluded from reference: {s.coverage.after_expiry_sessions.join(' · ')}</p>}</article>)}</div>}
      <details className="ah-methodology"><summary>Source, timestamps and research limits</summary><ul>{result.basis.map(b => <li key={b}>{b}</li>)}</ul><a href="https://docs.alpaca.markets/us/docs/historical-option-data" target="_blank" rel="noreferrer">Official Alpaca historical data documentation ↗</a></details>
    </div>}
  </section>;
}
