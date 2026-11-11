'use client';
import { useEffect, useRef } from 'react';
import { ColorType, createChart, LineSeries, UTCTimestamp } from 'lightweight-charts';
import { comparePrices } from '../../lib/alpacaHistory';
const colors = ['#52d6b5', '#75aaff', '#efb761', '#d099eb', '#d4dce9'];
export default function AlpacaHistoryComparison({ data }: { data: ReturnType<typeof comparePrices> }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current || !data.series.length) return;
    const chart = createChart(host.current, { autoSize: true, layout: { background: { type: ColorType.Solid, color: '#0b1017' }, textColor: '#95a6bc', fontFamily: 'monospace', fontSize: 11 }, grid: { vertLines: { color: '#192231' }, horzLines: { color: '#192231' } }, timeScale: { timeVisible: true } });
    data.series.forEach((s, i) => {
      const line = chart.addSeries(LineSeries, { color: colors[i], title: s.symbol, lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 2, priceLineVisible: false, priceFormat: { type: 'percent' } });
      line.setData(s.points.map(p => ({ ...p, time: p.time as UTCTimestamp })));
    });
    chart.timeScale().fitContent(); return () => chart.remove();
  }, [data]);
  if (!data.series.length) return <p className="ah-message">No common bar timestamps across the selected series. Narrow the selection or change the timeframe; missing prices are not filled.</p>;
  return <div className="ah-comparison"><div className="ah-legend">{data.series.map((s, i) => <span key={s.symbol} style={{ color: colors[i] }}>{s.symbol}</span>)}</div><div ref={host} className="h-[330px]" role="img" aria-label="Historical price change comparison, observed points only" /><p className="ah-note">{data.observations} shared bar timestamps · baseline {new Date(data.baseline! * 1000).toLocaleString()} · close-to-baseline-close change (%). Points stay separate across gaps. Matching bar timestamps do not mean simultaneous underlying/option executions; this is price comparison, not strategy P&amp;L.</p></div>;
}
