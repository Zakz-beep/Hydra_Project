"use client";

import {useEffect, useMemo, useRef, useState} from 'react';
import {CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import {ArrowRightLeft, Download, FlaskConical, Play} from 'lucide-react';
import {downloadResearch, HistoricalDay, HistoryParameters, HestonComparisonResult, marketdata} from '../../lib/marketdataHistory';
import {historicalDTE} from '../../lib/historicalSurface';

const field='rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus-visible:outline focus-visible:outline-cyan-400 disabled:opacity-40';
const panel='min-w-0 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4';
const fmt=(v:number|null|undefined)=>v==null?'—':v.toLocaleString('en-US',{maximumFractionDigits:2});
const compact=(v:number)=>new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2}).format(v);
const colors={bsm:'#22d3ee',heston:'#c084fc'};
type Model='bsm'|'heston';
const labels={gex:'Net GEX · USD / 1%',gamma_flip:'Gamma flip',call_wall:'Call wall',put_wall:'Put wall',max_pain:'Max pain'};

export default function HestonComparison({day,parameters}:{day:HistoricalDay;parameters:HistoryParameters}) {
  const [mode,setMode]=useState<Model|'compare'>('compare');
  const [expiry,setExpiry]=useState('');
  const [weekday,setWeekday]=useState('');
  const [horizon,setHorizon]=useState(90);
  const [zoom,setZoom]=useState(25);
  const [result,setResult]=useState<{key:string;data:HestonComparisonResult}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const abort=useRef<AbortController|null>(null);
  const eligible=useMemo(()=>Array.from(new Set((day.contracts||[]).filter(c=>day.spot && c.t>=7/365 && c.t<=90/365 && Math.abs(c.strike/day.spot-1)<=.2 && Math.abs(c.delta)>=.02 && Math.abs(c.delta)<=.98).map(c=>c.expiry))).sort(),[day]);
  const available=eligible.filter(e=>historicalDTE(day.date,e)<=horizon && (!weekday || new Date(`${e}T00:00:00Z`).getUTCDay()===Number(weekday)));
  const selected=expiry && available.includes(expiry)?[expiry]:available;
  const request={...parameters,start:day.date,end:day.date,captured_at:day.captured_at,expiries:selected};
  const key=JSON.stringify(request);
  const data=result?.key===key?result.data:null;
  useEffect(()=>{abort.current?.abort();setBusy(false);setError('');return()=>abort.current?.abort();},[key]);
  async function run(){
    abort.current?.abort();const controller=new AbortController();abort.current=controller;setBusy(true);setError('');
    try {const value=await marketdata<HestonComparisonResult>('heston-comparison',request,'POST',controller.signal);if(!controller.signal.aborted)setResult({key,data:value});}
    catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Comparison failed.');}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  const active:Model=mode==='compare'?'heston':mode;
  const visible:Model[]=mode==='compare'?['bsm','heston']:[mode];
  const points=data?.models.bsm.profile.map((p,i)=>({strike:p.strike,bsm:p.net,heston:data.models.heston.profile[i]?.net}))||[];
  const curve=data?.spot_grid.map((spot,i)=>({strike:spot,bsm:data.models.bsm.curve[i],heston:data.models.heston.curve[i]})).filter(p=>Math.abs(p.strike/data.spot-1)<=zoom/100+.000001)||[];
  function chart(rows:typeof points,sweep=false){return <div className="h-80"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={rows} margin={{top:25,right:16,left:0,bottom:4}}>
    <CartesianGrid stroke="#27272a" vertical={false}/><XAxis type="number" dataKey="strike" domain={['dataMin','dataMax']} tick={{fill:'#a1a1aa',fontSize:10}} tickFormatter={fmt}/><YAxis width={65} tick={{fill:'#a1a1aa',fontSize:10}} tickFormatter={compact}/>
    <Tooltip contentStyle={{background:'#09090b',border:'1px solid #3f3f46',fontSize:11}} formatter={(v:number)=>`$${fmt(v)} / 1%`} labelFormatter={v=>`${sweep?'Scenario spot':'Strike'} $${fmt(Number(v))}`}/><Legend wrapperStyle={{fontSize:11}}/>
    <ReferenceLine y={0} stroke="#71717a"/>{day.spot!=null && <ReferenceLine x={day.spot} stroke="#e4e4e7" strokeDasharray="4 4" label={{value:'Spot',fill:'#a1a1aa',fontSize:10,position:'insideTopRight'}}/>}
    {visible.map(m=><Line key={m} dataKey={m} name={m.toUpperCase()} stroke={colors[m]} strokeWidth={2} dot={false} isAnimationActive={false}/>)}
    {sweep && data && visible.map(m=>data.models[m].levels.gamma_flip==null?null:<ReferenceLine key={m} x={data.models[m].levels.gamma_flip!} stroke={colors[m]} strokeDasharray="3 3" label={{value:`${m.toUpperCase()} flip`,fill:colors[m],fontSize:9,position:m==='bsm'?'insideBottomRight':'insideTopLeft'}}/>)}
  </ComposedChart></ResponsiveContainer></div>;}

  return <section className="min-w-0 space-y-4" data-testid="heston-comparison">
    <header className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-violet-900/60 bg-gradient-to-r from-violet-950/40 to-zinc-950 p-5">
      <div><p className="mb-2 flex items-center gap-2 text-[10px] uppercase tracking-[.18em] text-violet-300"><FlaskConical size={14}/>Historical model lab</p><h3 className="text-xl font-semibold text-zinc-100">BSM <span className="text-zinc-600">vs</span> Heston</h3><p className="mt-2 text-xs text-zinc-400">{parameters.ticker} · {day.date} · Spot ${fmt(day.spot)} · Same contracts. Same OI.</p></div>
      <div role="group" aria-label="GEX pricing model" className="flex rounded-lg border border-zinc-700 bg-zinc-950 p-1">{(['bsm','heston','compare'] as const).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)} className={`rounded-md px-4 py-2 text-xs font-medium focus-visible:outline focus-visible:outline-cyan-400 ${mode===m?'bg-zinc-800 text-white':'text-zinc-400 hover:text-white'}`}>{m==='compare'?'Compare':m.toUpperCase()}</button>)}</div>
    </header>
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Heston expiry horizon" className={field} value={horizon} onChange={e=>{setHorizon(Number(e.target.value));setExpiry('');}}>{[14,30,60,90].map(n=><option key={n} value={n}>7–{n} DTE scope</option>)}</select>
      <select aria-label="Heston expiry weekday" className={field} value={weekday} onChange={e=>{setWeekday(e.target.value);setExpiry('');}}><option value="">All weekdays</option>{['Monday','Tuesday','Wednesday','Thursday','Friday'].map((d,i)=><option key={d} value={i+1}>{d}</option>)}</select>
      <select aria-label="Heston actual expiry" className={field} value={available.includes(expiry)?expiry:''} onChange={e=>setExpiry(e.target.value)}><option value="">All matching expiries ({available.length})</option>{available.map(e=><option key={e} value={e}>{e} · {historicalDTE(day.date,e)} DTE</option>)}</select>
      <button className={`${field} flex items-center gap-2 border-violet-700 bg-violet-950/60 text-violet-100`} disabled={busy||!selected.length} onClick={run}><Play size={13}/>{busy?'Calibrating…':'Run comparison'}</button>
      <button className={`${field} flex items-center gap-2`} disabled={!data} onClick={()=>data&&downloadResearch(data,`${parameters.ticker}-${day.date}-heston-gex.json`)}><Download size={13}/>Export</button>
    </div>
    <p className="text-[11px] leading-relaxed text-zinc-500">Kalibrasi menggunakan seluruh universe eligible dari Run analysis; pilihan expiry di sini hanya menyaring exposure. 7–90 hari tersisa, strike ±20%, |BSM delta| 0.02–0.98. BSM/Heston memakai subset yang identik. Tidak termasuk 0DTE.</p>
    {error && <p role="alert" className="rounded-lg border border-rose-900 bg-rose-950/20 p-4 text-xs text-rose-200">{error}</p>}
    {busy && <p role="status" className="rounded-lg border border-violet-900 p-4 text-xs text-violet-200">Mengkalibrasi dua starting points dan memeriksa kestabilan gamma. Biasanya puluhan detik; maksimal sekitar 80 detik. Tidak memakai kredit MarketData.</p>}
    {!data && !busy && <div className={`${panel} py-10 text-center`}><ArrowRightLeft className="mx-auto mb-3 text-violet-400" size={24}/><p className="text-sm text-zinc-200">{selected.length?'Bandingkan risiko dari dua model pricing':'Tidak ada expiry eligible pada scope ini'}</p><p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-zinc-500">Run comparison untuk kalibrasi dari arsip lokal. Setelah selesai, ganti BSM / Heston secara instan. Perubahan tanggal atau parameter membutuhkan Run comparison lagi; hasil kalibrasi yang sama disimpan sementara di server.</p></div>}
    {data && <>
      <div className="flex flex-wrap items-center gap-3 text-xs"><span className={`rounded-full border px-3 py-1 ${data.diagnostics.fit_status==='fit_warning'?'border-amber-800 bg-amber-950/40 text-amber-300':'border-emerald-800 bg-emerald-950/40 text-emerald-300'}`}>{data.diagnostics.fit_status==='fit_warning'?'Fit warning':'Optimizer converged'}</span><span className="text-zinc-400">{data.models[active].contracts_used.toLocaleString()} selected contracts · {selected.length} expiries · {fmt(data.diagnostics.oi_coverage*100)}% OI retained from BSM replay</span></div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">{(Object.keys(labels) as (keyof typeof labels)[]).map(k=>{const v=data.models[active].levels[k];return <div className={panel} key={k}><p className="text-[10px] uppercase tracking-wide text-zinc-500">{labels[k]}</p><p className="mt-3 font-mono text-xl" style={{color:colors[active]}}>{v==null?'—':k==='gex'?compact(v):fmt(v)}</p><p className="mt-2 text-[10px] text-zinc-500">{mode==='compare'?`Heston · BSM ${data.models.bsm.levels[k]==null?'—':k==='gex'?compact(data.models.bsm.levels[k]!):fmt(data.models.bsm.levels[k])}`:active.toUpperCase()}</p></div>;})}</div>
      {mode==='compare' && <div className={`${panel} overflow-x-auto`}><table className="w-full text-left text-xs"><caption className="mb-3 text-left text-zinc-400">Model difference · identical selected inventory</caption><thead className="text-zinc-500"><tr><th className="pb-2 font-normal">Metric</th><th className="pb-2 font-normal text-cyan-300">BSM</th><th className="pb-2 font-normal text-violet-300">Heston</th><th className="pb-2 font-normal">Heston − BSM</th></tr></thead><tbody>{(Object.keys(labels) as (keyof typeof labels)[]).map(k=>{const b=data.models.bsm.levels[k],h=data.models.heston.levels[k];const show=(v:number|null)=>v==null?'—':k==='gex'?compact(v):fmt(v);return <tr className="border-t border-zinc-800" key={k}><th className="whitespace-nowrap py-2 pr-4 font-normal text-zinc-400">{labels[k]}</th><td className="pr-4 font-mono text-cyan-200">{show(b)}</td><td className="pr-4 font-mono text-violet-200">{show(h)}</td><td className="font-mono text-zinc-300">{show(b==null||h==null?null:h-b)}</td></tr>;})}</tbody></table></div>}
      <div className="grid gap-4 xl:grid-cols-2"><div className={panel}><h4 className="text-sm text-zinc-200">Net GEX by strike</h4><p className="mt-1 text-[11px] text-zinc-500">USD exposure per 1% spot move · selected inventory</p>{chart(points)}</div><div className={panel}><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm text-zinc-200">Spot scenarios & gamma flip</h4><select className={field} aria-label="Heston scenario display range" value={zoom} onChange={e=>setZoom(Number(e.target.value))}>{[10,25,50].map(n=><option key={n} value={n}>Spot ±{n}%</option>)}</select></div><p className="mt-1 text-[11px] text-zinc-500">Frozen IV / parameters · flip always computed over 50–150% spot</p>{chart(curve,true)}</div></div>
      <p className="text-[11px] text-zinc-500">Jika gamma flip berisi —, tidak ada strict crossing dalam sweep. Max pain tersedia hanya untuk satu expiry dan identik pada kedua model, berdasarkan OI subset riset terpilih. Walls adalah maksimum GEX per sisi, bukan maksimum OI.</p>
      <div className="grid gap-4 lg:grid-cols-2"><section className={panel}><h4 className="mb-4 text-sm text-zinc-200">Heston calibration health <span className="ml-2 text-xs text-zinc-500">{fmt(data.diagnostics.elapsed_seconds)}s</span></h4><dl className="grid grid-cols-2 gap-4 text-xs">{[['Prices inside bid–ask',`${fmt(data.diagnostics.inside_spread*100)}%`],['Price RMSE (all eligible)',`$${fmt(data.diagnostics.price_rmse)}`],['Held-out quote RMSE',`$${fmt(data.diagnostics.holdout_rmse)}`],['Calibration quotes',fmt(data.diagnostics.calibration_quotes)],['Gamma bump discrepancy',`${fmt(data.diagnostics.max_gamma_relative_error*100)}%`],['Converged starts',`${data.diagnostics.converged_starts} / ${data.diagnostics.starts}`]].map(([l,v])=><div key={l}><dt className="text-zinc-500">{l}</dt><dd className="mt-1 font-mono text-zinc-200">{v}</dd></div>)}</dl><p className="mt-4 text-[11px] leading-relaxed text-zinc-500">Held-out quotes berasal dari capture yang sama, bukan pengujian out-of-time. Converged tidak berarti fit bagus atau model benar.</p></section>
      <section className={panel}><h4 className="mb-4 text-sm text-zinc-200">Heston parameters · risk-neutral</h4><dl className="grid grid-cols-2 gap-4 text-xs">{[['Initial volatility √v₀',`${fmt(Math.sqrt(data.calibration_parameters.v0)*100)}%`],['Long-run volatility √θ',`${fmt(Math.sqrt(data.calibration_parameters.theta)*100)}%`],['Mean reversion κ',fmt(data.calibration_parameters.kappa)],['Vol of variance ξ',fmt(data.calibration_parameters.xi)],['Spot–variance correlation ρ',fmt(data.calibration_parameters.rho)],['Feller margin 2κθ − ξ²',fmt(data.diagnostics.feller_margin)]].map(([l,v])=><div key={l}><dt className="text-zinc-500">{l}</dt><dd className="mt-1 font-mono text-violet-200">{v}</dd></div>)}</dl></section></div>
      <details className={panel}><summary className="cursor-pointer text-xs text-zinc-300">Methodology, provenance & limitations</summary><ul className="mt-3 space-y-2 pl-4 text-xs leading-relaxed text-zinc-500">{data.warnings.map(w=><li className="list-disc" key={w}>{w}</li>)}</ul><p className="mt-3 break-all font-mono text-[10px] text-zinc-500">{data.version} · Capture {data.captured_at} · r {fmt(parameters.rate*100)}% · q {fmt(parameters.dividend_yield*100)}%</p></details>
    </>}
  </section>;
}
