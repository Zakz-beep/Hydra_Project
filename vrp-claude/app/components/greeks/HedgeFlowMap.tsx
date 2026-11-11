"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Crosshair, Pause, Play, RefreshCw } from 'lucide-react';
import type { GreeksSnapshot } from '../../lib/greeks';
import { HedgeFlowResult, HedgeProfile, HedgeWall, loadHedgeFlow } from '../../lib/hedgeFlow';
import HedgeFlowCalendar from './HedgeFlowCalendar';
import HedgeFlowContracts from './HedgeFlowContracts';

const panel = 'rounded-xl border border-zinc-800 bg-[#0d131b] p-4 sm:p-5';
const input = 'mt-1 w-full rounded-md border border-zinc-700 bg-[#090d13] px-3 py-2 text-xs text-zinc-100 focus-visible:outline focus-visible:outline-cyan-400';
const fmt = (n: number | null | undefined, digits = 0) => n == null || !Number.isFinite(n) ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: digits });
const signed = (n: number, digits = 0) => `${n > 0 ? '+' : ''}${fmt(n, digits)}`;
const tone = (n: number) => n > 0 ? 'text-emerald-300' : n < 0 ? 'text-rose-300' : 'text-zinc-300';
const compact = (n: number) => {
  const abs = Math.abs(n);
  const divisor = abs >= 1e9 ? 1e9 : abs >= 1e6 ? 1e6 : abs >= 1e3 ? 1e3 : 1;
  const suffix = divisor === 1e9 ? 'B' : divisor === 1e6 ? 'M' : divisor === 1e3 ? 'K' : '';
  return `${n > 0 ? '+' : ''}${fmt(n / divisor, divisor === 1 ? 4 : 2)}${suffix}`;
};
const profiles: { value: HedgeProfile; label: string }[] = [
  { value: 'short_both', label: 'Short calls + puts' },
  { value: 'short_puts', label: 'Short puts' },
  { value: 'short_calls', label: 'Short calls' },
  { value: 'long_puts', label: 'Long puts' },
  { value: 'long_both', label: 'Long calls + puts' },
];
const metricLabels: { key: string; label: string; unit: string; help: string }[] = [
  { key: 'dex_shares', label: 'DEX', unit: 'dealer option-delta shares', help: 'Baseline option delta of assumed dealer book; hedge baseline is its negative.' },
  { key: 'gex_usd_per_1pct', label: 'GEX', unit: 'USD / 1% spot', help: 'Signed gamma exposure of this assumed book. Distinct from legacy call-positive/put-negative GEX.' },
  { key: 'vanna_shares_per_iv_pp', label: 'Vanna', unit: 'delta shares / IV pp', help: 'Change in option delta for one IV percentage point at fixed spot and time.' },
  { key: 'charm_shares_per_day', label: 'Charm', unit: 'delta shares / calendar day', help: 'Change in option delta as one calendar day elapses at fixed spot and IV.' },
  { key: 'speed_shares_per_dollar_squared', label: 'Speed', unit: 'gamma shares / $²', help: 'Change in gamma as the underlying price moves; local finite difference.' },
  { key: 'zomma_gamma_shares_per_dollar_per_iv_pp', label: 'Zomma', unit: 'gamma shares / $ / IV pp', help: 'Change in gamma as IV moves one point; local finite difference.' },
  { key: 'color_gamma_shares_per_dollar_per_hour', label: 'Color', unit: 'gamma shares / $ / hour', help: 'Change in gamma per elapsed calendar hour; local finite difference.' },
  { key: 'volga_option_dollars_per_iv_pp_squared', label: 'Volga / Vomma', unit: 'option $ / IV pp²', help: 'Change in option vega for an IV point. This is volatility-risk sensitivity, not stock hedge flow.' },
];

