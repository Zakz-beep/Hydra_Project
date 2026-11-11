"use client";
import { Holdings, fmt } from "../../lib/dispersion";
export default function MarketCapBreakdown({ data }: { data: Holdings }) {
 return <section className="space-y-4">
  <div className="flex flex-wrap justify-between gap-3"><h3 className="text-sm text-zinc-100">Actual ETF top holdings</h3><p className="text-xs text-amber-300">Coverage {fmt(data.coverage*100)}% · {data.rows.length} holdings</p></div>
  <p className="text-xs text-zinc-500">{data.source} · Capture {data.retrieved_at ?? "—"} · Holdings effective date {data.holdings_asof ?? "unavailable"}</p>
  {data.cache.error && <p role="alert" className="text-xs text-amber-300">{data.cache.error}</p>}
  {!data.rows.length && <p className="text-sm text-zinc-400">Holdings unavailable. Watchlist research remains available.</p>}
  <div className="space-y-3">{data.rows.map(r=><div key={r.symbol} className="border border-zinc-800 p-3 rounded-lg">
   <div className="flex justify-between gap-3 text-xs"><span className="min-w-0"><strong className="text-zinc-100">{r.symbol}</strong><span className="ml-3 text-zinc-500">{r.name}</span></span><span className="text-amber-300 shrink-0">{fmt(r.weight*100)}%</span></div>
   <div className="mt-2 bg-zinc-800 h-1"><div className="bg-amber-500 h-1" style={{width:`${r.weight*100}%`}} /></div>
  </div>)}</div>
  <p className="text-xs text-zinc-500">Bobot asli tidak dinormalisasi ke 100%. Ticker watchlist tanpa bobot holdings tidak masuk statistik basket.</p>
 </section>;
}
