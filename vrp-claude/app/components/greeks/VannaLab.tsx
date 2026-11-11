"use client";

import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, Pause, Play, RefreshCw } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { GreeksSnapshot, StrikeGreeks } from '../../lib/greeks';
import { DealerProfile, IvWatch, VannaScenario, loadIvWatch, loadVannaScenario, streamQuoteIv } from '../../lib/vannaLab';
import { useContractStream } from './useContractStream';

const panel = 'rounded-xl border border-zinc-800 bg-[#0d131b] p-4 sm:p-5';
const field = 'mt-1 w-full rounded-md border border-zinc-700 bg-[#090d13] px-3 py-2 text-xs text-zinc-100 focus-visible:outline focus-visible:outline-cyan-400';
const profiles: { value: DealerProfile; label: string; detail: string }[] = [
  { value: 'short_puts', label: 'Dealer short puts', detail: 'Contoh vanna rally ketika IV put turun.' },
  { value: 'short_calls', label: 'Dealer short calls', detail: 'Hedge akibat perubahan IV call.' },
  { value: 'short_both', label: 'Dealer short puts + calls', detail: 'Asumsi kedua sisi dijual dealer.' },
  { value: 'long_puts', label: 'Dealer long puts', detail: 'Uji arah posisi yang berlawanan.' },
];
const fmt = (value: number | null | undefined, digits = 0) => value == null || !Number.isFinite(value) ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: digits });
const stamp = (value: string | null | undefined) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
const age = (value: string | null | undefined) => value && Number.isFinite(Date.parse(value)) ? `${Math.max(0, Math.round((Date.now() - Date.parse(value)) / 1000))}s` : '—';
type IvPoint = { quoteAt: string; label: string; iv: number; source: 'stream' | 'snapshot' };

