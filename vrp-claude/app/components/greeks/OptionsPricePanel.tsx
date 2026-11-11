"use client";
import {useState} from 'react';
import dynamic from 'next/dynamic';
import {StrategyResult} from '../../lib/optionsStrategy';
import {conditionLabels} from '../../lib/optionsPriceContext';
import {colors,field,fmt,panel,usd} from './strategyLabUi';
const Chart=dynamic(()=>import('./OptionsPriceChart'),{ssr:false,loading:()=> <div className="flex h-96 items-center justify-center text-sm text-zinc-400" role="status">Loading price chart…</div>});
const pct=(v:number|null|undefined)=>v==null?'—':`${v>=0?'+':''}${fmt(v)}%`;

export default function OptionsPricePanel({data,active}:{data:StrategyResult;active:number}){
  const ctx=data.price_context;
  const [selected,setSelected]=useState(ctx.exit_date),[hover,setHover]=useState<string|null>(null);
  const [walls,setWalls]=useState(true),[expected,setExpected]=useState(true),[flip,setFlip]=useState(false),[pain,setPain]=useState(false),[strikes,setStrikes]=useState(false),[compare,setCompare]=useState(false);
  const date=hover||selected,row=ctx.rows.find(r=>r.date===date),strategy=data.strategies[active];
  const pnl=strategy.history.find(r=>r.date===date)?.pnl;
  const condition=row?.condition;
  const metrics=[
    {label:'Expected move · to selected close',value:row?.expected_move==null?'—':`±${usd(row.expected_move)}`,note:row?.expected_move!=null&&ctx.anchor?`±${fmt(row.expected_move/ctx.anchor*100)}% · entry ATM IV`:'Requires entry price + paired ATM IV'},
    {label:'Realized move · to selected close',value:usd(row?.realized_move),note:`${pct(row?.realized_pct)} · underlying close change`},
    {label:'Move / expected',value:row?.move_ratio==null?'—':`${fmt(row.move_ratio)}×`,note:row?.move_ratio==null?'Positive horizon and complete endpoints required':row.move_ratio>1?'Close outside ±1σ proxy':'Close inside ±1σ proxy'},
    {label:'Options P&L · selected session',value:usd(pnl),note:`${strategy.name} · spread + round-trip fees`},
  ];
  return <section className={`${panel} overflow-hidden`} aria-label="Price and options history">
    {!ctx.rows.some(r=>r.bar)&&<p role="status" className="border-b border-amber-900 p-4 text-sm text-amber-200">No archived underlying OHLC in this window. Options reference levels may be available, but candles and realized moves are unavailable. This simulation does not import data automatically.</p>}
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800 p-4"><div><p className="text-xs uppercase tracking-wider text-cyan-400">Price × options</p><h4 className="mt-1 text-lg font-semibold text-zinc-100">Where price met positioning</h4><p className="mt-1 text-xs leading-relaxed text-zinc-400">{data.parameters.ticker} · 1D candles · expiry {ctx.expiry} · frozen entry levels from {ctx.entry_date}</p></div><label className="text-xs text-zinc-400">Inspect session<select aria-label="Price analysis session" className={`${field} mt-1 block max-w-full`} value={selected} onChange={e=>{setSelected(e.target.value);setHover(null);}}>{!ctx.rows.some(r=>r.date===ctx.exit_date)&&<option value={ctx.exit_date}>{ctx.exit_date} · non-session exit</option>}{ctx.rows.map(r=><option key={r.date} value={r.date}>{r.date}{!r.bar?' · no price':r.date<ctx.entry_date?' · context':''}</option>)}</select></label></header>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-zinc-800 px-4 py-3 text-xs text-zinc-300">{[
      {label:'Call / put walls',value:walls,set:setWalls,color:'#fbbf24'},
      {label:'Expected move cone',value:expected,set:setExpected,color:'#38bdf8'},
      {label:'Gamma flip',value:flip,set:setFlip,color:'#fb923c'},
      {label:'Max pain',value:pain,set:setPain,color:'#94a3b8'},
      {label:'Selected leg strikes',value:strikes,set:setStrikes,color:'#64748b'},
      {label:'Compare options P&L',value:compare,set:setCompare,color:'#22d3ee'},
    ].map(x=><label key={x.label} className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-cyan-400" checked={x.value} onChange={e=>x.set(e.target.checked)}/><span style={{color:x.color}}>━</span>{x.label}</label>)}</div>
    <div className="grid min-w-0 xl:grid-cols-[minmax(0,1fr)_280px]"><Chart data={data} active={active} walls={walls} expected={expected} flip={flip} pain={pain} strikes={strikes} compare={compare} onHover={setHover} onSelect={setSelected}/><aside className="min-w-0 space-y-4 border-t border-zinc-800 bg-zinc-900/30 p-4 xl:border-l xl:border-t-0">
      <div><p className="font-mono text-sm text-zinc-100">{date} <span className="text-xs text-zinc-400">{row?`· ${row.dte} DTE`:''}</span></p><p className="mt-2 rounded border border-zinc-700 px-2 py-2 text-sm text-cyan-200">{condition?conditionLabels[condition.code]||condition.code:'No exchange-session observation'}</p><p className="mt-2 text-xs leading-relaxed text-zinc-400">{condition?.reason||'Requested exit is not a trading session. No substitute closing price is used.'}</p></div>
      <dl className="grid grid-cols-2 gap-3 text-xs">{[['Open',row?.bar?.o],['High',row?.bar?.h],['Low',row?.bar?.l],['Close',row?.bar?.c]].map(([k,v])=><div key={String(k)}><dt className="text-zinc-400">{k}</dt><dd className="mt-1 font-mono text-zinc-100">{usd(v as number|undefined)}</dd></div>)}</dl>
      <div className="space-y-2 border-t border-zinc-800 pt-3 text-xs">{[
        ['Call wall',ctx.levels.call_wall,'#fbbf24'],['Put wall',ctx.levels.put_wall,'#a78bfa'],['Gamma flip',ctx.levels.gamma_flip,'#fb923c'],['Max pain',ctx.levels.max_pain,'#94a3b8'],
      ].map(([label,value,color])=><div key={String(label)} className="flex justify-between gap-2"><span style={{color:String(color)}}>{label} · entry</span><span className="font-mono text-zinc-100">{usd(value as number|null)}</span></div>)}</div>
      <p className="text-xs leading-relaxed text-zinc-400">{ctx.contracts_used} eligible contracts in this expiry. Wall age {Math.max(0,Math.round((Date.parse(date)-Date.parse(ctx.entry_date))/86400000))} calendar days. Pinning label is a heuristic, not proven dealer hedging.</p>
    </aside></div>
    <div className="grid gap-3 border-t border-zinc-800 p-4 sm:grid-cols-2 xl:grid-cols-4">{metrics.map(m=><div className="min-w-0 rounded-md border border-zinc-800 p-3" key={m.label}><p className="text-xs text-zinc-400">{m.label}</p><p className="mt-2 font-mono text-xl font-semibold text-zinc-100">{m.value}</p><p className="mt-1 text-xs leading-relaxed text-zinc-400">{m.note}</p></div>)}</div>
    <div className="flex flex-wrap gap-x-5 gap-y-2 px-4 pb-4 text-xs text-zinc-400"><span>Entry stock close <b className="font-mono font-normal text-zinc-200">{usd(ctx.anchor)}</b></span><span>ATM strike {usd(ctx.atm?.strike)} · IV {ctx.atm?`${fmt(ctx.atm.iv*100)}%`:'—'}</span><span>To expiry: {ctx.expiry_expected_move==null?'—':`±${usd(ctx.expiry_expected_move)}`} · separate horizon</span><span>{ctx.missing_sessions} missing price sessions since entry</span></div>
    <div className="flex flex-wrap gap-3 border-t border-zinc-800 px-4 py-3 text-xs">{data.strategies.filter((_,i)=>compare||i===active).map((s,i)=><span key={s.name+i} style={{color:colors[data.strategies.indexOf(s)]}}>{s.name} · {usd(s.history.find(h=>h.date===date)?.pnl)}</span>)}</div>
    <details className="border-t border-zinc-800 p-4"><summary className="cursor-pointer text-sm text-zinc-300">Session evidence & methodology</summary><p className="mt-3 text-xs text-zinc-400">Full holding window {ctx.entry_date} → {ctx.exit_date}: upside excursion {usd(ctx.max_up)}, downside excursion {usd(ctx.max_down)}. {ctx.excursions_complete?'All post-entry OHLC sessions present.':'Excursions unavailable: incomplete path or no post-entry session.'} Entry-day intraday moves are excluded.</p><div className="mt-3 max-h-80 overflow-auto"><table className="w-full whitespace-nowrap text-left text-xs"><thead className="text-zinc-400"><tr>{['Session','Close','Expected ±$','Realized $','|Move| / EM','Condition','Option P&L'].map(h=><th key={h} className="p-2 font-normal">{h}</th>)}</tr></thead><tbody>{ctx.rows.filter(r=>r.date>=ctx.entry_date).map(r=><tr key={r.date} className="border-t border-zinc-800 font-mono text-zinc-200"><td className="p-2"><button className="rounded text-cyan-300 underline focus-visible:outline-cyan-400" onClick={()=>{setSelected(r.date);setHover(null);}}>{r.date}</button></td><td className="p-2">{usd(r.bar?.c)}</td><td className="p-2">{usd(r.expected_move)}</td><td className="p-2">{usd(r.realized_move)}</td><td className="p-2">{r.move_ratio==null?'—':`${fmt(r.move_ratio)}×`}</td><td className="p-2">{conditionLabels[r.condition.code]}</td><td className="p-2">{usd(strategy.history.find(h=>h.date===r.date)?.pnl)}</td></tr>)}</tbody></table></div><ul className="mt-4 list-disc space-y-2 pl-4 text-xs leading-relaxed text-zinc-400">{ctx.warnings.map(w=><li key={w}>{w}</li>)}</ul><p className="mt-3 break-all font-mono text-[11px] text-zinc-400">Chain capture: {ctx.levels_capture} · Entry price capture: {ctx.entry_price_capture||'unavailable'} · Selected price capture: {row?.captured_at||'unavailable'}</p></details>
  </section>;
}
