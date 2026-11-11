"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import type {HistoryAnalysis} from '../../lib/marketdataHistory';
import {historyRequest,HISTORY_INTERVALS,type AlpacaHistoryStatus} from '../../lib/alpacaHistory';
import {PRICE_INTERVALS,type PriceInterval,type PriceBar,type UnderlyingPrices,type DisplayZone,dailyPrices,formatPriceTime,intraday,levelDate,priceCsv,priceSlots} from '../../lib/historyPrices';
import HistoricalPriceChart from './HistoricalPriceChart';

const button='rounded-md border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40';
const field='min-w-0 rounded-md border border-zinc-700 bg-zinc-950 p-2 text-xs text-zinc-200';
const number=(v:number|null|undefined)=>v==null?'—':v.toLocaleString('en-US',{maximumFractionDigits:2});
const compact=(v:number|null|undefined)=>v==null?'—':new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2}).format(v);
export default function HistoricalPriceWorkspace({analysis,onReplay}:{analysis:HistoryAnalysis;onReplay:(date:string)=>void}) {
  const [interval,setInterval]=useState<PriceInterval>('1D'),[range,setRange]=useState('all');
  const [start,setStart]=useState(analysis.parameters.start),[end,setEnd]=useState(analysis.parameters.end);
  const [feed,setFeed]=useState<'iex'|'sip'>('iex'),[loaded,setLoaded]=useState<UnderlyingPrices|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [mode,setMode]=useState<'candles'|'line'>('candles'),[zone,setZone]=useState<DisplayZone>('ET');
  const [overlays,setOverlays]=useState<string[]>(['call_wall','put_wall','gamma_flip']),[averages,setAverages]=useState<number[]>([]);
  const [cursor,setCursor]=useState<number|null>(null),[playing,setPlaying]=useState(false);
  const [hover,setHover]=useState<PriceBar|null|undefined>(undefined),[selectedTime,setSelectedTime]=useState<number|null>(null);
  const pending=useRef<AbortController|null>(null),feedEdited=useRef(false);
  useEffect(()=>{
    const controller=new AbortController();
    historyRequest<AlpacaHistoryStatus>(`status?ticker=${encodeURIComponent(analysis.parameters.ticker)}`,controller.signal)
      .then(s=>{if(!controller.signal.aborted&&!feedEdited.current)setFeed(s.stock_feed==='sip'?'sip':'iex');}).catch(()=>{});
    return()=>{controller.abort();pending.current?.abort();};
  },[analysis]);
  const draftIntraday=intraday(interval);
  const shownInterval=draftIntraday&&loaded?(Object.keys(PRICE_INTERVALS) as (keyof typeof PRICE_INTERVALS)[]).find(k=>PRICE_INTERVALS[k]===loaded.parameters.interval)!:interval;
  const shownStart=draftIntraday&&loaded?loaded.parameters.start:start,shownEnd=draftIntraday&&loaded?loaded.parameters.end:end;
  const sessions=draftIntraday&&loaded?loaded.session_calendar:analysis.session_calendar||[];
  const bars=useMemo(()=>draftIntraday?(loaded?.bars||[]).map(b=>({...b,captured_at:loaded!.captured_at})):dailyPrices(analysis,interval,start,end),[draftIntraday,loaded,analysis,interval,start,end]);
  const visible=useMemo(()=>cursor===null?bars:bars.slice(0,cursor),[bars,cursor]);
  const active=hover===undefined?visible.find(b=>b.time===selectedTime)||visible.at(-1)||null:hover;
  const reference=active?levelDate(active,shownInterval,sessions):null;
  const context=analysis.days.find(d=>d.date===reference);
  const stale=draftIntraday&&!!loaded&&(loaded.parameters.start!==start||loaded.parameters.end!==end||loaded.parameters.stock_feed!==feed||loaded.parameters.interval!==PRICE_INTERVALS[interval as keyof typeof PRICE_INTERVALS]);
  const source=draftIntraday?`ALPACA · ${loaded?.feed?.toUpperCase()||feed.toUpperCase()} · ${loaded?.cache_hit?'LOCAL CACHE':'RETRIEVAL'}`:'MARKETDATA · ARCHIVED EOD';
  const metadata=`${analysis.parameters.ticker} · ${source} · ${shownInterval} · capture ${draftIntraday?loaded?.captured_at||'—':visible.at(-1)?.captured_at||'—'} · levels ${reference||'—'}`;
  const slots=useMemo(()=>priceSlots(bars,shownInterval,sessions,shownStart,shownEnd),[bars,shownInterval,sessions,shownStart,shownEnd]);
  const missing=slots.filter(s=>!s.bar).length;
  useEffect(()=>{setCursor(null);setPlaying(false);setHover(undefined);setSelectedTime(null);},[bars]);
  useEffect(()=>{
    if(!playing)return;
    const timer=window.setInterval(()=>setCursor(n=>{const next=(n??1)+1;if(next>=bars.length)setPlaying(false);return Math.min(next,bars.length);}),600);
    return()=>clearInterval(timer);
  },[playing,bars.length]);
  function chooseRange(value:string) {
    setRange(value);
    if(value==='custom')return;
    const days=analysis.session_calendar||[], first=value==='all'?days[0]:days.at(-Number(value));
    setStart(first?.date||analysis.parameters.start);setEnd(days.at(-1)?.date||analysis.parameters.end);
  }
  function chooseInterval(value:PriceInterval) {
    setInterval(value);setPlaying(false);setCursor(null);setHover(undefined);
    if(intraday(value)&&!draftIntraday)chooseRange('5');
  }
  async function load(refresh=false) {
    if(!intraday(interval))return;
    pending.current?.abort();const controller=new AbortController();pending.current=controller;
    setBusy(true);setError('');
    try {
      const result=await historyRequest<UnderlyingPrices>('underlying',controller.signal,{ticker:analysis.parameters.ticker,start,end,interval:PRICE_INTERVALS[interval],stock_feed:feed,refresh});
      if(!controller.signal.aborted)setLoaded(result);
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Underlying prices unavailable');}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  function cancel(){pending.current?.abort();setBusy(false);setError('Request cancelled. Harga yang sudah dimuat tetap tersedia.');}
  function csv(){const url=URL.createObjectURL(new Blob([priceCsv(visible,analysis.parameters.ticker,shownInterval,draftIntraday?loaded?.feed||feed:'eod',sessions)],{type:'text/csv'}));const link=document.createElement('a');link.href=url;link.download=`${analysis.parameters.ticker}-history-prices.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  return <section aria-label="History price workspace" className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/60">
    <header className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold text-zinc-100">Price workspace <span className="font-mono text-cyan-400">{analysis.parameters.ticker}</span></h3><p className="mt-1 text-[11px] text-zinc-500">Harga {draftIntraday?'intraday Alpaca':'EOD lokal'} · Greeks tetap observasi EOD MarketData</p></div><button className={button} disabled={!visible.length} onClick={csv}>Export CSV harga</button></div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Price timeframe">{(['1m','5m','15m','1h','1D','1W','1M'] as PriceInterval[]).map(value=><button key={value} className={`${button} ${interval===value?'border-cyan-700 bg-cyan-950/40 text-cyan-200':''}`} aria-pressed={interval===value} onClick={()=>chooseInterval(value)}>{value}</button>)}</div>
      <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <label className="text-[11px] text-zinc-500">Rentang<select aria-label="Price range" className={`${field} mt-1 w-full`} value={range} onChange={e=>chooseRange(e.target.value)}>{['5','20','60','all','custom'].map(r=><option key={r} value={r}>{r==='all'?'All':r==='custom'?'Custom':`${r} sesi`}</option>)}</select></label>
        <label className="text-[11px] text-zinc-500">Dari<input aria-label="Price start date" type="date" min={analysis.parameters.start} max={analysis.parameters.end} value={start} className={`${field} mt-1 w-full`} onChange={e=>{setStart(e.target.value);setRange('custom');}}/></label>
        <label className="text-[11px] text-zinc-500">Sampai<input aria-label="Price end date" type="date" min={analysis.parameters.start} max={analysis.parameters.end} value={end} className={`${field} mt-1 w-full`} onChange={e=>{setEnd(e.target.value);setRange('custom');}}/></label>
        <label className="text-[11px] text-zinc-500">Timezone<select aria-label="Price timezone" className={`${field} mt-1 w-full`} value={zone} onChange={e=>setZone(e.target.value as DisplayZone)}>{['ET','UTC','WIB'].map(z=><option key={z}>{z}</option>)}</select></label>
        <label className="text-[11px] text-zinc-500">Tampilan<select aria-label="Price chart type" className={`${field} mt-1 w-full`} value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="candles">Candlestick</option><option value="line">Line</option></select></label>
        {draftIntraday&&<label className="text-[11px] text-zinc-500">Feed Alpaca<select aria-label="Underlying stock feed" className={`${field} mt-1 w-full`} value={feed} onChange={e=>{feedEdited.current=true;setFeed(e.target.value as typeof feed);}}><option value="iex">IEX</option><option value="sip">SIP</option></select></label>}
      </div>
      {draftIntraday&&<div className="flex flex-wrap items-center gap-2"><button className={`${button} border-cyan-800 text-cyan-200`} disabled={busy||!start||start>end} onClick={()=>load()}>Load prices</button><button className={button} disabled={busy||!start||start>end} onClick={()=>load(true)}>Refresh from Alpaca</button>{busy?<button className={button} onClick={cancel}>Cancel request</button>:<span className="text-[11px] text-zinc-500">Explicit load · batas {HISTORY_INTERVALS[PRICE_INTERVALS[interval as keyof typeof PRICE_INTERVALS]]} hari kalender · sesi reguler XNYS</span>}</div>}
      {busy&&<p role="status" className="text-xs text-cyan-300">Memuat harga Alpaca…</p>}
      {stale&&<p role="status" className="rounded border border-amber-900/60 p-2 text-xs text-amber-200">Inputs changed · belum diperbarui. Chart masih {shownInterval} {shownStart} → {shownEnd} / {loaded?.feed.toUpperCase()}.</p>}
      {error&&<p role="alert" className="rounded border border-red-900/60 p-2 text-xs text-red-300">{error}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-zinc-400">{[['call_wall','Call wall'],['put_wall','Put wall'],['gamma_flip','Gamma flip']].map(([key,label])=><label key={key} className="flex items-center gap-2"><input type="checkbox" checked={overlays.includes(key)} onChange={e=>setOverlays(values=>e.target.checked?[...values,key]:values.filter(v=>v!==key))}/>{label}</label>)}{[20,50].map(n=><label key={n} className="flex items-center gap-2"><input type="checkbox" checked={averages.includes(n)} onChange={e=>setAverages(values=>e.target.checked?[...values,n]:values.filter(v=>v!==n))}/>SMA{n}</label>)}</div>
    </header>
    <div aria-label="Price crosshair OHLCV" className="flex flex-wrap gap-x-4 gap-y-1 border-y border-zinc-800 bg-zinc-900/40 px-4 py-2 font-mono text-[11px] text-zinc-300" aria-live="off"><span>{active?formatPriceTime(active.time,zone,!intraday(shownInterval)):'—'} {intraday(shownInterval)&&zone}</span>{(['open','high','low','close','volume'] as const).map(k=><span key={k}>{k==='volume'?'V':k[0].toUpperCase()} {number(active?.[k])}</span>)}{active?.partial&&<span className="text-amber-300">partial</span>}</div>
    <HistoricalPriceChart bars={visible} interval={shownInterval} sessions={sessions} start={shownStart} end={shownEnd} days={analysis.days} mode={mode} zone={zone} overlays={overlays} averages={averages} metadata={metadata} onHover={setHover} onSelect={bar=>{setSelectedTime(bar.time);const day=levelDate(bar,shownInterval,sessions);onReplay(day&&analysis.days.some(d=>d.date===day)?day:'');}}/>
    {!bars.length&&<p className="p-4 text-center text-xs text-zinc-400">{draftIntraday&&!loaded?'Pilih rentang dan Load prices untuk harga intraday.':'Belum ada bar harga di rentang ini. Data kosong tetap menjadi gap.'}</p>}
    <div className="space-y-3 border-t border-zinc-800 p-4">
      <div className="flex flex-wrap items-center gap-2"><button className={button} disabled={!bars.length} onClick={()=>{setPlaying(false);setCursor(cursor===null?1:null);setHover(undefined);}}>{cursor===null?'Start playback':'Exit playback'}</button><button className={button} disabled={!bars.length} onClick={()=>{if(cursor===null||cursor>=bars.length)setCursor(1);setPlaying(!playing);setHover(undefined);}}>{playing?'Pause':'Play'}</button><button className={button} disabled={cursor===null||cursor>=bars.length} onClick={()=>{setPlaying(false);setCursor(n=>Math.min((n||1)+1,bars.length));setHover(undefined);}}>Next bar</button><span className="font-mono text-[11px] text-zinc-500">{visible.length} / {bars.length} bar</span></div>
      <input aria-label="Price playback scrubber" className="w-full accent-cyan-500" type="range" min={1} max={Math.max(1,bars.length)} value={cursor??Math.max(1,bars.length)} disabled={!bars.length} onChange={e=>{setPlaying(false);setCursor(Number(e.target.value));setHover(undefined);}}/>
      <p className="text-[11px] text-zinc-500">Playback menampilkan bar lengkap yang sudah dimuat; close tidak dianggap diketahui pada awal bar. Ekspor mengikuti bar yang terlihat.</p>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{[['Net GEX · $ / 1%',compact(context?.gex)],['OI-weighted IV',context?.mean_iv==null?'—':`${(context.mean_iv*100).toFixed(2)}%`],['OI coverage',context?.oi_coverage==null?'—':`${(context.oi_coverage*100).toFixed(1)}%`],['Modeled contracts',context?`${context.contracts_used} / ${context.raw_contracts}`:'—']].map(([label,value])=><div key={label} className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3"><p className="text-[10px] text-zinc-500">{label}</p><p className="mt-1 font-mono text-lg text-zinc-200">{value}</p></div>)}</div>
      <p className="break-words font-mono text-[11px] text-zinc-400">{source} · {shownInterval} · {shownStart} → {shownEnd}<br/>Price capture: {active?.captured_at||loaded?.captured_at||'—'}<br/>Levels / Greeks EOD: {reference||'—'} · Chain capture: {context?.captured_at||'unavailable'}</p>
      {!context&&<p className="text-xs text-amber-300">Snapshot EOD {reference||'referensi'} tidak tersedia dalam analisis. Overlay dan konteks Greeks kosong.</p>}
      <details className="text-[11px] text-zinc-500"><summary className="cursor-pointer text-zinc-300">Coverage harga · {bars.length} bar · {missing} gap · {bars.filter(b=>b.partial).length} partial</summary><p className="mt-2">{missing} slot bar tanpa harga; volume yang tidak tersedia tetap kosong. SMA memulai ulang setelah gap atau periode partial. Weekly/monthly memakai OHLCV sesi tersimpan; periode yang terpotong atau kehilangan sesi diberi partial.</p>{draftIntraday&&loaded&&<><p className="mt-2">Sessions without bars: {loaded.coverage.sessions_without_bars.join(' · ')||'none'} · Rejected: {loaded.quality.rejected_rows} · Outside RTH: {loaded.quality.outside_regular_session}</p><p className="mt-2">{loaded.basis}</p>{loaded.warnings.map(w=><p key={w} className="text-amber-300">{w}</p>)}</>}</details>
    </div>
  </section>;
}