export default function HedgeFlowMap({ data, live, onLiveChange, autoRefresh, onAutoRefreshChange, refreshing, sourceError, onRefresh }: {
  data: GreeksSnapshot; live: boolean; onLiveChange: (value: boolean) => void;
  autoRefresh: boolean; onAutoRefreshChange: (value: boolean) => void; refreshing: boolean;
  sourceError: string | null; onRefresh: () => void;
}) {
  const reference = useRef<string>();
  const [referenceVersion, setReferenceVersion] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [expiry, setExpiry] = useState('all');
  const [profile, setProfile] = useState<HedgeProfile>('short_both');
  const [participation, setParticipation] = useState(25);
  const [spotMove, setSpotMove] = useState(1);
  const [ivChange, setIvChange] = useState(-4);
  const [hours, setHours] = useState(6);
  const [liquidityInput, setLiquidityInput] = useState('');
  const [futuresPrice, setFuturesPrice] = useState('');
  const [futuresMultiplier, setFuturesMultiplier] = useState(50);
  const [storedResult, setResult] = useState<HedgeFlowResult | null>(null);
  const result = storedResult && (live ? storedResult.mode === 'live' : storedResult.mode !== 'live') &&
    storedResult.ticker === data.ticker && storedResult.expiry === expiry && storedResult.profile === profile &&
    storedResult.participation === participation / 100 ? storedResult : null;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [ivOverrides, setIvOverrides] = useState<Record<string, string>>({});
  const expiries = useMemo(() => Array.from(new Set(Object.values(data.by_expiry || {}).flatMap(bucket => bucket.strikes?.map(row => row.expiry) || []))).sort(), [data]);
  const liquidityShares = liquidityInput.trim() ? Number(liquidityInput) : undefined;
  const overridesValid = Object.values(ivOverrides).every(value => value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 1 && Number(value) <= 500);
  const valid = (live || Number.isFinite(spotMove) && Math.abs(spotMove) <= 20 && Number.isFinite(ivChange) && Math.abs(ivChange) <= 20 && Number.isFinite(hours) && hours >= 0 && hours <= 24 && overridesValid) &&
    (liquidityShares === undefined || Number.isFinite(liquidityShares) && liquidityShares > 0);

  useEffect(() => {
    if (live && autoRefresh) onRefresh();
  }, [live, autoRefresh, onRefresh]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (expiry !== 'all' && !expiries.includes(expiry)) setExpiry('all');
  }, [expiry, expiries]);
  useEffect(() => {
    reference.current = undefined;
    setResult(null); setError(null); setSelected(null); setIvOverrides({});
  }, [data.ticker, live, expiry, profile, participation, liquidityShares, referenceVersion]);
  useEffect(() => {
    if (!live) { setResult(null); setIvOverrides({}); }
  }, [data.timestamp, live]);
  useEffect(() => {
    setError(null);
    if (data.data_source !== 'live' || data.cache?.stale || !valid) { setBusy(false); return; }
    const controller = new AbortController();
    setBusy(true);
    const timer = window.setTimeout(() => {
      loadHedgeFlow({ ticker: data.ticker, snapshot: data.timestamp, expiry,
        spotMove: live ? 0 : spotMove, ivChange: live ? 0 : ivChange, hours: live ? 0 : hours,
        mode: live ? 'live' : 'scenario', reference: live ? reference.current : undefined,
        profile, participation: participation / 100, liquidityShares,
        ivOverrides: live ? {} : Object.fromEntries(Object.entries(ivOverrides).map(([symbol, value]) => [symbol, Number(value)])) }, controller.signal)
        .then(value => {
          if (controller.signal.aborted) return;
          if (value.ticker !== data.ticker || value.snapshot_timestamp !== data.timestamp) throw new Error('Hedge response scope changed. Refresh source.');
          if (live) reference.current = value.reference_timestamp;
          setResult(value); setError(null);
        })
        .catch(cause => { if (!controller.signal.aborted) { if (!live) setResult(null); setError(cause instanceof Error ? cause.message : 'Hedge calculation failed.'); } })
        .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [data.ticker, data.timestamp, data.data_source, data.cache?.stale, expiry, spotMove, ivChange, hours, profile, participation, liquidityShares, ivOverrides, valid, live, referenceVersion]);

  const wall: HedgeWall | null = selected ? result?.walls.find(item => `${item.expiry}:${item.strike}` === selected)
    || result?.expiry_calendar?.flatMap(row => row.top_walls).find(item => `${item.expiry}:${item.strike}` === selected) || null : result?.peak_wall || null;
  const maxWall = Math.max(1, ...result?.walls.map(item => Math.abs(item.hedge_shares)) || []);
  const quoteAgeMinutes = result?.quote_newest && Number.isFinite(Date.parse(result.quote_newest))
    ? Math.max(0, Math.floor((now - Date.parse(result.quote_newest)) / 60_000)) : null;
  const spotAgeMinutes = result?.spot_timestamp ? (now-Date.parse(result.spot_timestamp))/60_000 : null;
  const resultStale = Boolean(live && (error || sourceError || data.cache?.stale || result && result.snapshot_timestamp !== data.timestamp || quoteAgeMinutes !== null && quoteAgeMinutes > 30 || spotAgeMinutes !== null && spotAgeMinutes > 30));
  const oiTotal = result?.contracts.reduce((sum, row) => sum + row.oi, 0) || 0;
  const currentIv = oiTotal ? result!.contracts.reduce((sum, row) => sum + row.scenario_iv_pct * row.oi, 0) / oiTotal : null;
  const futureMark = Number(futuresPrice);
  const futureEquivalent = result && Number.isFinite(futureMark) && futureMark > 0 && futuresMultiplier > 0
    ? result.hedge_notional / (futureMark * futuresMultiplier) : null;

  return <div className="min-w-0 space-y-4">
    <section className={`${panel} border-t-cyan-500`} aria-label="Dealer hedge-flow monitor">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-[10px] uppercase tracking-[.2em] text-cyan-300">The Greeks / provider snapshot</p><h4 className="mt-1 text-xl font-semibold text-zinc-100">Hedge flow map</h4><p className="mt-2 max-w-3xl text-xs leading-5 text-zinc-400">{live ? 'Harga dan IV asli Alpaca diperbarui otomatis. Lihat estimasi perubahan hedge sejak referensi, tanpa mengisi skenario.' : 'Pilih asumsi dealer, lalu lihat perubahan hedge ketika harga, IV dan waktu bergerak bersama.'}</p></div>
        <span className="rounded border border-cyan-800/60 bg-cyan-950/20 px-2 py-1 text-[10px] text-cyan-200">MODEL · NOT OBSERVED FLOW</span>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
        <button type="button" aria-pressed={live} onClick={() => { onLiveChange(true); onAutoRefreshChange(true); }} className={`rounded-md border px-3 py-2 ${live ? 'border-cyan-500 text-cyan-300' : 'border-zinc-700 text-zinc-400'}`}>Automatic / live</button>
        <button type="button" aria-pressed={!live} onClick={() => onLiveChange(false)} className={`rounded-md border px-3 py-2 ${!live ? 'border-cyan-500 text-cyan-300' : 'border-zinc-700 text-zinc-400'}`}>Manual scenario</button>
        {live && <>
          <button type="button" onClick={() => onAutoRefreshChange(!autoRefresh)} className="flex items-center gap-2 rounded-md border border-zinc-700 px-3 py-2 text-zinc-300">{autoRefresh ? <Pause size={12} /> : <Play size={12} />}{autoRefresh ? 'Pause updates' : 'Resume updates'}</button>
          <button type="button" disabled={refreshing} onClick={onRefresh} className="rounded-md border border-zinc-700 px-3 py-2 text-zinc-300 disabled:opacity-50">Refresh now</button>
          <button type="button" onClick={() => setReferenceVersion(value => value + 1)} className="rounded-md border border-zinc-700 px-3 py-2 text-zinc-300">Reset reference</button>
          <span role="status" className={resultStale ? 'text-amber-300' : 'text-cyan-300'}>{resultStale ? 'Waiting / last result stale' : refreshing ? 'Refreshing Alpaca…' : autoRefresh ? 'Polling active · 15s' : 'Updates paused'}</span>
        </>}
      </div>
      {live && <div className="mt-4 grid gap-3 rounded-lg border border-zinc-800 bg-[#090d13] p-3 sm:grid-cols-3">
        <div><p className="text-[10px] text-zinc-500">Latest observed spot</p><p className="mt-1 text-xl text-zinc-100">${fmt(result?.scenario_spot ?? data.spot, 2)}</p><p className="mt-1 break-all text-[10px] text-zinc-500">{result?.spot_timestamp || data.provenance?.spot_timestamp || 'Timestamp unavailable'}</p></div>
        <div><p className="text-[10px] text-zinc-500">Native IV · reference OI weighted / matched sample</p><p className="mt-1 text-xl text-zinc-100">{fmt(currentIv, 2)}{currentIv == null ? '' : '%'}</p><p className="mt-1 text-[10px] text-zinc-500">{result ? `${signed(result.iv_change_pp, 3)} pp since reference` : 'Waiting for fresh native IV'}</p></div>
        <div><p className="text-[10px] text-zinc-500">Reference capture → latest capture</p><p className="mt-1 break-all text-[11px] text-zinc-300">{result?.reference_timestamp || 'Waiting'}<br />→ {result?.snapshot_timestamp || 'Waiting'}</p><p className="mt-1 text-[10px] text-zinc-500">{result ? `${result.eligible_contracts} / ${result.reference_contracts} matched · ${result.added_contracts} new excluded` : 'Reference OI stays fixed'}</p></div>
      </div>}
      {live && <p className="mt-3 text-[11px] leading-5 text-zinc-400">Snapshot polling, update berikutnya setelah permintaan selesai. Harga/IV tidak disinkronkan; feed {data.provenance?.feed || 'unknown'} mengikuti konfigurasi. IV quote-derived dikecualikan dari monitor. Quote/spot &gt;30 menit menunggu data baru; estimasi memakai asumsi dealer di bawah.</p>}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-[11px] text-zinc-400">Actual expiry<select className={input} value={expiry} onChange={event => { setExpiry(event.target.value); setIvOverrides({}); setSelected(null); }}><option value="all">All eligible expiries</option>{expiries.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="text-[11px] text-zinc-400">Assumed dealer inventory<select className={input} value={profile} onChange={event => { setProfile(event.target.value as HedgeProfile); setIvOverrides({}); setSelected(null); }}>{profiles.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        {!live && <><label className="text-[11px] text-zinc-400">Spot change · %<input className={input} type="number" min="-20" max="20" step="0.25" value={spotMove} onChange={event => setSpotMove(Number(event.target.value))} /></label>
        <label className="text-[11px] text-zinc-400">Parallel IV change · vol points<input className={input} type="number" min="-20" max="20" step="0.5" value={ivChange} onChange={event => setIvChange(Number(event.target.value))} /></label>
        <label className="text-[11px] text-zinc-400">Elapsed calendar hours<input className={input} type="number" min="0" max="24" step="0.5" value={hours} onChange={event => setHours(Number(event.target.value))} /></label></>}
        <label className="text-[11px] text-zinc-400">Assumed share of dated OI · {participation}%<input className="mt-3 w-full accent-cyan-400" type="range" min="5" max="100" step="5" value={participation} onChange={event => setParticipation(Number(event.target.value))} /></label>
        <label className="text-[11px] text-zinc-400">Liquidity reference · shares (optional)<input className={input} type="number" min="1" placeholder="Prior session feed volume" value={liquidityInput} onChange={event => setLiquidityInput(event.target.value)} /></label>
        <div className="flex items-end"><div className="w-full rounded-md border border-zinc-800 bg-[#090d13] px-3 py-2 text-[11px] leading-5 text-zinc-400">{data.provenance?.feed || 'Unknown'} options · {data.provenance?.stock_feed || 'unknown'} stock<br/>OI {data.provenance?.oi_dates?.join(', ') || 'date unavailable'}</div></div>
      </div>
      {!valid && <p role="alert" className="mt-3 text-xs text-amber-300">Spot/IV harus dalam ±20; waktu 0–24 jam; referensi likuiditas harus positif. IV per kontrak harus 1–500%. Hasil yang terlihat masih dari skenario sebelumnya.</p>}
      {data.data_source !== 'live' && <p role="status" className="mt-3 text-xs text-amber-300">Butuh chain live Alpaca; data simulasi tidak dipakai.</p>}
      {data.cache?.stale && <p role="status" className="mt-3 text-xs text-amber-300">Snapshot stale. Refresh sumber sebelum menghitung skenario.</p>}
      {quoteAgeMinutes !== null && quoteAgeMinutes > 15 && <p role="status" className="mt-3 rounded-md border border-amber-800/60 bg-amber-950/20 px-3 py-2 text-[11px] leading-5 text-amber-200">Quote opsi terbaru berumur {fmt(quoteAgeMinutes)} menit ({result?.quote_newest}). Cache “fresh” hanya berarti hasil komputasi baru; timestamp sumber tetap menentukan umur data.</p>}
      {busy && <p role="status" className="mt-3 flex items-center gap-2 text-xs text-cyan-300"><RefreshCw size={12} className="animate-spin" /> Repricing chain…</p>}
      {(error || live && sourceError) && <p role="alert" className="mt-3 rounded border border-amber-800/60 p-3 text-xs text-amber-200">{error || sourceError}{live && result ? ' Hasil terakhir dipertahankan dan ditandai stale.' : ''}</p>}
    </section>

    {result && <>
      <section className="grid gap-3 lg:grid-cols-[1.45fr_1fr_1fr]" aria-label="Hedge result">
        <div className={`rounded-xl border ${result.hedge_shares >= 0 ? 'border-emerald-800/60 bg-emerald-950/10' : 'border-rose-800/60 bg-rose-950/10'} p-5`}><p className="text-[10px] uppercase tracking-[.18em] text-zinc-400">Estimated additional hedge</p><div className={`mt-2 flex items-center gap-2 text-3xl font-semibold ${tone(result.hedge_shares)}`}>{result.hedge_shares >= 0 ? <ArrowUpRight size={25} /> : <ArrowDownRight size={25} />}{result.hedge_shares >= 0 ? 'BUY' : 'SELL'} {fmt(Math.abs(result.hedge_shares))}</div><p className="mt-1 text-xs text-zinc-300">{result.ticker} underlying shares · {result.hedge_shares >= 0 ? '+' : '−'}${fmt(Math.abs(result.hedge_notional))} at current spot</p><p className="mt-3 text-[11px] text-zinc-500">Delta repricing: {signed(result.dealer_delta_before_shares)} → {signed(result.dealer_delta_after_shares)} shares</p></div>
        <div className={`${panel}`}><p className="text-[10px] uppercase tracking-wider text-zinc-500">Liquidity-normalized pressure</p><p className={`mt-3 text-2xl font-semibold ${tone(result.hedge_shares)}`}>{result.liquidity.pressure_pct_of_reference == null ? '—' : `${signed(result.liquidity.pressure_pct_of_reference, 3)}%`}</p><p className="mt-2 text-[11px] leading-5 text-zinc-400">of {fmt(result.liquidity.reference_shares)} shares · {result.liquidity.source === 'manual' ? 'manual reference' : `${result.liquidity.stock_feed?.toUpperCase() || 'stock'} prior session ${result.liquidity.reference_date || ''}`}</p><p className="mt-2 text-[10px] text-amber-300">Volume ratio only; not order-book depth or predicted price impact.</p></div>
        <div className={`${panel}`}><p className="text-[10px] uppercase tracking-wider text-zinc-500">{live ? 'Observed change / coverage' : 'Scenario / coverage'}</p><p className="mt-3 text-xl font-semibold text-zinc-100">{signed(result.spot_move_pct, 2)}% <span className="text-zinc-600">/</span> {signed(result.iv_change_pp, 3)} pp</p><p className="mt-1 text-xs text-zinc-400">+{fmt(result.hours, 3)} h · {live ? 'observed' : 'modeled'} spot ${fmt(result.scenario_spot, 2)}</p><p className="mt-3 text-[11px] text-zinc-500">{fmt(result.eligible_contracts)} contracts · {Object.values(result.excluded).reduce((sum, count) => sum + count, 0)} omitted</p></div>
      </section>

      {result.expiry_calendar?.length > 0 && <HedgeFlowCalendar rows={result.expiry_calendar} peak={result.peak_wall} selected={selected} onSelect={item => setSelected(`${item.expiry}:${item.strike}`)} />}

      <HedgeFlowContracts live={live} contracts={result.contracts} selectedWall={wall} overrides={ivOverrides}
        onOverride={(symbol, value) => setIvOverrides(current => ({ ...current, [symbol]: value }))}
        onReset={symbol => setIvOverrides(current => { if (!symbol) return {}; const next = { ...current }; delete next[symbol]; return next; })}
        onSelectWall={(actualExpiry, strike) => setSelected(`${actualExpiry}:${strike}`)} updating={busy} />

      <section className="grid gap-4 lg:grid-cols-[1.45fr_1fr]">
        <div className={panel}><div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-[10px] uppercase tracking-[.18em] text-cyan-300">{live ? 'Automatic hedge wall' : 'Scenario wall'}</p><h5 className="mt-1 text-base font-semibold">Largest strike pressure</h5></div><span className="text-[10px] text-zinc-500">Click a strike · buy right / sell left</span></div>
          <div className="mt-4 max-h-[440px] space-y-1 overflow-y-auto pr-1">{result.walls.slice(0, 25).map(item => { const key = `${item.expiry}:${item.strike}`; const width = Math.max(1, Math.abs(item.hedge_shares) / maxWall * 48); return <button type="button" key={key} onClick={() => setSelected(key)} aria-pressed={wall?.expiry === item.expiry && wall.strike === item.strike} className={`grid w-full grid-cols-[6.8rem_1fr_6rem] items-center gap-2 rounded px-2 py-2 text-[11px] hover:bg-zinc-800/60 focus-visible:outline focus-visible:outline-cyan-400 ${selected === key ? 'bg-cyan-950/30' : ''}`}><span className="text-left text-zinc-300">${fmt(item.strike, 2)} <span className="text-zinc-500">{item.expiry.slice(5)}</span></span><span className="relative h-4 border-l border-zinc-600" style={{ marginLeft: '50%' }}><span className={`absolute top-1 h-2 rounded-sm ${item.hedge_shares >= 0 ? 'bg-emerald-400' : 'bg-rose-400'}`} style={item.hedge_shares >= 0 ? { left: 0, width: `${width}%` } : { right: '100%', width: `${width}%` }} /></span><span className={`text-right ${tone(item.hedge_shares)}`}>{signed(item.hedge_shares)}</span></button>; })}</div>
        </div>
        <div className="space-y-4"><div className={panel}><p className="flex items-center gap-2 text-[10px] uppercase tracking-[.18em] text-cyan-300"><Crosshair size={13} /> Selected wall</p>{wall ? <><p className="mt-3 text-2xl font-semibold">${fmt(wall.strike, 2)} <span className="text-sm text-zinc-400">{wall.expiry}</span></p><p className={`mt-2 text-sm ${tone(wall.hedge_shares)}`}>{wall.hedge_shares >= 0 ? 'Buy' : 'Sell'} {fmt(Math.abs(wall.hedge_shares))} shares</p><div className="mt-4 grid grid-cols-2 gap-3 text-[11px]"><div><p className="text-zinc-500">Assumed-book GEX</p><p className="mt-1 text-zinc-200">${fmt(wall.gex_usd_per_1pct)} / 1%</p></div><div><p className="text-zinc-500">Dated OI / contracts</p><p className="mt-1 text-zinc-200">{fmt(wall.oi)} / {fmt(wall.contracts)}</p></div></div></> : <p className="mt-3 text-xs text-zinc-500">No wall in selected universe.</p>}<p className="mt-4 text-[10px] leading-4 text-zinc-500">Strike hotspot = model contribution; it is not an execution level or observed dealer wall.</p></div>
          <div className={panel}><h5 className="text-xs font-semibold text-zinc-200">{live ? 'Observed-change attribution' : 'Joint shock attribution'}</h5><p className="mt-1 text-[10px] text-zinc-500">Symmetric Shapley allocation, including interactions</p>{(['spot', 'iv', 'time'] as const).map(axis => <div key={axis} className="mt-3 flex justify-between border-b border-zinc-800 pb-2 text-xs"><span className="uppercase text-zinc-400">{axis}</span><span className={tone(result.attribution_hedge_shares[axis])}>{signed(result.attribution_hedge_shares[axis])} sh</span></div>)}</div>
        </div>
      </section>

      <section className={panel}><div className="flex flex-wrap items-baseline justify-between gap-2"><div><p className="text-[10px] uppercase tracking-[.18em] text-cyan-300">Assumed-book sensitivities</p><h5 className="mt-1 text-base font-semibold">DEX → higher-order Greeks</h5></div><span className="text-[10px] text-zinc-500">Local BSM derivatives at current spot / IV / modeled time</span></div><div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{metricLabels.map(item => <div title={item.help} key={item.key} className="rounded-lg border border-zinc-800 bg-[#090d13] p-3"><p className="text-[11px] font-semibold text-zinc-300">{item.label}</p><p className={`mt-2 text-lg font-semibold ${tone(result.exposure[item.key] || 0)}`}>{compact(result.exposure[item.key] || 0)}</p><p className="mt-1 text-[10px] text-zinc-500">{item.unit}</p></div>)}</div><p className="mt-3 text-[10px] text-zinc-500">Volga/Vomma describes option volatility risk; it is excluded from share hedge flow. Speed, Zomma and Color describe how gamma changes; the headline comes from exact delta repricing.</p></section>

      <section className={panel}><h5 className="text-xs font-semibold text-zinc-200">Optional futures notional equivalence</h5><p className="mt-1 text-[11px] text-zinc-500">Isi mark futures sendiri; ini pembagian notional, bukan estimasi order ES atau hedge ratio berbasis beta.</p><div className="mt-3 grid gap-3 sm:grid-cols-3"><label className="text-[11px] text-zinc-400">Futures mark / index level<input className={input} type="number" min="0" step="0.25" placeholder="Manual" value={futuresPrice} onChange={event => setFuturesPrice(event.target.value)} /></label><label className="text-[11px] text-zinc-400">USD multiplier<input className={input} type="number" min="1" step="1" value={futuresMultiplier} onChange={event => setFuturesMultiplier(Number(event.target.value))} /></label><div className="rounded-md border border-zinc-800 p-3"><p className="text-[10px] text-zinc-500">Notional-equivalent contracts</p><p className={`mt-1 text-xl font-semibold ${tone(result.hedge_shares)}`}>{futureEquivalent == null ? '—' : signed(futureEquivalent, 2)}</p></div></div></section>
      <p className="px-1 text-[11px] leading-5 text-zinc-500">{result.basis} Quote newest {result.quote_newest || 'unknown'}; OI {result.oi_dates.join(', ') || 'date unavailable'}. Feed indicative quotes are modified, not executable OPRA. BSM uses zero dividend and the reference calendar DTE / 0DTE 0.5-day floor; elapsed hours {live ? 'follow capture timestamps; expiry timing remains approximate' : 'are a scenario'}. SPX index options are not in this stock/ETF chain; SPY is not relabelled SPX.</p>
    </>}
  </div>;
}
