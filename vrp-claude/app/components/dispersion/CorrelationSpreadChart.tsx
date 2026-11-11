"use client";
import { ResponsiveContainer, ScatterChart, Scatter, CartesianGrid, XAxis, YAxis, Tooltip } from "recharts";
import { Analysis, fmt } from "../../lib/dispersion";
export default function CorrelationSpreadChart({ data, onSelect }: { data: Analysis; onSelect: (ticker:string)=>void }) {
 const points = data.candidates.filter(r=>r.atm_iv!=null && r.rv!=null).map(r=>({ticker:r.ticker,rv:r.rv!,iv:r.atm_iv!,eligible:r.eligible}));
 const max = Math.max(10,...points.flatMap(r=>[r.iv,r.rv]))*1.1;
 const matrix=data.correlation_matrix;
 return <div className="space-y-5">
  <section className="border border-zinc-800 rounded-lg p-4"><h3 className="text-sm text-zinc-100">Native IV × backward RV</h3><p className="text-xs text-zinc-500 mt-1">Klik saham untuk detail. Diagonal: IV = RV; missing values tidak diplot.</p>
   {points.length ? <div className="h-80 mt-3"><ResponsiveContainer width="100%" height="100%"><ScatterChart margin={{top:15,right:20,bottom:20,left:5}}>
    <CartesianGrid stroke="#27272a" strokeDasharray="3 3"/><XAxis type="number" dataKey="rv" domain={[0,max]} name="RV" unit="%" tick={{fill:"#a1a1aa",fontSize:11}} label={{value:"Backward RV %",position:"insideBottom",offset:-12,fill:"#a1a1aa"}}/>
    <YAxis type="number" dataKey="iv" domain={[0,max]} name="IV" unit="%" tick={{fill:"#a1a1aa",fontSize:11}}/>
    <Tooltip content={({active,payload}:any)=>active && payload?.[0]?.payload?.ticker ? <div className="bg-zinc-950 border border-zinc-700 p-3 text-xs"><strong>{payload[0].payload.ticker}</strong><p>IV {fmt(payload[0].payload.iv)}% · RV {fmt(payload[0].payload.rv)}%</p><p>{payload[0].payload.eligible?"Eligible":"Excluded: inspect quality"}</p></div>:null}/>
    <Scatter name="IV = RV" data={[{rv:0,iv:0},{rv:max,iv:max}]} line={{stroke:"#52525b"}} shape={()=><g/>}/>
    <Scatter name="Eligible" data={points.filter(p=>p.eligible)} fill="#fbbf24" onClick={(p:any)=>onSelect(p.ticker)}/>
    <Scatter name="Excluded" data={points.filter(p=>!p.eligible)} fill="#71717a" onClick={(p:any)=>onSelect(p.ticker)}/>
   </ScatterChart></ResponsiveContainer></div>:<p className="text-xs text-zinc-500 py-10">Belum ada pasangan IV/RV tersedia.</p>}
  </section>
  <section className="border border-zinc-800 rounded-lg p-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="text-sm text-zinc-100">Historical correlation matrix</h3><p className="text-xs text-zinc-400">Selected holdings basket: {fmt(data.summary.selected_basket_realized_correlation,3)}</p></div>
   <p className="text-xs text-zinc-500 mt-2">−1 sampai +1 · {data.scope.lookback} paired returns · minimum 20 · tooltip menunjukkan sample count.</p>
   <div className="overflow-x-auto mt-4"><table aria-label="Correlation matrix" className="text-xs border-collapse"><thead><tr><th className="p-2 text-left">Ticker</th>{matrix.tickers.map(t=><th key={t} className="p-2">{t}</th>)}</tr></thead><tbody>{matrix.tickers.map((t,i)=><tr key={t}><th className="p-2 text-left"><button onClick={()=>onSelect(t)} className="hover:text-amber-300">{t}</button></th>{matrix.tickers.map((b,j)=>{
    const v=matrix.values[i][j];return <td key={b} title={`${t} × ${b}: ${matrix.samples[i][j]} paired returns`} className="p-2 text-center border border-zinc-900 min-w-14" style={{background:v==null?"#18181b":`rgba(${v<0?"244,63,94":"16,185,129"},${Math.abs(v)*.65})`}}>{fmt(v,2)}</td>;
   })}</tr>)}</tbody></table></div>
  </section>
 </div>;
}
