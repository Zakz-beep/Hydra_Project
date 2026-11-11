"use client";
import {useEffect,useRef,useState} from 'react';
import {createChart,CandlestickSeries,HistogramSeries,LineSeries,ColorType,CrosshairMode,LineStyle,createSeriesMarkers,type IChartApi,type ISeriesApi,type ISeriesMarkersPluginApi,type UTCTimestamp,type Time} from 'lightweight-charts';
import type {HistoricalDay,HistorySession} from '../../lib/marketdataHistory';
import {type PriceBar,type PriceInterval,type DisplayZone,formatPriceTime,intraday,levelDate,priceSlots,sma} from '../../lib/historyPrices';
import {contiguousSegments} from '../../lib/optionsPriceContext';

interface Props {bars:PriceBar[]; interval:PriceInterval; sessions:HistorySession[]; start:string; end:string; days:HistoricalDay[];
  mode:'candles'|'line'; zone:DisplayZone; overlays:string[]; averages:number[]; onHover:(bar:PriceBar|null|undefined)=>void; onSelect:(bar:PriceBar)=>void; metadata:string}
const button='rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800';
export default function HistoricalPriceChart(props:Props) {
  const root=useRef<HTMLDivElement>(null),host=useRef<HTMLDivElement>(null),api=useRef<IChartApi|null>(null);
  const main=useRef<ISeriesApi<'Candlestick'>|ISeriesApi<'Line'>|null>(null),volume=useRef<ISeriesApi<'Histogram'>|null>(null);
  const markers=useRef<ISeriesMarkersPluginApi<Time>|null>(null);
  const extras=useRef<ISeriesApi<'Line'>[]>([]),latest=useRef(props),fitted=useRef('');latest.current=props;
  const [error,setError]=useState(''),[full,setFull]=useState(false);
  useEffect(()=>{const changed=()=>setFull(document.fullscreenElement===root.current);document.addEventListener('fullscreenchange',changed);return()=>document.removeEventListener('fullscreenchange',changed);},[]);
  useEffect(()=>{
    if(!host.current)return;
    setError('');
    const chart=createChart(host.current,{autoSize:true,layout:{background:{type:ColorType.Solid,color:'#090d14'},textColor:'#a1a9b8',fontFamily:'ui-monospace, monospace',fontSize:11,panes:{separatorColor:'#293240',enableResize:true}},
      grid:{vertLines:{color:'#151d28'},horzLines:{color:'#19212e'}},rightPriceScale:{minimumWidth:66,borderColor:'#293240'},
      timeScale:{timeVisible:intraday(props.interval),secondsVisible:false,borderColor:'#293240',rightOffset:2,tickMarkFormatter:(t:Time)=>formatPriceTime(Number(t),props.zone,!intraday(props.interval))},
      localization:{timeFormatter:(t:Time)=>formatPriceTime(Number(t),props.zone,!intraday(props.interval))},crosshair:{mode:CrosshairMode.Normal},
      handleScroll:{mouseWheel:false,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},handleScale:{mouseWheel:true,pinch:true,axisPressedMouseMove:true}});
    api.current=chart;fitted.current='';
    main.current=props.mode==='candles'?chart.addSeries(CandlestickSeries,{upColor:'#34d399',downColor:'#fb7185',wickUpColor:'#34d399',wickDownColor:'#fb7185',borderVisible:false,priceLineVisible:false}):chart.addSeries(LineSeries,{color:'#38bdf8',lineWidth:2,priceLineVisible:false});
    markers.current=createSeriesMarkers(main.current,[]);
    volume.current=chart.addSeries(HistogramSeries,{priceFormat:{type:'volume'},priceLineVisible:false,lastValueVisible:false},1);
    chart.panes()[0].setHeight(340);chart.panes()[1].setHeight(100);
    chart.subscribeCrosshairMove(e=>latest.current.onHover(e.time===undefined?undefined:latest.current.bars.find(b=>b.time===e.time)||null));
    chart.subscribeClick(e=>{const bar=latest.current.bars.find(b=>b.time===e.time);if(bar)latest.current.onSelect(bar);});
    return()=>{chart.remove();api.current=null;main.current=null;volume.current=null;markers.current=null;extras.current=[];};
  },[props.mode,props.zone,props.interval]);
  useEffect(()=>{
    const chart=api.current,series=main.current;if(!chart||!series||!volume.current)return;
    try{
      for(const s of extras.current)chart.removeSeries(s);extras.current=[];
      const last=props.bars.at(-1);
      const slots=priceSlots(props.bars,props.interval,props.sessions,props.start,props.end).filter(s=>!last||s.time<=last.time);
      const stamp=(n:number)=>n as UTCTimestamp;
      const addRuns=(rows:{time:number;value:number|null}[],color:string)=>{
        for(const run of contiguousSegments(rows,r=>r.value)) {
          const s=chart.addSeries(LineSeries,{color,lineWidth:1,lineStyle:LineStyle.Dashed,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,pointMarkersVisible:run.length===1,pointMarkersRadius:2});
          s.setData(run.map(r=>({time:stamp(r.time),value:r.value!})));extras.current.push(s);
        }
      };
      if(props.mode==='candles') (series as ISeriesApi<'Candlestick'>).setData(slots.map(s=>s.bar?{time:stamp(s.time),open:s.bar.open,high:s.bar.high,low:s.bar.low,close:s.bar.close}:{time:stamp(s.time)}));
      else {
        (series as ISeriesApi<'Line'>).setData(slots.map(s=>({time:stamp(s.time)})));
        addRuns(slots.map(s=>({time:s.time,value:s.bar?.close??null})),'#38bdf8');
      }
      volume.current.setData(slots.map(s=>s.bar?.volume!=null?{time:stamp(s.time),value:s.bar.volume,color:s.bar.close>=s.bar.open?'#34d39970':'#fb718570'}:{time:stamp(s.time)}));
      markers.current?.setMarkers(props.bars.filter(b=>b.partial).map(b=>({time:stamp(b.time),position:'aboveBar',shape:'circle',color:'#fbbf24',text:'partial'})));
      for(const length of props.averages)addRuns(sma(slots,length),length===20?'#fbbf24':'#c084fc');
      const dayMap=new Map(props.days.map(d=>[d.date,d]));
      const colors:Record<string,string>={call_wall:'#34d399',put_wall:'#fb7185',gamma_flip:'#22d3ee'};
      for(const key of props.overlays) {
        const rows=slots.map(s=>{const ref=s.bar?levelDate(s.bar,props.interval,props.sessions):null;const d=ref?dayMap.get(ref):null;return {time:s.time,date:s.bar?.date,value:d?.[key as 'call_wall'|'put_wall'|'gamma_flip']??null};});
        // Separate intraday sessions: no line carries a frozen level into another day.
        const groups=intraday(props.interval)?props.sessions.map(session=>rows.filter(r=>r.time>=session.open_at&&r.time<session.close_at)): [rows];
        for(const group of groups)addRuns(group,colors[key]);
      }
      const scope=`${props.interval}|${props.start}|${props.end}`;
      if(props.bars.length&&fitted.current!==scope){chart.timeScale().fitContent();fitted.current=scope;}
    }catch(e){setError(e instanceof Error?e.message:'Price chart unavailable');}
  },[props.bars,props.days,props.sessions,props.start,props.end,props.interval,props.mode,props.zone,props.overlays,props.averages]);
  function png(){
    const chart=api.current;if(!chart)return;
    const shot=chart.takeScreenshot(),canvas=document.createElement('canvas');canvas.width=shot.width;
    const ctx=canvas.getContext('2d');if(!ctx)return;ctx.font='12px monospace';
    const lines=[''];
    for(const word of `${props.metadata} · ${props.start} → ${props.end} · ${props.zone} · full-bar playback`.split(' ')){
      const index=lines.length-1,next=`${lines[index]} ${word}`.trim();
      if(lines[index]&&ctx.measureText(next).width>shot.width-24)lines.push(word);else lines[index]=next;
    }
    const header=lines.length*16+20;canvas.height=shot.height+header;
    ctx.fillStyle='#090d14';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(shot,0,header);
    ctx.fillStyle='#d4d4d8';ctx.font='12px monospace';lines.forEach((line,i)=>ctx.fillText(line,12,20+i*16));
    const link=document.createElement('a');link.download=`history-price-${props.interval}.png`;link.href=canvas.toDataURL('image/png');link.click();
  }
  return <div ref={root} className={`min-w-0 bg-[#090d14] ${full?'flex h-screen flex-col p-4':''}`}>
    <div className="flex flex-wrap justify-between gap-2 border-b border-zinc-800 px-3 py-2"><span className="text-[11px] text-zinc-500">Drag to pan · wheel / pinch to zoom</span><div className="flex flex-wrap gap-2">
      <button className={button} onClick={()=>{api.current?.priceScale('right').applyOptions({autoScale:true});api.current?.timeScale().fitContent();}}>Fit / reset</button>
      <button className={button} onClick={async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await root.current?.requestFullscreen();}catch(e){setError(e instanceof Error?e.message:'Fullscreen unavailable');}}}>Fullscreen</button>
      <button className={button} disabled={!props.bars.length} onClick={png}>Export PNG</button>
    </div></div>
    {error&&<p role="alert" className="p-3 text-xs text-red-300">{error}</p>}
    <div ref={host} className={full?'min-h-0 flex-1':'h-[460px] w-full min-w-0'} role="img" aria-label="MarketData historical price chart"/>
    <p className="p-2 text-[10px] text-zinc-500">Click candle for EOD context · yellow marker = partial period · <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" className="underline">TradingView Lightweight Charts™</a></p>
  </div>;
}
