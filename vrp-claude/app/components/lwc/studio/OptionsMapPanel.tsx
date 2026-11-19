'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dataset, Instrument } from '../../../lib/chart-studio/types';
import { AlertState, LEVELS, LevelAlert, LevelLine, OptionsCapture, advanceAlerts, alertEligibility, fetchCapture, fetchMapHistory, fmt, levelLines, money, resolveOptionsTicker, isOptionsEligible } from '../../../lib/chart-studio/optionsMap';
import GammaHistoryMap from './GammaHistoryMap';
import OptionsScanner from './OptionsScanner';
import './optionsMap.css';

type Props = { instrument: Instrument; data: Dataset | null; replayTime: number | null; onLines: (lines: LevelLine[]) => void; onNotice: (message: string) => void; onInstrument: (i: Instrument) => void; onClose: () => void };
export default function OptionsMapPanel(p: Props) {
  const rawSymbol = p.instrument.symbol;
  const ticker = resolveOptionsTicker(rawSymbol);
  const isMappedFromPerp = p.instrument.provider === 'hyperliquid' && ticker !== rawSymbol;
  const supported = isOptionsEligible(ticker);
  const [tab, setTab] = useState('Levels'); const [scope, setScope] = useState('all');
  const [capture, setCapture] = useState<OptionsCapture | null>(null); const [history, setHistory] = useState<OptionsCapture[]>([]); const [expiries, setExpiries] = useState<string[]>([]);
  const [days, setDays] = useState(5); const [refresh, setRefresh] = useState(0); const [auto, setAuto] = useState(false); const [enabled, setEnabled] = useState(false); const [threshold, setThreshold] = useState(.25);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [historyError, setHistoryError] = useState(''); const [now, setNow] = useState(Date.now() / 1000);
  const [alerts, setAlerts] = useState<LevelAlert[]>(() => { try { const rows = JSON.parse(localStorage.getItem('vrp.options-map.alerts.v1') || '[]'); return Array.isArray(rows) ? rows.filter(a => typeof a?.id === 'string' && typeof a?.message === 'string' && Number.isFinite(a?.time)).slice(0, 100) : []; } catch { return []; } });
  const alertState = useRef<AlertState | null>(null);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now() / 1000), 5000); return () => clearInterval(timer); }, []);
  useEffect(() => { try { localStorage.setItem('vrp.options-map.alerts.v1', JSON.stringify(alerts)); } catch { /* Session log remains available when storage is full. */ } }, [alerts]);
  useEffect(() => {
    const controller = new AbortController(); let running = false;
    setCapture(null); setHistory([]); setError(''); setHistoryError(''); alertState.current = null; p.onLines([]);
    if (!supported) return () => controller.abort();
    async function load() {
      if (running) return; running = true; setBusy(true); setError('');
      if (p.replayTime == null) {
        try {
          const next = await fetchCapture(ticker, scope, controller.signal);
          if (!controller.signal.aborted) { setCapture(next); setExpiries(next.available_expiries); }
        } catch (e) { if (!controller.signal.aborted) { setError(e instanceof Error ? e.message : 'Capture failed'); setCapture(old => old ? { ...old, cache: { ...old.cache, stale: true } } : null); } }
      }
      try {
        const rows = await fetchMapHistory(ticker, scope, days, p.replayTime, controller.signal);
        if (!controller.signal.aborted) { setHistory(rows); setHistoryError(''); if (p.replayTime != null) { setCapture(rows.at(-1) || null); setExpiries(rows.at(-1)?.available_expiries || []); } }
      } catch (e) { if (!controller.signal.aborted) setHistoryError(e instanceof Error ? e.message : 'History unavailable'); }
      if (!controller.signal.aborted) setBusy(false); running = false;
    }
    void load();
    const timer = p.replayTime == null && (auto || enabled) ? setInterval(() => { if (!document.hidden) void load(); }, 60000) : undefined;
    return () => { controller.abort(); clearInterval(timer); };
  }, [ticker, supported, scope, days, refresh, auto, enabled, p.replayTime, p.onLines]);
  useEffect(() => () => p.onLines([]), [p.onLines]);
  const current = useMemo(() => capture ? { ...capture, cache: { ...capture.cache, stale: capture.cache.stale || now - capture.capture_time > 600 } } : null, [capture, now]);
  useEffect(() => { p.onLines(levelLines(current, p.replayTime != null)); }, [current, p.replayTime, p.onLines]);
  const observation = useMemo(() => {
    const trade = p.instrument.provider === 'alpaca' ? p.data?.stock?.trade : undefined;
    const spotTime = Date.parse(capture?.provenance.spot_timestamp || '') / 1000;
    if (trade && trade.time >= (Number.isFinite(spotTime) ? spotTime : 0)) return { value: trade.price, time: trade.time };
    return capture && Number.isFinite(spotTime) ? { value: capture.spot, time: spotTime } : null;
  }, [capture, p.data?.stock?.trade, p.instrument.provider]);
  const paused = p.replayTime != null ? 'Alerts paused during replay.' : alertEligibility(current, observation, now);
  useEffect(() => {
    if (!enabled || paused || !current || !observation) { alertState.current = null; return; }
    const result = advanceAlerts(alertState.current, current, observation, now, threshold); alertState.current = result.state;
    if (result.events.length) { setAlerts(old => [...result.events.reverse(), ...old].slice(0, 100)); p.onNotice(`${ticker}: ${result.events[0].message}`); }
  }, [enabled, paused, current, observation, now, threshold, ticker, p.onNotice]);
  const visibleAlerts = alerts.filter(a => a.ticker === ticker && a.scope === scope && (!capture || a.source === capture.source) && (p.replayTime == null || a.time <= p.replayTime));
  const stamp = (time?: number) => time ? new Date(time * 1000).toLocaleString() : '—';
  return <section className="om-panel" aria-label="Options Map">
    <header className="om-header"><strong>OPTIONS MAP <small>MODEL RESEARCH</small></strong><nav aria-label="Options Map tabs">{['Levels', 'Heatmap', 'Scanner', 'Alerts'].map(t => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}{t === 'Alerts' && visibleAlerts.length ? ` (${visibleAlerts.length})` : ''}</button>)}</nav><button onClick={p.onClose} aria-label="Close Options Map">×</button></header>
    <div className="om-body">
      {tab !== 'Scanner' && <>
        <div className="om-controls">
          <div>
            <strong>{ticker}</strong>
            {isMappedFromPerp && (
              <small style={{ display: 'block', fontSize: 10, color: 'var(--cs-accent)', marginTop: 2 }}>
                Mapped from {rawSymbol} (Perp) → Alpaca Options
              </small>
            )}
          </div>
          <label>Expiry<select aria-label="Options Map expiry" value={scope} onChange={e => setScope(e.target.value)}><option value="all">All eligible expiries</option><option value="0dte">0DTE · capture date</option>{Array.from(new Set([...expiries, ...(!['all', '0dte'].includes(scope) ? [scope] : [])])).map(d => <option key={d} value={d}>{d}</option>)}</select></label>
          <button disabled={busy || !supported} onClick={() => setRefresh(n => n + 1)}>{busy ? 'Loading…' : p.replayTime != null ? 'Read archive' : 'Capture now'}</button>
          <label><input type="checkbox" checked={auto} disabled={p.replayTime != null} onChange={e => setAuto(e.target.checked)} />Auto capture · 60s</label>
          <label><input type="checkbox" checked={enabled} disabled={p.replayTime != null} onChange={e => setEnabled(e.target.checked)} />In-app alerts</label>
        </div>
        {!supported && <p className="om-message">Pilih saham/ETF US (contoh: NVDA, TSLA, AAPL, SPY, QQQ) atau perpetual stock Hyperliquid (contoh: NVDAUSDT, TSLAUSDT) untuk mengambil data GEX dari Alpaca Options. Aset murni kripto (BTC, ETH, SOL) tidak memiliki kontrak opsi ekuitas US di Alpaca.</p>}
        {p.replayTime != null && <p className="om-message">Replay: only captures already recorded by {stamp(p.replayTime)} are visible. Current overlays, capture requests and alerts are paused.</p>}
        {error && <p role="alert" className="om-error">{error}</p>}
        {capture?.archive_warning && <p role="status" className="om-error">{capture.archive_warning}</p>}
      </>}
      {tab === 'Levels' && <>
        <div className="om-level-grid">{LEVELS.map(l => <article key={l.key} style={{ borderTopColor: l.color }}><span>{l.label}</span><strong>{fmt(current?.[l.key])}</strong><small>{current?.[l.key] != null ? `${fmt(100 * (current[l.key]! - current.spot) / current.spot)}% from captured spot` : l.key === 'gamma_flip' ? 'No sampled sign crossing' : 'Unavailable in selected scope'}</small></article>)}</div>
        <div className="om-metrics"><span>Net GEX <b>{money(current?.metrics.net_gex)}</b></span><span>Gross GEX <b>{money(current?.metrics.gross_gex)}</b></span><span>0DTE share <b>{fmt(current?.metrics.zero_dte_share_pct)}%</b></span><span>Contracts <b>{fmt(current?.contracts, 0)}</b></span><span>Spot <b>{fmt(current?.spot)}</b></span><span>Max pain (one expiry) <b>{fmt(current?.max_pain)}</b></span></div>
        {current && <p className="om-provenance">{current.provenance.feed} options / {current.provenance.stock_feed} spot · {p.replayTime == null ? current.cache.stale ? 'STALE' : 'CURRENT CAPTURE' : 'ARCHIVED'} {stamp(current.capture_time)} · quote newest {current.provenance.quote_newest || 'unknown'} · OI dates {current.provenance.oi_dates?.join(', ') || 'unknown'}. {current.cache.refresh_error}</p>}
        {!current && !busy && supported && <p className="om-message">No eligible capture available for this selection.</p>}
      </>}
      {tab === 'Heatmap' && <><div className="om-controls"><label>Archive window<select aria-label="Heatmap archive window" value={days} onChange={e => setDays(Number(e.target.value))}>{[1, 5, 30, 180].map(n => <option value={n} key={n}>{n} days</option>)}</select></label><span>{history.length} stored captures · latest 240 requested</span></div>{historyError ? <p role="alert" className="om-error">{historyError}</p> : <GammaHistoryMap captures={history} />}</>}
      <div hidden={tab !== 'Scanner'}><OptionsScanner instrument={p.instrument} watchlistSeed={ticker} disabled={p.replayTime != null} onInstrument={p.onInstrument} /></div>
      {tab === 'Alerts' && <><div className="om-controls"><label>Near level (%)<input aria-label="Alert proximity percent" type="number" min="0.01" max="5" step="0.05" value={threshold} onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= .01 && n <= 5) { setThreshold(n); alertState.current = null; } }} /></label><button onClick={() => setAlerts(old => old.filter(a => !(a.ticker === ticker && a.scope === scope)))}>Clear this log</button><span>Latest 100 events stored in this browser</span></div><p role="status" className="om-message">{enabled ? paused || 'Armed: near-level entry, observed crossings and level migration. First observation sets the baseline.' : 'Enable In-app alerts to monitor while this panel is open.'}</p><div className="om-alert-list">{visibleAlerts.map(a => <div key={a.id}><time>{stamp(a.time)}</time><strong>{a.kind}</strong><span>{a.message}</span><small>Observed {stamp(a.observed_at)} · price {fmt(a.price)}</small></div>)}{!visibleAlerts.length && <p className="om-message">No recorded events for this symbol and expiry scope.</p>}</div></>}
      {tab !== 'Scanner' && <footer className="om-footnote">Call-positive / put-negative BSM exposure · GEX in USD per 1% spot move · eligible dated OI, not observed dealer inventory. NOW lines are current references, not historical levels. Alerts use fresh observed prices, not guaranteed fills or intrabar crossings.{enabled && paused ? ` ${paused}` : ''}</footer>}
    </div>
  </section>;
}
