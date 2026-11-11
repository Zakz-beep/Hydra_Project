"use client";
import {Plus,Trash2} from 'lucide-react';
import {HistoricalContract} from '../../lib/marketdataHistory';
import {Preset,presets,StrategyDraft} from '../../lib/optionsStrategy';
import {field,fmt,usd} from './strategyLabUi';

interface Props {strategy:StrategyDraft;index:number;contracts:HistoricalContract[];pricing:string;update:(patch:Partial<StrategyDraft>)=>void;template:(preset:Preset)=>void;remove:()=>void;canRemove:boolean}
export default function StrategyLegEditor({strategy:s,index:i,contracts,pricing,update,template,remove,canRemove}:Props){
  return <section aria-label={`Strategy ${i+1}`} className="min-w-0 space-y-4">
    <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-semibold text-zinc-100">Build your position</h4><button className={field} aria-label={`Remove strategy ${i+1}`} disabled={!canRemove} onClick={remove}><Trash2 size={14}/></button></div>
    <label className="block text-xs text-zinc-400">Strategy name<input aria-label={`Strategy ${i+1} name`} className={`${field} mt-1.5 w-full`} maxLength={60} value={s.name} onChange={e=>update({name:e.target.value})}/></label>
    <label className="block text-xs text-zinc-400">Start from a template<select aria-label={`Strategy ${i+1} template`} className={`${field} mt-1.5 w-full`} value="" onChange={e=>template(e.target.value as Preset)}><option value="" disabled>Choose strategy…</option>{Object.entries(presets).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <div className="flex flex-wrap gap-2">{(['long_straddle','short_straddle','iron_condor'] as Preset[]).map(k=><button key={k} className="rounded border border-zinc-700 px-2 py-1.5 text-xs text-zinc-300 hover:border-cyan-600 focus-visible:outline-cyan-400" onClick={()=>template(k)}>{k==='long_straddle'?'Long vol':k==='short_straddle'?'Short vol':'Defined risk'}</button>)}</div>
    <div className="space-y-3">{s.legs.map((l,j)=>{
      const c=contracts.find(c=>c.symbol===l.symbol);
      const entry=c?(pricing==='mid'?(c.bid+c.ask)/2:l.quantity>0?c.ask:c.bid):null;
      const change=(patch:Partial<typeof l>)=>update({legs:s.legs.map((v,k)=>j===k?{...v,...patch}:v)});
      return <div className="rounded-md border border-zinc-800 bg-zinc-900/50 p-3" key={j}>
        <div className="mb-2 flex items-center justify-between"><span className="text-xs text-zinc-400">Leg {j+1} <span className={`ml-2 font-medium ${l.quantity>0?'text-cyan-300':'text-amber-300'}`}>{l.quantity>0?'BUY':'SELL'} {c?.side.toUpperCase()}</span></span><button className="rounded p-1 text-zinc-400 hover:text-rose-300 focus-visible:outline-cyan-400 disabled:opacity-30" aria-label={`Remove strategy ${i+1} leg ${j+1}`} disabled={s.legs.length===1} onClick={()=>update({legs:s.legs.filter((_,k)=>k!==j)})}><Trash2 size={14}/></button></div>
        <label className="block text-xs text-zinc-400">Contract · strike<select aria-label={`Strategy ${i+1} leg ${j+1} contract`} className={`${field} mt-1 w-full`} value={l.symbol} onChange={e=>change({symbol:e.target.value})}>{contracts.filter(c=>c.symbol===l.symbol||!s.legs.some(x=>x.symbol===c.symbol)).map(c=><option key={c.symbol} value={c.symbol}>{c.side.toUpperCase()} {fmt(c.strike)} · bid {fmt(c.bid)} / ask {fmt(c.ask)}</option>)}</select></label>
        <div className="mt-2 grid grid-cols-2 gap-2"><label className="text-xs text-zinc-400">Direction<select aria-label={`Strategy ${i+1} leg ${j+1} direction`} className={`${field} mt-1 w-full`} value={l.quantity<0?'short':'long'} onChange={e=>change({quantity:Math.abs(l.quantity)*(e.target.value==='long'?1:-1)})}><option value="long">Buy / long</option><option value="short">Sell / short</option></select></label><label className="text-xs text-zinc-400">Contracts<input aria-label={`Strategy ${i+1} leg ${j+1} contracts`} type="number" min="1" max="100" step="1" className={`${field} mt-1 w-full`} value={Math.abs(l.quantity)} onChange={e=>change({quantity:Number(e.target.value)*(l.quantity<0?-1:1)})}/></label></div>
        <div className="mt-3 flex flex-wrap justify-between gap-1 text-xs"><span className="text-zinc-400">Entry / share <b className="font-mono font-normal text-zinc-100">{usd(entry)}</b></span><span className="text-zinc-400">IV <b className="font-mono font-normal text-zinc-100">{fmt(c?c.iv*100:null)}%</b></span></div>
        <p className="mt-1 font-mono text-xs text-zinc-300">{usd(entry==null?null:entry*Math.abs(l.quantity)*100)} {l.quantity>0?'debit':'credit'} · before fees</p>
      </div>;
    })}</div>
    <button className={`${field} flex w-full items-center justify-center gap-2`} disabled={s.legs.length>=4||contracts.length<=s.legs.length} onClick={()=>{const c=contracts.find(c=>!s.legs.some(l=>l.symbol===c.symbol));if(c)update({legs:[...s.legs,{symbol:c.symbol,quantity:1}]});}}><Plus size={14}/>Add leg · {s.legs.length}/4</button>
  </section>;
}
