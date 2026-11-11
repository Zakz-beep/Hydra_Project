"use client";
import {memo,useMemo} from 'react';
import createPlotlyComponent from 'react-plotly.js/factory';
import Plotly from 'plotly.js/lib/core';
import scatter from 'plotly.js/lib/scatter';
import type {Data,Layout,Shape} from 'plotly.js';
import {GreekKey,greekInfo,StrategyResult} from '../../lib/optionsStrategy';
import {colors} from './strategyLabUi';

Plotly.register([scatter]);
const Plot=createPlotlyComponent(Plotly);
export type StrategyView='payoff'|'history'|'first'|'second';
interface Props {data:StrategyResult;active:number;compare:boolean;view:StrategyView;metric:GreekKey;scenario:boolean;reset:number;pan:boolean;onError:(error:Error)=>void}

export default memo(function StrategyCurvePlot({data,active,compare,view,metric,scenario,reset,pan,onError}:Props){
  const traces=useMemo<Data[]>(()=>data.strategies.flatMap<Data>((s,i)=>{
    if(!compare&&i!==active)return [];
    const common={type:'scatter' as const,name:s.name,legendgroup:String(i),connectgaps:false,line:{color:colors[i],width:i===active?2.5:1.7},hoverlabel:{namelength:-1}};
    if(view==='history')return [{...common,mode:'lines+markers' as const,x:s.history.map(p=>p.date),y:s.history.map(p=>p.pnl),marker:{size:5},hovertemplate:'%{x}<br>P&L $%{y:,.2f}<extra>%{fullData.name}</extra>'}];
    const x=s.curve.map(p=>p.spot);
    if(view!=='payoff')return [{...common,mode:'lines' as const,x,y:s.curve.map(p=>p.greeks[metric]),hovertemplate:`Spot $%{x:,.2f}<br>${greekInfo[metric].label} %{y:,.4f}<extra>%{fullData.name}</extra>`}];
    return [{...common,mode:'lines' as const,x,y:s.curve.map(p=>p.expiry),name:`${s.name} · expiry`,hovertemplate:'Spot $%{x:,.2f}<br>Expiry P&L $%{y:,.2f}<extra>%{fullData.name}</extra>'},
      ...(scenario?[{...common,mode:'lines' as const,x:[...x],y:s.curve.map(p=>p.scenario),name:`${s.name} · scenario`,line:{...common.line,dash:'dash' as const,width:1.6},hovertemplate:'Spot $%{x:,.2f}<br>Scenario P&L $%{y:,.2f}<extra>%{fullData.name}</extra>'}]:[])];
  }),[data,active,compare,view,metric,scenario]);
  const layout=useMemo<Partial<Layout>>(()=>{
    const shapes:Partial<Shape>[]=[{type:'line',xref:'paper',x0:0,x1:1,y0:0,y1:0,line:{color:'#71717a',width:1}}];
    if(view!=='history')shapes.push({type:'line',yref:'paper',y0:0,y1:1,x0:data.spot,x1:data.spot,line:{color:'#71717a',width:1,dash:'dot'}});
    const axis={gridcolor:'#24262d',zeroline:false,color:'#a1a1aa',tickfont:{size:11},automargin:true};
    return {autosize:true,paper_bgcolor:'transparent',plot_bgcolor:'transparent',font:{family:'Arial, sans-serif',color:'#d4d4d8',size:12},
      margin:{l:64,r:20,t:16,b:90},hovermode:'x unified',dragmode:pan?'pan':'zoom',
      uirevision:`${data.captured_at}-${JSON.stringify(data.parameters)}-${view}-${metric}-${reset}`,
      xaxis:{...axis,type:view==='history'?'date':'linear',title:{text:view==='history'?'Archived session':'Underlying price ($)',font:{size:11}},showspikes:true,spikemode:'across',spikecolor:'#71717a'},
      yaxis:{...axis,title:{text:view==='first'||view==='second'?`${greekInfo[metric].label} · ${greekInfo[metric].unit}`:'Net P&L ($)',font:{size:11}},tickformat:view==='first'||view==='second'?'.3~f':'~s'},
      legend:{orientation:'h',x:0,y:-.2,font:{size:10},itemclick:false,itemdoubleclick:false},
      hoverlabel:{bgcolor:'#18181b',bordercolor:'#3f3f46',font:{color:'#f4f4f5',size:12}},shapes,
    };
  },[data,view,metric,reset,pan]);
  return <Plot data={traces} layout={layout} config={{displaylogo:false,displayModeBar:false,responsive:true,scrollZoom:false,doubleClick:'reset'}} useResizeHandler style={{width:'100%',height:'100%'}} onError={onError}/>;
});
