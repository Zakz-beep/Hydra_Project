"use client";
import { ResponsiveContainer, ComposedChart, Line, Scatter, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { SVIResponse, fmt } from "../../lib/dispersion";
export default function SVIChart({ data }: { data: SVIResponse }) {
 const records = [...data.curve_points.map(p=>({strike:p.strike,svi:p.svi_iv})),
  ...data.market_points.map(p=>({strike:p.strike,[p.type]:p.market_iv}))].sort((a,b)=>a.strike-b.strike);
 return <section className="border border-zinc-800 rounded-lg p-4 space-y-3">
  <div className="flex flex-wrap justify-between gap-2"><h3 className="text-sm text-zinc-100">{data.ticker} · {data.expiry ?? "—"} · {data.dte ?? "—"} DTE</h3><p className="text-xs text-zinc-400">{data.fit_quality} · RMSE {data.rmse==null?"—":fmt(data.rmse*100,3)+" pp"} · Butterfly check: {data.butterfly_check==null?"unavailable":data.butterfly_check?"pass":"fail"}</p></div>
  {!data.params && <p role="status" className="text-xs text-amber-300">SVI fit unavailable. Titik IV asli tetap ditampilkan; tidak ada kurva pengganti.</p>}
  <div className="h-80"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={records} margin={{top:10,right:15,bottom:20,left:0}}>
   <CartesianGrid stroke="#27272a" strokeDasharray="3 3"/><XAxis type="number" dataKey="strike" domain={["dataMin","dataMax"]} tick={{fill:"#a1a1aa",fontSize:11}} label={{value:"Strike",position:"insideBottom",offset:-10,fill:"#a1a1aa"}}/>
   <YAxis type="number" domain={["auto","auto"]} tick={{fill:"#a1a1aa",fontSize:11}} unit="%"/>
   <Tooltip contentStyle={{background:"#09090b",border:"1px solid #3f3f46",fontSize:12}} formatter={(v:number)=>fmt(v)+"%"}/>
   <Line name="SVI" dataKey="svi" stroke="#fbbf24" dot={false} connectNulls isAnimationActive={false}/>
   <Scatter name="Native call IV" dataKey="call" fill="#38bdf8" isAnimationActive={false}/>
   <Scatter name="Native put IV" dataKey="put" fill="#fb7185" isAnimationActive={false}/>
  </ComposedChart></ResponsiveContainer></div>
  <p className="text-xs text-zinc-500">Blue: native call IV · Red: native put IV · Amber: fitted SVI within observed OTM strike range.</p>
  <p className="text-xs text-zinc-500">{data.assumptions}</p><p className="text-xs text-zinc-500">Capture: {data.provenance?.retrieved_at ?? "—"} · {data.provenance?.feed ?? "—"}</p>
  {data.errors?.map(e=><p key={e} className="text-xs text-amber-300">{e}</p>)}
 </section>;
}
