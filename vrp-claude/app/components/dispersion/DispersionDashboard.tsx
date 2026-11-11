"use client";
import { useEffect, useRef, useState } from "react";
import { RefreshCw, Play, X, Download, Search, ChevronRight } from "lucide-react";
import { Analysis, AnalysisInput, ETF, Candidate, ScanResponse, SVIResponse,
  fetchAnalysis, fetchScan, fetchSVI, scopeKey, normalizedInput, analysisCSV, fmt } from "../../lib/dispersion";
import DispersionSignalPanel from "./DispersionSignalPanel";
import CorrelationSpreadChart from "./CorrelationSpreadChart";
import MarketCapBreakdown from "./MarketCapBreakdown";
import SVIChart from "./SVIChart";

type Tab = "Overview" | "Scanner" | "Charts" | "Smile" | "Holdings" | "ETF scan";
type Sort = "gap" | "ticker" | "iv" | "rv" | "spread" | "oi" | "correlation";
const tabs: Tab[] = ["Overview","Scanner","Charts","Smile","Holdings","ETF scan"];
const control = "w-full bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-amber-500";
const button = "inline-flex items-center justify-center gap-2 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs hover:border-amber-600 disabled:opacity-40 disabled:cursor-not-allowed";
const stamp = (value: string | null | undefined) => value ?? "—";

function StockDetail({ row }: { row: Candidate }) {
 return <section aria-label="Stock detail" className="border border-zinc-700 bg-zinc-950/50 rounded-lg p-4 space-y-4">
  <header className="flex flex-wrap justify-between gap-2"><div><h3 className="text-lg text-zinc-100">{row.ticker} <span className="text-xs text-zinc-500">{row.name}</span></h3><p className="text-xs text-zinc-400 mt-1">Expiry {stamp(row.expiry)} · {row.dte ?? "—"} DTE · Spot {fmt(row.spot)}</p></div><span className={row.eligible?"text-xs text-emerald-300":"text-xs text-amber-300"}>{row.eligible?"Eligible":"Excluded"}</span></header>
  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">{[
   ["ATM IV",fmt(row.atm_iv)+"%"],["RV",fmt(row.rv)+"%"],["IV − RV",fmt(row.iv_rv_gap)+" pp"],["ETF correlation",fmt(row.correlation,3)],
   ["Beta",fmt(row.beta,3)],["RV samples",`${row.rv_samples} returns`],["Price as of",stamp(row.price_asof)],["Paired samples",String(row.paired_samples)]
  ].map(([k,v])=><div key={k}><p className="text-zinc-500">{k}</p><p className="text-zinc-100 mt-1">{v.replace("—%","—").replace("— pp","—")}</p></div>)}</div>
  {row.reasons.length>0 && <div className="text-xs text-amber-300 space-y-1">{row.reasons.map(reason=><p key={reason}>{reason}</p>)}</div>}
  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">{(["call","put"] as const).map(kind=>{
   const leg=row[kind];return <div key={kind} className="border border-zinc-800 p-3 rounded text-xs space-y-2">
    <h4 className={kind==="call"?"text-sky-300":"text-rose-300"}>{kind.toUpperCase()} · Native Alpaca IV</h4>
    {leg ? <><p className="break-all text-zinc-200">{leg.contract_symbol}</p><p>Strike {fmt(leg.strike)} · IV {fmt(leg.iv)}%</p>
     <p>Bid {fmt(leg.bid)} / Ask {fmt(leg.ask)} · Spread {fmt(leg.spread_pct)}%</p>
     <p>OI {leg.oi.toLocaleString()} · OI date {leg.oi_date} · Volume {fmt(leg.volume,0)}</p>
     <p className="text-zinc-500 break-all">Quote {leg.quote_timestamp} · age at analysis {fmt(leg.quote_age_minutes,1)} min</p></>:<p className="text-zinc-500">Kontrak tidak tersedia.</p>}
   </div>;
  })}</div>
  <div className="text-xs text-zinc-500 break-words space-y-1"><p>Feed {row.provenance?.feed ?? "—"} · Capture {stamp(row.provenance?.retrieved_at)}</p><p>Spot availability {stamp(row.provenance?.spot_timestamp)} · Basis {stamp(row.provenance?.spot_basis)}</p>{row.provenance?.spot_timestamp_basis && <p>Native source timestamp {stamp(row.provenance.spot_source_timestamp)} · {row.provenance.spot_timestamp_basis}</p>}<p>Adjusted price capture {stamp(row.cache.prices?.captured_at)}</p><p>IV comparison uses backward RV, not a profit prediction. Quote and spot observations are not guaranteed simultaneous.</p></div>
 </section>;
}

