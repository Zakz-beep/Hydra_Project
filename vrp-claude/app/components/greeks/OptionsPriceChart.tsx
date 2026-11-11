"use client";
import {useEffect,useRef,useState} from 'react';
import {createChart,CandlestickSeries,LineSeries,ColorType,LineStyle,CrosshairMode,createSeriesMarkers,type IChartApi,type Time,type UTCTimestamp,type LineData} from 'lightweight-charts';
import {StrategyResult} from '../../lib/optionsStrategy';
import {contiguousSegments} from '../../lib/optionsPriceContext';
import {colors,field} from './strategyLabUi';
import {Download,RotateCcw} from 'lucide-react';

interface Props {data:StrategyResult;active:number;walls:boolean;expected:boolean;flip:boolean;pain:boolean;strikes:boolean;compare:boolean;onHover:(date:string|null)=>void;onSelect:(date:string)=>void}
const time=(day:string)=>Math.floor(Date.parse(`${day}T00:00:00Z`)/1000) as UTCTimestamp;
export default function OptionsPriceChart({data,active,walls,expected,flip,pain,strikes,compare,onHover,onSelect}:Props){
  const host=useRef<HTMLDivElement>(null),api=useRef<IChartApi|null>(null);
  const [error,setError]=useState('');
  const callbacks=useRef({onHover,onSelect});callbacks.current={onHover,onSelect};
  useEffect(()=>{
    if(!host.current)return;
    setError('');
    const context=data.price_context;
    const first=context.rows.findIndex(r=>r.bar!==null);
    // Keep all missing sessions after the first real observation as whitespace.
    const rows=first>=0?context.rows.slice(first):context.rows;
    let chart:IChartApi|null=null;
    try{
      chart=createChart(host.current,{autoSize:true,layout:{background:{type:ColorType.Solid,color:'#090d14'},textColor:'#a1a9b8',fontFamily:'ui-monospace, monospace',fontSize:11,attributionLogo:true,panes:{separatorColor:'#293240',separatorHoverColor:'#52637a',enableResize:true}},grid:{vertLines:{color:'#151d28'},horzLines:{color:'#19212e'}},rightPriceScale:{minimumWidth:70,borderColor:'#293240'},timeScale:{timeVisible:false,rightOffset:3,barSpacing:16,borderColor:'#293240'},crosshair:{mode:CrosshairMode.Normal},handleScroll:{mouseWheel:false,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},handleScale:{mouseWheel:true,pinch:true,axisPressedMouseMove:true},localization:{locale:'en-US'}});
      api.current=chart;
      const candles=chart.addSeries(CandlestickSeries,{upColor:'#34d399',downColor:'#fb7185',wickUpColor:'#34d399',wickDownColor:'#fb7185',borderVisible:false,priceLineVisible:false});
      candles.setData(rows.map(r=>r.bar?{time:time(r.date),open:r.bar.o,high:r.bar.h,low:r.bar.l,close:r.bar.c}:{time:time(r.date)}));
      const after=rows.filter(r=>r.date>=context.entry_date);
      const line=(values:LineData<Time>[],title:string,color:string,style=LineStyle.Dashed)=>{
        const s=chart!.addSeries(LineSeries,{title,color,lineWidth:1,lineStyle:style,lastValueVisible:true,priceLineVisible:false,crosshairMarkerVisible:false});s.setData(values);
      };
      const fixed=(v:number|null,title:string,color:string)=>{if(v!==null)line(after.map(r=>({time:time(r.date),value:v})),title,color);};
      if(walls){fixed(context.levels.call_wall,'Call wall · entry','#fbbf24');fixed(context.levels.put_wall,'Put wall · entry','#a78bfa');}
      if(flip)fixed(context.levels.gamma_flip,'Gamma flip · entry','#fb923c');
      if(pain)fixed(context.levels.max_pain,'Max pain · entry','#94a3b8');
      if(strikes){const selected=data.strategies[active];for(const k of Array.from(new Set(selected.legs.map(l=>l.strike))))fixed(k,`Strike ${k}`,'#64748b');}
      if(expected){for(const key of ['upper','lower'] as const)line(after.filter(r=>r[key]!==null).map(r=>({time:time(r.date),value:r[key]!})),key==='upper'?'+1σ entry IV':'−1σ entry IV','#38bdf8',LineStyle.Dotted);}
      const markers=rows.filter(r=>r.bar&&(r.date===context.entry_date||r.date===context.exit_date)).map(r=>({time:time(r.date),position:'aboveBar' as const,color:r.date===context.entry_date?'#22d3ee':'#e2e8f0',shape:'arrowDown' as const,text:r.date===context.entry_date?'Entry EOD':'Exit EOD'}));
      createSeriesMarkers(candles,markers);
      // A whitespace anchor keeps the P&L pane present even if all option quotes are missing.
      const anchor=chart.addSeries(LineSeries,{color:'#00000000',lastValueVisible:false,priceLineVisible:false},1);
      anchor.setData(rows.map(r=>({time:time(r.date)})));
      data.strategies.forEach((s,i)=>{
        if(!compare&&i!==active)return;
        for(const run of contiguousSegments(s.history,r=>r.pnl)){
          const series=chart!.addSeries(LineSeries,{title:`${i+1} · P&L $`,color:colors[i],lineWidth:2,pointMarkersVisible:true,pointMarkersRadius:3,priceLineVisible:false,lastValueVisible:false},1);
          series.setData(run.map(r=>({time:time(r.date),value:r.pnl!})));
        }
      });
      anchor.createPriceLine({price:0,color:'#64748b',lineWidth:1,lineStyle:LineStyle.Dashed,axisLabelVisible:false,title:''});
      chart.panes()[0].setHeight(330);chart.panes()[1].setHeight(150);
      const dateAt=(t:Time|undefined)=>typeof t==='number'?new Date(t*1000).toISOString().slice(0,10):typeof t==='string'?t:t?`${t.year}-${String(t.month).padStart(2,'0')}-${String(t.day).padStart(2,'0')}`:null;
      chart.subscribeCrosshairMove(e=>callbacks.current.onHover(dateAt(e.time)));
      chart.subscribeClick(e=>{const d=dateAt(e.time);if(d)callbacks.current.onSelect(d);});
      chart.timeScale().fitContent();
    }catch(e){chart?.remove();chart=null;api.current=null;setError(e instanceof Error?e.message:'Chart unavailable');}
    return()=>{chart?.remove();api.current=null;};
  },[data,active,walls,expected,flip,pain,strikes,compare]);
  function download(){const chart=api.current;if(!chart)return;const link=document.createElement('a');link.download=`${data.parameters.ticker}-${data.date}-price-options.png`;link.href=chart.takeScreenshot().toDataURL('image/png');link.click();}
  return <div className="min-w-0"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2"><p className="text-xs text-zinc-400">Top: underlying OHLC · bottom: option P&L ($)</p><div className="flex gap-2"><button className={field} aria-label="Reset price chart" onClick={()=>{api.current?.priceScale('right').applyOptions({autoScale:true});api.current?.timeScale().fitContent();}}><RotateCcw size={13}/></button><button className={field} aria-label="Download price chart PNG" onClick={download}><Download size={13}/></button></div></div>{error&&<p role="alert" className="p-3 text-sm text-rose-300">{error} · session data remains available below.</p>}<div ref={host} className="h-[500px] w-full min-w-0" role="img" aria-label="Historical underlying candlesticks with entry options levels and synchronized options P&L pane"/><p className="px-3 py-2 text-[11px] text-zinc-400">Drag to pan · wheel/pinch to zoom · click a session to select · <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" className="underline">TradingView Lightweight Charts™</a></p></div>;
}