export default function VannaLab({ data }: { data: GreeksSnapshot }) {
  const [expiry, setExpiry] = useState('all');
  const [shock, setShock] = useState(-2);
  const [profile, setProfile] = useState<DealerProfile>('short_puts');
  const [participation, setParticipation] = useState(25);
  const [scenario, setScenario] = useState<VannaScenario | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [scenarioBusy, setScenarioBusy] = useState(false);
  const [symbol, setSymbol] = useState('');
  const [watching, setWatching] = useState(true);
  const [visible, setVisible] = useState(true);
  const [watch, setWatch] = useState<IvWatch | null>(null);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [points, setPoints] = useState<IvPoint[]>([]);
  const [streamIv, setStreamIv] = useState<{ iv: number; quoteAt: string } | null>(null);

  const rows = useMemo(() => {
    const unique = new Map<string, StrikeGreeks>();
    Object.values(data.by_expiry || {}).forEach(bucket => bucket.strikes?.forEach(row => {
      if (row.contract_symbol) unique.set(row.contract_symbol, row);
    }));
    return Array.from(unique.values());
  }, [data]);
  const expiries = useMemo(() => Array.from(new Set(rows.map(row => row.expiry))).sort(), [rows]);
  const watchChoices = useMemo(() => rows.filter(row => (expiry === 'all' || row.expiry === expiry) &&
    (profile === 'short_both' || (profile === 'short_calls' && row.option_type === 'call') ||
      ((profile === 'short_puts' || profile === 'long_puts') && row.option_type === 'put')))
    .sort((a, b) => Math.abs(b.vanna * b.oi) - Math.abs(a.vanna * a.oi)).slice(0, 80), [rows, expiry, profile]);
  const selectedSymbol = watchChoices.some(row => row.contract_symbol === symbol) ? symbol : watchChoices[0]?.contract_symbol || '';
  const selectedRow = watchChoices.find(row => row.contract_symbol === selectedSymbol);
  const stream = useContractStream(selectedSymbol, watching && visible && !!selectedSymbol && data.data_source === 'live');

  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  useEffect(() => {
    if (data.data_source !== 'live') return;
    const controller = new AbortController();
    setScenarioBusy(true);
    setScenario(null);
    setScenarioError(null);
    loadVannaScenario({ ticker: data.ticker, expiry, shock, profile, participation: participation / 100, snapshot: data.timestamp }, controller.signal)
      .then(result => { setScenario(result); setScenarioError(null); })
      .catch(error => { if (!controller.signal.aborted) { setScenario(null); setScenarioError(error instanceof Error ? error.message : 'Vanna scenario unavailable.'); } })
      .finally(() => { if (!controller.signal.aborted) setScenarioBusy(false); });
    return () => controller.abort();
  }, [data.ticker, data.timestamp, data.data_source, expiry, shock, profile, participation]);

  useEffect(() => { setWatch(null); setWatchError(null); setPoints([]); setStreamIv(null); }, [selectedSymbol]);
  useEffect(() => {
    if (!selectedSymbol || !watching || data.data_source !== 'live') return;
    let active = true;
    let request: AbortController | null = null;
    const update = () => {
      if (document.hidden || request) return;
      const controller = new AbortController();
      request = controller;
      loadIvWatch(selectedSymbol, controller.signal).then(result => {
        if (!active) return;
        setWatch(result); setWatchError(null);
        if (result.iv != null && result.quote_timestamp) {
          const quoteAt = result.quote_timestamp;
          const next: IvPoint = { quoteAt, label: stamp(quoteAt), iv: +(result.iv * 100).toFixed(2), source: 'snapshot' };
          setPoints(current => current.some(point => point.quoteAt === quoteAt) ? current : [...current, next].slice(-120));
        }
      }).catch(error => { if (active && !controller.signal.aborted) setWatchError(error instanceof Error ? error.message : 'IV watch unavailable.'); })
        .finally(() => { if (request === controller) request = null; });
    };
    update();
    const timer = window.setInterval(update, 15_000);
    return () => { active = false; request?.abort(); window.clearInterval(timer); };
  }, [selectedSymbol, watching, data.data_source]);

  useEffect(() => {
    if (!watching || !visible || !selectedRow || !watch?.spot || !watch.spot_timestamp || !stream.quote || stream.quote.symbol !== selectedSymbol) return;
    const iv = streamQuoteIv(stream.quote, watch.spot, watch.spot_timestamp, selectedRow.strike,
      selectedRow.dte, data.provenance?.risk_free_rate ?? .0525, selectedRow.option_type as 'call' | 'put');
    if (iv === null) return;
    const quoteAt = stream.quote.timestamp;
    setStreamIv(current => current?.quoteAt === quoteAt ? current : { iv, quoteAt });
    const next: IvPoint = { quoteAt, label: stamp(quoteAt), iv: +(iv * 100).toFixed(2), source: 'stream' };
    setPoints(current => current.some(point => point.quoteAt === quoteAt) ? current : [...current, next].slice(-120));
  }, [watching, visible, selectedRow, selectedSymbol, stream.quote, watch?.spot, watch?.spot_timestamp, data.provenance?.risk_free_rate]);

  const maxAbs = Math.max(1, ...(scenario?.hotspots.map(item => Math.abs(item.hedge_shares)) || []));
  const direction = (scenario?.total_hedge_shares || 0) > 0 ? 'Estimated hedge buy' : (scenario?.total_hedge_shares || 0) < 0 ? 'Estimated hedge sell' : 'No net hedge change';
  const newestIv = streamIv && (!watch?.quote_timestamp || Date.parse(streamIv.quoteAt) > Date.parse(watch.quote_timestamp))
    ? { iv: streamIv.iv, quoteAt: streamIv.quoteAt, source: 'stream' } as const
    : { iv: watch?.iv ?? null, quoteAt: watch?.quote_timestamp ?? null, source: 'snapshot' } as const;

  return <div className="min-w-0 space-y-4">
    <section className={`${panel} border-t-cyan-600`} aria-label="Vanna pressure scenario">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-[10px] uppercase tracking-[.2em] text-cyan-300">IV shock / delta hedge</p><h4 className="mt-1 text-lg font-semibold text-zinc-100">Vanna pressure map</h4><p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Pilih asumsi inventori dealer dan perubahan IV. Peta menunjukkan kebutuhan hedge hasil repricing delta pada spot tetap, bukan aliran transaksi yang teramati.</p></div>
        <span className="rounded border border-zinc-700 px-2 py-1 text-[10px] text-zinc-400">Snapshot {stamp(data.timestamp)} · {data.provenance?.feed || 'unknown'} feed</span>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-[11px] text-zinc-400">Actual expiry<select className={field} value={expiry} onChange={event => setExpiry(event.target.value)}><option value="all">All eligible expiries</option>{expiries.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="text-[11px] text-zinc-400">Dealer-position assumption<select className={field} value={profile} onChange={event => setProfile(event.target.value as DealerProfile)}>{profiles.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label className="text-[11px] text-zinc-400">IV change · percentage points<input className={field} type="number" min="-20" max="20" step="0.5" value={shock} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value) && value >= -20 && value <= 20) setShock(value); }} /></label>
        <label className="text-[11px] text-zinc-400">Assumed share of open interest · {participation}%<input className="mt-3 w-full accent-cyan-400" type="range" min="5" max="100" step="5" value={participation} onChange={event => setParticipation(Number(event.target.value))} /></label>
      </div>
      <p className="mt-3 text-[11px] text-zinc-500">{profiles.find(item => item.value === profile)?.detail} OI bertanggal bukan posisi dealer; 25% hanya asumsi awal yang bisa lu ubah.</p>
      {data.data_source !== 'live' && <p role="status" className="mt-4 rounded-md border border-amber-800/60 p-3 text-xs text-amber-200">Butuh snapshot Alpaca provider-backed; data simulasi tidak dipakai.</p>}
      {scenarioBusy && <p role="status" className="mt-4 text-xs text-cyan-300">Menghitung ulang tekanan hedge…</p>}
      {scenarioError && <p role="alert" className="mt-4 rounded-md border border-amber-800/60 p-3 text-xs text-amber-200">{scenarioError}</p>}
      {scenario && <>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-zinc-800 bg-[#090d13] p-4"><p className="text-[10px] uppercase tracking-wider text-zinc-500">Net scenario hedge</p><div className={`mt-2 flex items-center gap-2 text-xl font-semibold ${scenario.total_hedge_shares >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{scenario.total_hedge_shares >= 0 ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}{fmt(Math.abs(scenario.total_hedge_shares))} shares</div><p className="mt-1 text-[11px] text-zinc-400">{direction} · ${fmt(Math.abs(scenario.total_hedge_notional))} at spot</p></div>
          <div className="rounded-lg border border-zinc-800 bg-[#090d13] p-4"><p className="text-[10px] uppercase tracking-wider text-zinc-500">Strongest strike / expiry</p><p className="mt-2 text-xl font-semibold text-zinc-100">${fmt(scenario.peak_strike.strike, 2)} <span className="text-sm text-zinc-400">{scenario.peak_strike.expiry}</span></p><p className="mt-1 text-[11px] text-zinc-400">{scenario.peak_strike.hedge_shares >= 0 ? 'Buy' : 'Sell'} {fmt(Math.abs(scenario.peak_strike.hedge_shares))} shares · {fmt(scenario.peak_strike.oi)} OI</p></div>
          <div className="rounded-lg border border-zinc-800 bg-[#090d13] p-4"><p className="text-[10px] uppercase tracking-wider text-zinc-500">Modeled coverage</p><p className="mt-2 text-xl font-semibold text-zinc-100">{fmt(scenario.eligible_contracts)} <span className="text-sm text-zinc-400">contracts</span></p><p className="mt-1 text-[11px] text-zinc-400">{fmt(scenario.excluded_by_scenario)} omitted by IV bounds · OI {scenario.oi_dates.join(', ') || 'unavailable'}</p></div>
        </div>
        <div className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_.6fr]">
          <div><h5 className="mb-3 text-xs font-semibold text-zinc-200">Largest estimated hedge changes by strike</h5><div className="space-y-2">{scenario.hotspots.slice(0, 10).map(item => <div key={`${item.expiry}-${item.strike}`} className="grid grid-cols-[8rem_1fr_6rem] items-center gap-2 text-[11px]"><span className="truncate text-zinc-300">${fmt(item.strike, 2)} · {item.expiry.slice(5)}</span><div className="h-2 overflow-hidden rounded bg-zinc-800"><div className={`h-full ${item.hedge_shares >= 0 ? 'bg-emerald-400' : 'bg-rose-400'}`} style={{ width: `${Math.max(2, 100 * Math.abs(item.hedge_shares) / maxAbs)}%` }} /></div><span className={`text-right ${item.hedge_shares >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{item.hedge_shares >= 0 ? '+' : ''}{fmt(item.hedge_shares)}</span></div>)}</div></div>
          <div><h5 className="mb-3 text-xs font-semibold text-zinc-200">Net by expiry</h5><div className="max-h-60 divide-y divide-zinc-800 overflow-auto rounded-md border border-zinc-800">{scenario.by_expiry.map(item => <div key={item.expiry} className="flex justify-between gap-3 px-3 py-2 text-[11px]"><span className="text-zinc-400">{item.expiry}</span><span className={item.hedge_shares >= 0 ? 'text-emerald-300' : 'text-rose-300'}>{item.hedge_shares >= 0 ? '+' : ''}{fmt(item.hedge_shares)} sh</span></div>)}</div></div>
        </div>
        <p className="mt-4 text-[11px] leading-5 text-zinc-500">{scenario.basis} Same BSM 0DTE 0.5-day floor as The Greeks; fixed spot/time, parallel IV shock, and no estimate of order execution. Latest option quote in chain: {stamp(scenario.quote_newest)}.</p>
      </>}
    </section>

    <section className={panel} aria-label="Selected contract IV watch">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="flex items-center gap-2 text-[10px] uppercase tracking-[.2em] text-cyan-300"><Activity size={13} /> Selected contract / IV watch</p><h4 className="mt-1 text-lg font-semibold">Near-live IV change</h4><p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Quote opsi datang lewat stream Alpaca; spot IEX disampel tiap 15 detik. Garis dimulai dari sesi browser ini, bukan histori IV atau OPRA.</p></div><button type="button" aria-pressed={watching} onClick={() => setWatching(value => !value)} className="flex items-center gap-2 rounded-md border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 focus-visible:outline focus-visible:outline-cyan-400">{watching ? <Pause size={13} /> : <Play size={13} />}{watching ? 'Pause watch' : 'Resume watch'}</button></div>
      <div className="mt-4 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><label className="text-[11px] text-zinc-400">Contract to watch<select className={field} value={selectedSymbol} onChange={event => setSymbol(event.target.value)}>{!watchChoices.length && <option value="">No eligible contracts</option>}{watchChoices.map(row => <option key={row.contract_symbol} value={row.contract_symbol}>{row.expiry} · {row.option_type.toUpperCase()} ${fmt(row.strike, 2)} · OI {fmt(row.oi)}</option>)}</select></label><div className="pb-2 text-[11px] text-zinc-500">{selectedRow ? `${selectedRow.iv_source === 'mid_bsm' ? '0DTE midpoint IV' : 'Alpaca snapshot IV'} ${fmt(selectedRow.iv * 100, 2)}%` : 'No eligible contract'}</div></div>
      <div className="mt-4 flex flex-wrap items-baseline gap-x-5 gap-y-2"><span className="text-3xl font-semibold text-zinc-100">{newestIv.iv != null ? `${fmt(newestIv.iv * 100, 2)}%` : '—'}</span><span className="text-xs text-zinc-400">midpoint IV · {newestIv.source === 'stream' ? 'quote stream' : 'snapshot'} {stamp(newestIv.quoteAt)} ({age(newestIv.quoteAt)} old)</span><span className="text-xs text-zinc-500">IEX spot {watch?.spot == null ? '—' : `$${fmt(watch.spot, 2)}`} · {stamp(watch?.spot_timestamp)}</span></div>
      <p className="mt-2 text-[11px] text-zinc-500">Quote stream: {stream.status.state}{stream.gaps ? ' · gap/reconnect observed' : ''}. Spot diperbarui lewat REST tiap 15 detik; IV stream hanya dihitung jika spot dan quote masih selaras.</p>
      {watch?.native_iv != null && <p className="mt-2 text-[11px] text-zinc-400">Separate native Alpaca snapshot IV: {fmt(watch.native_iv * 100, 2)}%. Not mixed into the midpoint series.</p>}
      {watch?.reason && <p role="status" className="mt-3 rounded-md border border-amber-900/60 bg-amber-950/20 p-3 text-xs text-amber-200">IV unavailable: {watch.reason} Last plotted point is retained with its original timestamp.</p>}
      {watchError && <p role="alert" className="mt-3 rounded-md border border-rose-900/60 p-3 text-xs text-rose-200">{watchError}</p>}
      <div className="mt-4 h-52 min-w-0 rounded-md border border-zinc-800 bg-[#090d13] p-3">{points.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={points}><CartesianGrid stroke="#272f3a" strokeDasharray="3 3" /><XAxis dataKey="label" tick={{ fill: '#8b98a8', fontSize: 10 }} minTickGap={25} /><YAxis domain={['auto', 'auto']} tickFormatter={value => `${fmt(Number(value), 1)}%`} tick={{ fill: '#8b98a8', fontSize: 10 }} width={52} /><Tooltip contentStyle={{ background: '#111923', border: '1px solid #374151', fontSize: 11 }} formatter={value => [`${fmt(Number(value), 2)}%`, 'Midpoint IV']} /><Line type="linear" dataKey="iv" stroke="#22d3ee" strokeWidth={2} dot={points.length < 12} isAnimationActive={false} connectNulls={false} /></LineChart></ResponsiveContainer> : <div className="flex h-full items-center justify-center text-center text-xs text-zinc-500">{watching ? 'Menunggu quote valid dari kontrak terpilih…' : 'IV watch dijeda.'}</div>}</div>
      <p className="mt-3 text-[11px] leading-5 text-zinc-500">{watch?.basis || 'Alpaca indicative option quote + IEX underlying trade.'} Quote yang stale, tidak sinkron, terlalu lebar, atau tidak dapat diinversi tidak diplot. Polling 15 detik tidak menjamin quote baru setiap 15 detik.</p>
    </section>
  </div>;
}