export default function DispersionDashboard() {
 const [etf,setEtf]=useState<ETF>("SPY"),[dte,setDte]=useState(14),[lookback,setLookback]=useState(20);
 const [watchlist,setWatchlist]=useState(""),[minOi,setMinOi]=useState(100),[spread,setSpread]=useState(20);
 const [tab,setTab]=useState<Tab>("Overview"),[data,setData]=useState<Analysis|null>(null);
 const [scan,setScan]=useState<ScanResponse|null>(null),[scanScope,setScanScope]=useState("");
 const [smile,setSmile]=useState<SVIResponse|null>(null),[selected,setSelected]=useState("");
 const [query,setQuery]=useState(""),[filter,setFilter]=useState("all"),[sort,setSort]=useState<Sort>("gap"),[descending,setDescending]=useState(false);
 const [loading,setLoading]=useState<"analysis"|"scan"|"smile"|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const request=useRef<AbortController|null>(null),generation=useRef(0),kind=useRef<string|null>(null);
 const input: AnalysisInput={etf,target_dte:dte,lookback,watchlist:watchlist.split(/[\s,;]+/).filter(Boolean),min_oi:minOi,max_spread_pct:spread};
 let key="",validation="";
 try {key=scopeKey(input);} catch(e) {validation=e instanceof Error?e.message:"Input invalid";key=JSON.stringify(input);}
 const currentKey=useRef(key);currentKey.current=key;
 const stale=!!data && scopeKey(data.scope)!==key;
 const all=data?[data.benchmark,...data.candidates]:[];
 const row=all.find(r=>r.ticker===selected) ?? data?.benchmark;
 useEffect(()=>{
  try {const saved=localStorage.getItem("dispersion-watchlist-v2");if(saved)setWatchlist(saved);} catch {}
  return ()=>{generation.current++;request.current?.abort();};
 },[]);
 useEffect(()=>{try{localStorage.setItem("dispersion-watchlist-v2",watchlist);}catch{}},[watchlist]);
 useEffect(()=>{
  generation.current++;request.current?.abort();setLoading(null);kind.current=null;setError("");setSmile(null);
 },[key]);
 const cancel=()=>{generation.current++;request.current?.abort();setLoading(null);kind.current=null;setNotice("Request cancelled. Hasil sebelumnya tetap tersedia.");};
 const select=(ticker:string)=>{
  if(kind.current==="smile")cancel();
  setSelected(ticker);setSmile(null);
 };
 async function run(job:"analysis"|"scan"|"smile",refresh=false) {
  if(validation){setError(validation);return;}
  request.current?.abort();const id=++generation.current;
  const abort=new AbortController();request.current=abort;const submittedKey=key;
  kind.current=job;setLoading(job);setError("");setNotice("");
  try {
   if(job==="analysis"){
    const next=await fetchAnalysis(normalizedInput(input),refresh,abort.signal);
    if(id!==generation.current||submittedKey!==currentKey.current)return;
    if(scopeKey(next.scope)!==submittedKey)throw new Error("Response scope mismatch; run analysis again.");
    setData(next);setSelected(next.benchmark.ticker);setSmile(null);
   }else if(job==="scan"){
    const next=await fetchScan(input,refresh,abort.signal);
    if(id!==generation.current||submittedKey!==currentKey.current)return;
    setScan(next);setScanScope(submittedKey);
   }else if(row){
    const next=await fetchSVI(row,abort.signal);
    if(id!==generation.current||submittedKey!==currentKey.current)return;
    setSmile(next);
   }
  }catch(e){
   if(id===generation.current && !abort.signal.aborted)setError(e instanceof Error?e.message:"Request failed.");
  }finally{
   if(id===generation.current){setLoading(null);kind.current=null;}
  }
 }
 function exportCSV(){
  if(!data)return;
  const url=URL.createObjectURL(new Blob([analysisCSV(data)],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download=`${data.scope.etf}-dispersion.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 const value=(r:Candidate):number|string|null=>sort==="ticker"?r.ticker:sort==="gap"?r.iv_rv_gap:sort==="iv"?r.atm_iv:sort==="rv"?r.rv:sort==="spread"?r.spread_pct:sort==="oi"?r.min_oi:r.correlation;
 const candidates=(data?.candidates ?? []).filter(r=>(r.ticker+" "+r.name).toLowerCase().includes(query.toLowerCase()) &&
  (filter==="all"||filter==="eligible"&&r.eligible||filter==="excluded"&&!r.eligible||filter==="below"&&r.eligible&&(r.iv_rv_gap??0)<0||filter==="above"&&r.eligible&&(r.iv_rv_gap??0)>0))
  .sort((a,b)=>{const x=value(a),y=value(b);if(x==null)return y==null?0:1;if(y==null)return -1;const compare=typeof x==="string"?x.localeCompare(String(y)):Number(x)-Number(y);return (descending?-1:1)*compare || a.ticker.localeCompare(b.ticker);});
 return <div aria-label="Dispersion workspace" className="w-full min-w-0 font-mono text-zinc-300 space-y-4 p-3 sm:p-5">
  <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] uppercase tracking-widest text-amber-400">DISP / OPTIONS RESEARCH</p><h1 className="text-xl sm:text-2xl font-semibold text-zinc-100 mt-1">Dispersion workspace</h1><p className="text-xs text-zinc-500 mt-2">Native IV · actual ETF holdings · swing 1–4 minggu</p></div><button className={button} disabled={!data} onClick={exportCSV}><Download size={14}/>Export CSV</button></header>
  <section aria-label="Analysis controls" className="border border-zinc-800 bg-zinc-900/40 rounded-lg p-4 space-y-3">
   <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
    <label className="text-xs text-zinc-400 space-y-2"><span>ETF</span><select aria-label="Dispersion ETF" value={etf} onChange={e=>setEtf(e.target.value as ETF)} className={control}>{(["SPY","QQQ","IWM"] as const).map(t=><option key={t}>{t}</option>)}</select></label>
    <label className="text-xs text-zinc-400 space-y-2"><span>Target DTE</span><select aria-label="Target DTE" value={dte} onChange={e=>setDte(+e.target.value)} className={control}>{[7,14,30].map(n=><option key={n} value={n}>{n} calendar days</option>)}</select></label>
    <label className="text-xs text-zinc-400 space-y-2"><span>RV / correlation window</span><select aria-label="Lookback sessions" value={lookback} onChange={e=>setLookback(+e.target.value)} className={control}>{[20,60,120].map(n=><option key={n} value={n}>{n} sessions</option>)}</select></label>
    <label className="text-xs text-zinc-400 space-y-2"><span>OI minimal / leg</span><input aria-label="Minimum OI" className={control} type="number" min={10} max={1000000} value={Number.isNaN(minOi)?"":minOi} onChange={e=>setMinOi(e.target.value===""?NaN:+e.target.value)}/></label>
    <label className="text-xs text-zinc-400 space-y-2"><span>Spread maksimal % mid</span><input aria-label="Maximum spread percent" className={control} type="number" min={.01} max={100} step={.5} value={Number.isNaN(spread)?"":spread} onChange={e=>setSpread(e.target.value===""?NaN:+e.target.value)}/></label>
   </div>
   <label className="block text-xs text-zinc-400 space-y-2"><span>Watchlist · maksimal 20 ticker, pisahkan dengan koma</span><input aria-label="Dispersion watchlist" className={control} placeholder="AAPL, MSFT, NVDA" value={watchlist} onChange={e=>setWatchlist(e.target.value)}/></label>
   <div className="flex flex-wrap gap-2"><button className={button+" border-amber-700 text-amber-300"} disabled={!!loading||!!validation} onClick={()=>run("analysis")}><Play size={14}/>Run analysis</button><button className={button} disabled={!!loading||!!validation} onClick={()=>run("analysis",true)}><RefreshCw size={14}/>Refresh source</button>{loading && <button className={button} onClick={cancel}><X size={14}/>Cancel</button>}</div>
   {validation && <p role="alert" className="text-xs text-amber-300">{validation}</p>}
  </section>
  {loading && <p role="status" className="text-xs text-amber-300 animate-pulse">Loading {loading} · maksimal tiga ticker bersamaan · deadline 120 detik</p>}
  {notice && <p role="status" className="text-xs text-zinc-400">{notice}</p>}
  {error && <p role="alert" className="border border-rose-900 bg-rose-950/20 rounded p-3 text-xs text-rose-300">{error}</p>}
  {stale && <p role="status" className="text-xs text-amber-300">Inputs changed. Hasil yang terlihat masih untuk {data?.scope.etf} / {data?.scope.target_dte} DTE / {data?.scope.lookback} sesi. Run analysis untuk memperbarui.</p>}
  {data?.stale && <p role="status" className="text-xs text-amber-300">Source cache stale: refresh gagal; data sebelumnya dipertahankan dan dikeluarkan dari ranking.</p>}
  {data?.errors.map(e=><p key={e} role="alert" className="text-xs text-amber-300">{e}</p>)}
  <nav aria-label="Dispersion views" className="flex overflow-x-auto gap-1 border-b border-zinc-800">{tabs.map(t=><button key={t} aria-current={t===tab?"page":undefined} onClick={()=>setTab(t)} className={`shrink-0 px-3 py-3 text-xs border-b-2 ${t===tab?"border-amber-400 text-amber-300":"border-transparent text-zinc-500 hover:text-zinc-200"}`}>{t}</button>)}</nav>
  {tab==="ETF scan" ? <section className="space-y-3">
   <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-zinc-500">SPY / QQQ / IWM · top holdings per ETF · shared ticker cache · watchlist tidak masuk scan ETF.</p><button className={button} disabled={!!loading||!!validation} onClick={()=>run("scan")}>Scan three ETFs</button></div>
   {scan && <><p className="text-xs text-zinc-500">Scan {scan.dte} DTE / {scan.window_days} sesi · {scan.timestamp}{scanScope!==key?" · Inputs changed":""}</p><div className="grid grid-cols-1 lg:grid-cols-3 gap-3">{scan.scan_results.map(r=><section key={r.index} className="border border-zinc-800 rounded-lg p-4 text-xs space-y-2"><h3 className="text-lg text-zinc-100">{r.index}</h3>{r.error?<p className="text-rose-300">{r.error}</p>:<><p>ETF IV {fmt(r.benchmark?.atm_iv)}% · RV {fmt(r.benchmark?.rv)}%</p><p>Coverage {fmt((r.coverage ?? 0)*100)}% · Eligible {r.summary?.eligible_candidates ?? 0}</p><p>Selected basket IV {fmt(r.summary?.selected_basket_iv)}%</p><p className="text-zinc-500">{r.description}</p>{r.stale && <p className="text-amber-300">Cached source stale.</p>}{r.errors?.map(e=><p key={e} className="text-amber-300">{e}</p>)}{r.benchmark?.errors.map(e=><p key={e} className="text-amber-300">{e}</p>)}</>}</section>)}</div></>}
  </section> : !data ? <section className="border border-dashed border-zinc-700 rounded-lg p-8 text-center"><h2 className="text-sm text-zinc-200">Pilih ETF dan jalankan analisis</h2><p className="text-xs text-zinc-500 mt-2">Top holdings dan watchlist dimuat hanya melalui Run analysis atau Refresh source.</p></section> :
   tab==="Overview" ? <DispersionSignalPanel data={data}/> :
   tab==="Holdings" ? <MarketCapBreakdown data={data.holdings}/> :
   tab==="Charts" ? <CorrelationSpreadChart data={data} onSelect={ticker=>{select(ticker);setTab("Scanner");}}/> :
   tab==="Smile" ? <section className="space-y-4"><div className="flex flex-wrap gap-3"><label className="text-xs flex items-center gap-2">Ticker<select aria-label="Smile ticker" value={row?.ticker ?? ""} className={control} onChange={e=>select(e.target.value)}>{all.map(r=><option key={r.ticker}>{r.ticker}</option>)}</select></label><button className={button} disabled={!!loading||stale||!row?.provenance||!row.expiry} onClick={()=>run("smile")}>Load smile</button></div>{smile?<SVIChart data={smile}/>:<p className="text-xs text-zinc-500">Load smile memeriksa capture dan expiry yang sama dengan analisis.</p>}</section> :
   <section className="space-y-4">
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{(["iv_below_rv","iv_above_rv"] as const).map(group=><section key={group} className="border border-zinc-800 p-4 rounded-lg"><h3 className="text-xs text-zinc-200">{group==="iv_below_rv"?"IV lebih rendah dari RV":"IV lebih tinggi dari RV"}</h3><p className="text-[10px] text-zinc-500 mt-1">Eligible only · gap → spread → OI → ticker</p><div className="flex flex-wrap gap-2 mt-3">{data.rankings[group].length?data.rankings[group].map((t,i)=><button className={button} key={t} onClick={()=>select(t)}>{i+1}. {t}<ChevronRight size={12}/></button>):<p className="text-xs text-zinc-500">Tidak ada kandidat eligible.</p>}</div></section>)}</div>
    <div className="flex flex-wrap items-center gap-3"><label className="w-full min-w-0 md:flex-1 md:w-auto relative"><Search size={14} className="absolute left-3 top-2.5 text-zinc-500"/><input aria-label="Search candidates" className={control+" pl-9"} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari ticker atau nama"/></label><select aria-label="Candidate filter" className={control+" !w-auto"} value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All candidates</option><option value="eligible">Eligible</option><option value="excluded">Excluded</option><option value="below">IV below RV</option><option value="above">IV above RV</option></select><select aria-label="Sort candidates" className={control+" !w-auto"} value={sort} onChange={e=>setSort(e.target.value as Sort)}>{(["gap","ticker","iv","rv","spread","oi","correlation"] as Sort[]).map(s=><option key={s}>{s}</option>)}</select><button className={button} aria-label="Toggle sort direction" onClick={()=>setDescending(v=>!v)}>{descending?"Descending":"Ascending"}</button></div>
    <div className="overflow-x-auto border border-zinc-800 rounded-lg"><table aria-label="Stock candidates" className="w-full text-xs whitespace-nowrap"><thead className="text-zinc-500 bg-zinc-950"><tr>{["Ticker","ATM IV %","RV %","Gap pp","Spread %","OI / leg","ETF corr","Status / reason"].map(h=><th className="px-3 py-3 text-left font-normal" key={h}>{h}</th>)}</tr></thead><tbody>{candidates.map(r=><tr key={r.ticker} className={`border-t border-zinc-800 ${row?.ticker===r.ticker?"bg-amber-950/20":"hover:bg-zinc-900"}`}><td className="px-3 py-3"><button aria-label={`View ${r.ticker} details`} onClick={()=>select(r.ticker)} className="text-amber-300 underline underline-offset-4">{r.ticker}</button><p className="text-[10px] text-zinc-500">{r.is_holding?"ETF holding":"Watchlist"}</p></td><td className="px-3">{fmt(r.atm_iv)}</td><td className="px-3">{fmt(r.rv)}</td><td className="px-3">{fmt(r.iv_rv_gap)}</td><td className="px-3">{fmt(r.spread_pct)}</td><td className="px-3">{fmt(r.min_oi,0)}</td><td className="px-3">{fmt(r.correlation,3)}</td><td className="px-3 max-w-sm whitespace-normal"><span className={r.eligible?"text-emerald-300":"text-amber-300"}>{r.eligible?"Eligible":"Excluded"}</span><p className="text-[10px] text-zinc-500 py-1">{r.reasons.join(" · ") || `IV − RV ${fmt(r.iv_rv_gap)} pp; spread ${fmt(r.spread_pct)}%; OI ${r.min_oi}.`}</p></td></tr>)}</tbody></table>{!candidates.length && <p className="p-6 text-xs text-zinc-500">Tidak ada kandidat untuk filter ini.</p>}</div>
    {row && <StockDetail row={row}/>}
   </section>}
  <details className="border-t border-zinc-800 pt-4 text-xs text-zinc-500"><summary className="cursor-pointer text-zinc-400">Methodology & next features</summary><div className="mt-3 space-y-2"><p>ATM IV = rata-rata native call/put pada strike sama, maksimal 5% dari spot. Semua kandidat memakai expiry ETF yang sama. RV = std log returns × √252, tanpa forward fill.</p><p>Korelasi mempertahankan nilai negatif dan menggunakan pasangan interval sesi yang sama. Holdings retrieval time bukan effective date portfolio.</p><p>Fitur lanjutan: basket builder, IV percentile/rank setelah arsip IV tersedia, earnings context dan alerts setelah sumber event terverifikasi.</p><a href="https://www.cboe.com/us/indices/implied/" target="_blank" rel="noreferrer" className="text-amber-300 underline">Cboe correlation / dispersion methodology context</a></div></details>
 </div>;
}
