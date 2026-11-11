"use client";
import { Analysis, fmt } from "../../lib/dispersion";
export default function DispersionSignalPanel({ data }: { data: Analysis }) {
 const cards = [
  [`${data.scope.etf} ATM IV`,fmt(data.benchmark.atm_iv)+"%", `Expiry ${data.expiry ?? "unavailable"} · ${data.benchmark.dte ?? "—"} DTE aktual`],
  ["Realized volatility",fmt(data.benchmark.rv)+"%",`${data.benchmark.rv_samples}/${data.scope.lookback} returns · ${data.benchmark.price_asof ?? "—"}`],
  ["Selected basket IV",fmt(data.summary.selected_basket_iv)+"%",`Normalisasi hanya holdings eligible · bobot ETF ${fmt(data.summary.iv_weight_coverage*100)}%`],
  ["Candidates eligible",`${data.summary.eligible_candidates} / ${data.summary.candidate_count}`,`Coverage holdings ${fmt(data.holdings.coverage*100)}% dari ETF`],
 ];
 return <div className="space-y-4">
  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">{cards.map(([label,value,note])=><section key={label} className="border border-zinc-800 bg-zinc-950/50 p-4 rounded-lg"><h3 className="text-xs text-zinc-400">{label}</h3><p className="text-2xl text-zinc-100 mt-2">{value.replace("—%","—")}</p><p className="text-xs text-zinc-500 mt-2">{note}</p></section>)}</div>
  {data.expiry_selection?.listed_nearest && data.expiry_selection.listed_nearest!==data.expiry && <p className="text-xs text-amber-300">Listed expiry {data.expiry_selection.listed_nearest} tidak memiliki native-IV ATM pair. Selected expiry: {data.expiry ?? "unavailable"}; semua kandidat menggunakan tanggal ini.</p>}
  <section className="border border-amber-800/50 bg-amber-950/20 p-4 rounded-lg"><h3 className="text-sm text-amber-300">Partial basket research</h3><p className="mt-2 text-xs text-zinc-300">{data.summary.unavailable_reason}</p><p className="mt-2 text-xs text-zinc-500">IV melihat ke depan; RV melihat ke belakang. Selisih keduanya belum merupakan forecast atau hasil trading.</p></section>
  <section className="border border-zinc-800 p-4 rounded-lg text-xs space-y-2">
   <h3 className="text-sm text-zinc-200">Data provenance</h3>
   <p>Options: ALPACA · {data.provider.feed.toUpperCase()} | Underlying: {data.provider.stock_feed.toUpperCase()}</p>
   <p>Analysis UTC: {data.timestamp} · Reference session: {data.session.reference_session}</p>
   <p>Option capture: {data.benchmark.provenance?.retrieved_at ?? "—"} · Spot: {data.benchmark.provenance?.spot_timestamp ?? "—"}</p>
   <p>Holdings: {data.holdings.source} · Capture: {data.holdings.retrieved_at ?? "—"} · Effective date: {data.holdings.holdings_asof ?? "unavailable"}</p>
   <p className="text-zinc-500">Indicative quotes dimodifikasi dan bukan harga OPRA yang executable. OI merupakan observasi bertanggal. Harga adjusted harian berasal dari Yahoo.</p>
  </section>
  {data.benchmark.reasons.length>0 && <section className="text-xs border border-zinc-800 p-4 rounded-lg"><h3 className="text-zinc-200 mb-2">ETF data quality</h3>{data.benchmark.reasons.map(r=><p key={r} className="text-amber-300">{r}</p>)}</section>}
 </div>;
}
