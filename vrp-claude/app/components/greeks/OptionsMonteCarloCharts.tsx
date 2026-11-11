"use client";
import {memo,useMemo} from 'react';
import createPlotlyComponent from 'react-plotly.js/factory';
import Plotly from 'plotly.js/lib/core';
import scatter from 'plotly.js/lib/scatter';
import type {Data,Layout} from 'plotly.js';
import {contiguousMonteCarloSegments,MonteCarloOrigin} from '../../lib/optionsMonteCarlo';
import {colors} from './strategyLabUi';

Plotly.register([scatter]);
const Plot=createPlotlyComponent(Plotly);

export default memo(function OptionsMonteCarloCharts({rows,active,onError}:{rows:MonteCarloOrigin[];active:number;onError:(error:Error)=>void}){
  const traces=useMemo<Data[]>(()=>{
    const color=colors[active%colors.length];
    const bands=contiguousMonteCarloSegments(rows,row=>row.quantiles?.q95);
    const observed=contiguousMonteCarloSegments(rows,row=>row.observed_pnl);
    const result:Data[]=[];
    bands.forEach((segment,index)=>{
      const x=segment.map(row=>row.origin_date);
      result.push({type:'scatter',mode:'lines',x,y:segment.map(row=>row.quantiles!.q95),name:'5–95% band',legendgroup:'band',showlegend:index===0,line:{width:0,color},hoverinfo:'skip'});
      result.push({type:'scatter',mode:'lines',x,y:segment.map(row=>row.quantiles!.q05),name:'5–95% band',legendgroup:'band',showlegend:false,line:{width:0,color},fill:'tonexty',fillcolor:'rgba(34,211,238,0.12)',hoverinfo:'skip'});
      result.push({type:'scatter',mode:'lines',x,y:segment.map(row=>row.quantiles!.q50),name:'Median forecast',legendgroup:'median',showlegend:index===0,line:{width:1.5,color,dash:'dot'},hovertemplate:'Origin %{x}<br>Median $%{y:,.2f}<extra></extra>'});
    });
    observed.forEach((segment,index)=>result.push({type:'scatter',mode:'lines+markers',x:segment.map(row=>row.origin_date),y:segment.map(row=>row.observed_pnl),name:'Observed liquidation P&L',legendgroup:'observed',showlegend:index===0,line:{width:2,color:'#f4f4f5'},marker:{size:6,color:segment.map(row=>row.q05_breach?'#fb7185':'#f4f4f5')},hovertemplate:'Origin %{x}<br>Observed $%{y:,.2f}<extra></extra>'}));
    return result;
  },[rows,active]);
  const layout=useMemo<Partial<Layout>>(()=>({
    autosize:true,paper_bgcolor:'transparent',plot_bgcolor:'transparent',font:{family:'Arial, sans-serif',color:'#d4d4d8',size:12},
    margin:{l:68,r:20,t:16,b:68},hovermode:'x unified',uirevision:`mc-${active}-${rows.length}`,
    xaxis:{type:'date',title:{text:'Forecast origin',font:{size:11}},gridcolor:'#24262d',zeroline:false,color:'#a1a1aa',tickfont:{size:11},automargin:true},
    yaxis:{title:{text:'Strategy P&L ($)',font:{size:11}},gridcolor:'#24262d',zeroline:true,zerolinecolor:'#52525b',color:'#a1a1aa',tickfont:{size:11},automargin:true},
    legend:{orientation:'h',x:0,y:-.22,font:{size:10},itemclick:false,itemdoubleclick:false},
    hoverlabel:{bgcolor:'#18181b',bordercolor:'#3f3f46',font:{color:'#f4f4f5',size:12}},
  }),[rows.length,active]);
  return <Plot data={traces} layout={layout} config={{displaylogo:false,displayModeBar:false,responsive:true,scrollZoom:false,doubleClick:'reset'}} useResizeHandler style={{width:'100%',height:'100%'}} onError={onError}/>;
});
