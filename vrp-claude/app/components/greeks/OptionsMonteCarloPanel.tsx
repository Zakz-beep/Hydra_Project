"use client";
import {ReactNode,useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import {AlertTriangle,CheckCircle2,CircleDashed,Database,Download,Play,SlidersHorizontal} from 'lucide-react';
import {downloadResearch,HistoricalDay,HistoryParameters,marketdata} from '../../lib/marketdataHistory';
import {originStatus} from '../../lib/optionsMonteCarlo';
import type {MonteCarloOrigin,OptionsMonteCarloRequest,OptionsMonteCarloResult} from '../../lib/optionsMonteCarlo';
import type {StrategyDraft} from '../../lib/optionsStrategy';
import {field,fmt,panel,usd} from './strategyLabUi';

const MonteCarloChart=dynamic(()=>import('./OptionsMonteCarloCharts'),{ssr:false,loading:()=> <div role="status" className="flex h-full items-center justify-center text-sm text-zinc-400">Loading calibration chart…</div>});
const pct=(value:number|null|undefined)=>value==null?'—':`${(value*100).toFixed(1)}%`;

function StatusBadge({row}:{row:MonteCarloOrigin}){
  const status=originStatus(row);
  const style=status.code==='breach'?'border-rose-900 bg-rose-950/30 text-rose-200':status.code==='evaluated'?'border-emerald-900 bg-emerald-950/30 text-emerald-200':'border-amber-900 bg-amber-950/30 text-amber-200';
  const Icon=status.code==='breach'?AlertTriangle:status.code==='evaluated'?CheckCircle2:CircleDashed;
  return <span title={status.detail||undefined} className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] ${style}`}><Icon size={11}/>{status.label}</span>;
}

export default function OptionsMonteCarloPanel({day,parameters,strategies,active,pricing,fee,expiry,archiveDates,editor}:{day:HistoricalDay;parameters:HistoryParameters;strategies:StrategyDraft[];active:number;pricing:string;fee:number;expiry:string;archiveDates:string[];editor:ReactNode}){
  const lastArchived=archiveDates.filter(date=>date>=day.date&&date<=expiry).sort().at(-1)||day.date;
  const [backtestEnd,setBacktestEnd]=useState(lastArchived);
  const [horizon,setHorizon]=useState<1|5|10>(5),[lookback,setLookback]=useState(60),[minimum,setMinimum]=useState(20);
  const [tenor,setTenor]=useState(30),[tolerance,setTolerance]=useState(7),[block,setBlock]=useState(5);
  const [paths,setPaths]=useState(20000),[seed,setSeed]=useState(7);
  const [response,setResponse]=useState<{key:string;data:OptionsMonteCarloResult}|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[chartError,setChartError]=useState('');
  const abort=useRef<AbortController|null>(null);
  const request:OptionsMonteCarloRequest={...parameters,start:day.date,end:day.date,captured_at:day.captured_at,backtest_end:backtestEnd,pricing:pricing as 'bid_ask'|'mid',fee_per_contract:fee,horizon_sessions:horizon,lookback_observations:lookback,minimum_observations:minimum,iv_tenor_days:tenor,iv_tenor_tolerance:tolerance,block_length:block,paths,seed,strategies};
  const key=JSON.stringify(request),data=response?.key===key?response.data:null;
  const valid=backtestEnd>=day.date&&backtestEnd<=expiry&&minimum<=lookback&&block<=horizon&&tenor-tolerance<=parameters.max_dte&&paths>=1000&&paths<=100000;
  useEffect(()=>{abort.current?.abort();setBusy(false);setError('');setChartError('');return()=>abort.current?.abort();},[key]);
  useEffect(()=>{if(block>horizon)setBlock(horizon);},[horizon,block]);
  async function run(){abort.current?.abort();const controller=new AbortController();abort.current=controller;setBusy(true);setError('');try{const value=await marketdata<OptionsMonteCarloResult>('strategy-monte-carlo',request,'POST',controller.signal);if(!controller.signal.aborted)setResponse({key,data:value});}catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Monte Carlo backtest failed');}finally{if(!controller.signal.aborted)setBusy(false);}}
  const strategy=data?.strategies[active]||data?.strategies[0];
  const aggregate=strategy?.aggregate;
  const readiness=aggregate?`${aggregate.evaluated_origins}/${aggregate.total_origins} origins evaluated`:'Requires archived chains and stock closes before entry and through every target.';
  return <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
    <aside className={`${panel} space-y-5 p-4`}>
      {editor}
      <section className="space-y-3 border-t border-zinc-800 pt-4" aria-labelledby="mc-controls-title">
        <div><p className="text-[10px] font-medium uppercase tracking-[0.16em] text-cyan-400">Prequential model test</p><h4 id="mc-controls-title" className="mt-1 text-sm font-semibold text-zinc-100">Monte Carlo controls</h4></div>
        <label className="block text-xs text-zinc-400">Backtest end<input aria-label="Monte Carlo backtest end" type="date" min={day.date} max={expiry} value={backtestEnd} onChange={event=>setBacktestEnd(event.target.value)} className={`${field} mt-1 w-full`}/></label>
        <label className="block text-xs text-zinc-400">Forecast horizon<select aria-label="Monte Carlo forecast horizon" value={horizon} onChange={event=>setHorizon(Number(event.target.value) as 1|5|10)} className={`${field} mt-1 w-full`}><option value={1}>1 exchange session</option><option value={5}>5 exchange sessions</option><option value={10}>10 exchange sessions</option></select></label>
        <label className="block text-xs text-zinc-400">Trailing paired observations<input aria-label="Monte Carlo lookback observations" type="number" min="20" max="120" value={lookback} onChange={event=>setLookback(Number(event.target.value))} className={`${field} mt-1 w-full`}/></label>
        <label className="block text-xs text-zinc-400">Simulation paths<select aria-label="Monte Carlo paths" value={paths} onChange={event=>setPaths(Number(event.target.value))} className={`${field} mt-1 w-full`}><option value={5000}>5,000 · preview</option><option value={20000}>20,000 · standard</option><option value={50000}>50,000 · detailed</option><option value={100000}>100,000 · maximum</option></select></label>
        <details className="border-t border-zinc-800 pt-3"><summary className="cursor-pointer text-xs text-zinc-400"><SlidersHorizontal size={12} className="mr-2 inline"/>Advanced calibration</summary><div className="mt-3 grid grid-cols-2 gap-2">
          <label className="text-[11px] text-zinc-400">Minimum<input aria-label="Monte Carlo minimum observations" type="number" min="20" max={lookback} value={minimum} onChange={event=>setMinimum(Number(event.target.value))} className={`${field} mt-1 w-full`}/></label>
          <label className="text-[11px] text-zinc-400">Block length<input aria-label="Monte Carlo block length" type="number" min="1" max={horizon} value={block} onChange={event=>setBlock(Number(event.target.value))} className={`${field} mt-1 w-full`}/></label>
          <label className="text-[11px] text-zinc-400">IV tenor DTE<input aria-label="Monte Carlo IV tenor" type="number" min="14" max="90" value={tenor} onChange={event=>setTenor(Number(event.target.value))} className={`${field} mt-1 w-full`}/></label>
          <label className="text-[11px] text-zinc-400">Tenor ± days<input aria-label="Monte Carlo IV tenor tolerance" type="number" min="0" max="14" value={tolerance} onChange={event=>setTolerance(Number(event.target.value))} className={`${field} mt-1 w-full`}/></label>
          <label className="col-span-2 text-[11px] text-zinc-400">Deterministic seed<input aria-label="Monte Carlo seed" type="number" min="0" max="4294967295" value={seed} onChange={event=>setSeed(Number(event.target.value))} className={`${field} mt-1 w-full`}/></label>
        </div></details>
        <button className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-cyan-300 px-4 py-2.5 text-sm font-semibold text-zinc-950 outline-none hover:bg-cyan-200 focus-visible:ring-2 focus-visible:ring-cyan-100 disabled:opacity-40" disabled={!valid||busy} onClick={run}><Play size={15}/>{busy?'Running paths…':'Run Monte Carlo backtest'}</button>
        <p className="text-[11px] leading-relaxed text-zinc-400">{readiness} Local archive only; Run never imports or spends provider credits.</p>
      </section>
    </aside>
    <main className="min-w-0 space-y-4">
      {error&&<p role="alert" className="rounded-md border border-rose-900 bg-rose-950/30 p-3 text-sm text-rose-200">{error}</p>}
      {!strategy?<section className={`${panel} flex min-h-96 flex-col items-center justify-center px-6 py-12 text-center`} role="status" aria-busy={busy}><Database size={32} className={`mb-4 text-cyan-400 ${busy?'animate-pulse':''}`}/><h4 className="text-lg font-medium text-zinc-100">{busy?'Building rolling distributions…':response?'Inputs changed — ready to rerun':'Test the distribution, not just the payoff'}</h4><p className="mt-3 max-w-lg text-sm leading-relaxed text-zinc-400">Each origin uses only earlier paired spot and constant-tenor IV shocks, then compares full BSM repricing with the later exact-contract archived liquidation mark.</p></section>:<>
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs text-zinc-400">Active strategy</p><h4 className="mt-1 text-lg font-semibold text-zinc-100">{strategy.name}</h4><p className="mt-1 text-xs text-zinc-400">{aggregate!.evaluated_origins} evaluated · {aggregate!.unavailable_origins} model gaps · {aggregate!.missing_realization_origins} target gaps</p></div><button className={`${field} flex items-center gap-2`} onClick={()=>downloadResearch(data!,`${parameters.ticker}-${day.date}-options-monte-carlo.json`)}><Download size={14}/>Export research</button></div>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{[
          {label:'Evaluated origins',value:`${aggregate!.evaluated_origins} / ${aggregate!.total_origins}`,hint:'Forecast + exact target mark'},
          {label:'5% tail breaches',value:pct(aggregate!.q05_breach_rate),hint:`${aggregate!.q05_breaches} observed · nominal 5%`},
          {label:'80% interval coverage',value:pct(aggregate!.central_80_coverage),hint:'Empirical, overlapping origins'},
          {label:'Mean forecast error',value:usd(aggregate!.mean_forecast_error),hint:'Observed minus forecast mean'},
        ].map(metric=><div className={`${panel} p-3`} key={metric.label}><p className="text-xs text-zinc-400">{metric.label}</p><p className="mt-2 break-words font-mono text-lg font-semibold text-zinc-100">{metric.value}</p><p className="mt-1 text-[11px] text-zinc-400">{metric.hint}</p></div>)}</div>
        <section className={`${panel} overflow-hidden`} aria-label="Monte Carlo forecast calibration chart"><div className="border-b border-zinc-800 p-4"><h5 className="text-sm font-medium text-zinc-100">Forecast distribution vs observed P&amp;L</h5><p className="mt-1 text-xs text-zinc-400">Shaded 5–95% model band · dotted median · exact archived liquidation P&amp;L. Gaps stay disconnected.</p></div>{chartError?<p role="alert" className="p-6 text-sm text-rose-300">Chart unavailable: {chartError}. Exact values remain in the origin ledger.</p>:<div className="h-80 min-w-0 sm:h-96" role="img" aria-label="Rolling Monte Carlo forecast interval and observed option liquidation P&L"><MonteCarloChart rows={strategy.origins} active={active} onError={event=>setChartError(event.message)}/></div>}</section>
        <section className="grid gap-4 lg:grid-cols-2"><div className={`${panel} p-4`}><h5 className="text-sm font-medium text-zinc-100">Interval calibration</h5><div className="mt-4 space-y-4">{[[50,aggregate!.central_50_coverage],[80,aggregate!.central_80_coverage],[95,aggregate!.central_95_coverage]].map(([nominal,value])=><div key={nominal as number}><div className="flex justify-between text-xs"><span className="text-zinc-400">Central {nominal}%</span><span className="font-mono text-zinc-100">{pct(value)}</span></div><div className="mt-2 h-1.5 overflow-hidden rounded bg-zinc-800"><div className="h-full bg-cyan-400" style={{width:`${Math.max(0,Math.min(100,(value??0)*100))}%`}}/></div></div>)}</div><p className="mt-4 text-[11px] leading-relaxed text-zinc-400">Coverage is descriptive and origins overlap; it is not an independent-sample confidence guarantee.</p></div><div className={`${panel} p-4`}><h5 className="text-sm font-medium text-zinc-100">PIT distribution</h5><div className="mt-4 flex h-24 items-end gap-1" role="img" aria-label="Ten-bin observed percentile histogram">{aggregate!.pit_histogram.map((count,index)=>{const max=Math.max(1,...aggregate!.pit_histogram);return <div key={index} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1"><span className="font-mono text-[9px] text-zinc-500">{count}</span><div className="w-full bg-cyan-500/70" style={{height:`${Math.max(count?8:2,count/max*64)}px`}} title={`${index*10}–${(index+1)*10}%: ${count}`}/></div>;})}</div><div className="mt-2 flex justify-between font-mono text-[9px] text-zinc-500"><span>0%</span><span>Observed percentile</span><span>100%</span></div></div></section>
        <section className={`${panel} overflow-hidden`}><div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 p-4"><div><h5 className="text-sm font-medium text-zinc-100">Origin ledger</h5><p className="mt-1 text-xs text-zinc-400">Every forecast origin remains visible, including unavailable models and missing target quotes.</p></div><span className="font-mono text-[10px] text-zinc-500">seed {data!.parameters.seed} · {fmt(data!.parameters.paths,0)} paths</span></div><div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-xs"><thead className="text-zinc-400"><tr>{['Origin → target','Status','Observed','q05 / median / q95','VaR / CVaR','PIT','Sample','Paths'].map(header=><th key={header} className="p-3 font-normal">{header}</th>)}</tr></thead><tbody>{strategy.origins.map(row=><tr key={row.origin_date} className="border-t border-zinc-800 text-zinc-200"><td className="p-3 font-mono">{row.origin_date} → {row.target_date}</td><td className="p-3"><StatusBadge row={row}/></td><td className="p-3 font-mono">{usd(row.observed_pnl)}</td><td className="p-3 font-mono">{row.quantiles?`${usd(row.quantiles.q05)} / ${usd(row.quantiles.q50)} / ${usd(row.quantiles.q95)}`:'—'}</td><td className="p-3 font-mono">{row.var_95==null?'—':`${usd(row.var_95)} / ${usd(row.cvar_95)}`}</td><td className="p-3 font-mono">{pct(row.observed_percentile)}</td><td className="p-3 font-mono">{row.calibration.valid_paired_observations}</td><td className="p-3 font-mono">{row.path_diagnostics?.valid_paths??'—'}</td></tr>)}</tbody></table></div></section>
        <details className={`${panel} p-4`}><summary className="cursor-pointer text-sm text-zinc-300">Methodology &amp; provenance</summary><ul className="mt-3 list-disc space-y-2 pl-4 text-xs leading-relaxed text-zinc-400">{data!.warnings.map(warning=><li key={warning}>{warning}</li>)}</ul><p className="mt-3 break-all font-mono text-xs text-zinc-500">{data!.version} · entry capture {data!.captured_at}</p></details>
      </>}
    </main>
  </div>;
}
