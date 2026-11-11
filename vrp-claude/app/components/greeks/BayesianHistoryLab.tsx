"use client";
import {useEffect,useRef,useState} from 'react';
import {Download,Play,Square,FlaskConical} from 'lucide-react';
import {HistoryParameters,HistoryStatus,marketdata,downloadResearch} from '../../lib/marketdataHistory';
import {BayesianParameters,BayesianResult,PatternKey,bayesianDefaults,patternNames} from '../../lib/bayesianHistory';
import BayesianResults from './BayesianResults';

export const bayesField='mt-1 w-full min-w-0 rounded border border-zinc-700 bg-zinc-950 p-2 text-sm text-zinc-100 focus-visible:outline-cyan-400';
export const bayesButton='inline-flex items-center justify-center gap-2 rounded border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 focus-visible:outline-cyan-400 disabled:opacity-40';
export default function BayesianHistoryLab({parameters,archives}:{parameters:HistoryParameters;archives:HistoryStatus['dates']}){
  const [params,setParams]=useState(()=>bayesianDefaults(parameters));
  const [data,setData]=useState<BayesianResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  function change(patch:Partial<BayesianParameters>){request.current?.abort();setBusy(false);setData(null);setError('');setParams(p=>({...p,...patch}));}
  async function run(){
    request.current?.abort();const controller=new AbortController();request.current=controller;setBusy(true);setError('');setData(null);
    try{const result=await marketdata<BayesianResult>('bayesian',params,'POST',controller.signal);if(!controller.signal.aborted)setData(result);}
    catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Analysis failed');}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  const number=(key:keyof BayesianParameters,label:string,min:number,max:number,step=1)=><label className="min-w-0 text-xs text-zinc-400">{label}<input aria-label={label} type="number" className={bayesField} value={Number(params[key])} min={min} max={max} step={step} onChange={e=>change({[key]:Number(e.target.value)})}/></label>;
  const covered=archives.filter(d=>d.scope>=params.max_dte).map(d=>d.day).sort();
  return <section aria-label="Bayesian history lab" className="space-y-4 rounded-lg border border-zinc-800 bg-zinc-950 p-3 sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2 text-xs uppercase tracking-wider text-cyan-400"><FlaskConical size={16}/>Bayesian Pattern Lab <span className="rounded border border-zinc-700 px-2 py-1 text-zinc-300">HISTORY ONLY</span></div><h3 className="mt-2 text-xl font-semibold text-zinc-100">Dari pola ke bukti.</h3><p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400">Uji apakah kondisi options EOD berkaitan dengan hasil harga berikutnya. Lihat posterior, kelompok pembanding, dan prediksi berjalan maju dari arsip lokal.</p></div>{data&&<button className={bayesButton} onClick={()=>downloadResearch(data,`${params.ticker}-bayesian-history.json`)}><Download size={14}/>Export evidence JSON</button>}</header>
    <div className="rounded border border-cyan-950 bg-cyan-950/20 p-3 text-xs leading-relaxed text-cyan-100">01 · Tentukan pertanyaan &amp; prior → 02 · Run Bayesian research → 03 · Periksa sampel, lift, dan evaluasi. Tidak ada impor berbayar atau koneksi ke model live Alpaca.</div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-xs text-zinc-400">Dari<input aria-label="Bayesian start date" className={bayesField} type="date" value={params.start} onChange={e=>change({start:e.target.value})}/></label>
      <label className="text-xs text-zinc-400">Sampai / as-of<input aria-label="Bayesian end date" className={bayesField} type="date" value={params.end} onChange={e=>change({end:e.target.value})}/></label>
      <label className="text-xs text-zinc-400">Hasil yang diuji<select aria-label="Bayesian outcome" className={bayesField} value={params.outcome} onChange={e=>change({outcome:e.target.value as BayesianParameters['outcome']})}><option value="up">Harga naik melewati ambang</option><option value="down">Harga turun melewati ambang</option><option value="outside_em">|Move| melebihi expected move</option></select></label>
      {number('horizon','Horizon (sesi bursa)',1,20)}
    </div>
    <div className="flex flex-wrap items-center gap-3"><button className={bayesButton} disabled={!covered.length} onClick={()=>change({start:covered[0],end:covered[covered.length-1]})}>Pakai seluruh tanggal tersimpan</button><span className="text-xs text-zinc-400">{new Set(covered).size} tanggal dengan scope ≥{params.max_dte} DTE · riset maksimum 730 hari kalender</span></div>
    <details className="rounded border border-zinc-800 p-3" open><summary className="cursor-pointer text-sm text-zinc-200">Pertanyaan, prior &amp; ambang pola</summary><div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {params.outcome==='outside_em'?number('em_multiple','Kelipatan expected move',.25,5,.25):number('move_threshold_pct','Ambang pergerakan (%)',0,20,.1)}
      {number('prior_mean','Prior probability (0–1)',.05,.95,.05)}{number('prior_strength','Prior strength (pseudo-count)',2,100)}{number('minimum_lift_pp','Lift material (percentage points)',0,50,.5)}
      {number('skew_threshold_pp','Put minus call IV (pp) ≥',-50,100,.5)}{number('term_threshold_pp','Short minus reference IV (pp) ≥',0,100,.5)}{number('wall_distance_pct','Jarak maksimum ke wall (%)',.05,10,.05)}{number('tenor_days','Reference tenor (calendar DTE)',14,90)}
      {number('tenor_tolerance','Toleransi tenor (calendar days)',0,14)}{number('min_expiry_contracts','Minimum kontrak per expiry',2,1000)}{number('warmup','Walk-forward warmup (observasi)',5,250)}{number('min_group','Minimum observasi per kelompok',3,100)}
      <label className="text-xs text-zinc-400">Kondisi gabungan A<select aria-label="Bayesian condition A" className={bayesField} value={params.condition_a} onChange={e=>change({condition_a:e.target.value as PatternKey})}>{Object.entries(patternNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label className="text-xs text-zinc-400">AND kondisi B (opsional)<select aria-label="Bayesian condition B" className={bayesField} value={params.condition_b||''} onChange={e=>change({condition_b:(e.target.value||null) as PatternKey|null})}><option value="">Tidak digabung</option>{Object.entries(patternNames).filter(([k])=>k!==params.condition_a).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    </div><p className="mt-3 text-xs leading-relaxed text-zinc-400">Beta prior: α = mean × strength, β = (1 − mean) × strength. Default Beta(1,1). Skew memakai put/call OTM terdekat |delta| 0.25 dengan toleransi 0.05. Short tenor 7 ±3 DTE; expiry asli dapat berganti setiap sesi.</p></details>
    <details className="rounded border border-zinc-800 p-3"><summary className="cursor-pointer text-sm text-zinc-200">Scope rekonstruksi &amp; kualitas data</summary><div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{number('min_dte','Minimum DTE',1,90)}{number('max_dte','Maximum DTE',1,90)}{number('min_oi','Minimum contract OI',1,1000000)}{number('min_contracts','Minimum chain contracts',1,50000)}{number('max_spread_pct','Maximum spread / mid (%)',.1,200,.1)}{number('min_coverage','Minimum OI coverage (0–1)',0,1,.05)}{number('rate','Assumed annual rate (decimal)',-.05,.5,.005)}{number('dividend_yield','Dividend yield (decimal)',0,.5,.005)}</div><p className="mt-3 text-xs text-zinc-400">Ticker {params.ticker} · weekday filter {params.weekday===null?'all':params.weekday} · model BSM · OI coverage dalam universe terfilter. Research ini tidak menggunakan rule/cost dari backtest underlying.</p></details>
    <div className="flex flex-wrap items-center gap-3"><button disabled={busy} className={`${bayesButton} border-cyan-700 bg-cyan-950/40 text-cyan-200`} onClick={run}><Play size={14}/>{busy?'Menganalisis arsip…':'Run Bayesian research'}</button>{busy&&<button className={bayesButton} onClick={()=>{request.current?.abort();setBusy(false);}}><Square size={13}/>Cancel request</button>}<p className="text-xs text-zinc-400">Satu sampel setiap {params.horizon} sesi · target next-open → horizon-close · perubahan parameter menghapus hasil lama.</p></div>
    {busy&&<div role="status" aria-busy="true" className="space-y-3 rounded border border-zinc-800 p-4"><p className="text-sm text-zinc-300">Merekonstruksi chain lokal dan menghitung posterior…</p><div className="h-16 animate-pulse rounded bg-zinc-900 motion-reduce:animate-none"/><p className="text-xs text-zinc-400">Cancel menghentikan penantian browser; komputasi read-only yang sudah berjalan di server dapat tetap selesai.</p></div>}
    {error&&<p role="alert" className="rounded border border-rose-900 p-3 text-sm text-rose-200">{error}</p>}
    {!data&&!busy&&!error&&<p className="rounded border border-dashed border-zinc-700 p-6 text-sm text-zinc-400">Belum ada hasil. Pilih rentang arsip lalu jalankan riset. Hasil ini mengukur kejadian harga underlying, bukan keuntungan options.</p>}
    {data&&<BayesianResults data={data}/>}
  </section>;
}
