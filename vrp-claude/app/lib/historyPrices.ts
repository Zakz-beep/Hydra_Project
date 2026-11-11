import type {HistoryAnalysis, HistorySession} from './marketdataHistory';
import type {HistoryBar, PriceCoverage} from './alpacaHistory';

export const PRICE_INTERVALS = {'1m':'1Min','5m':'5Min','15m':'15Min','1h':'1Hour'} as const;
export type PriceInterval = keyof typeof PRICE_INTERVALS | '1D' | '1W' | '1M';
export type DisplayZone = 'ET' | 'UTC' | 'WIB';
export interface PriceBar {time:number; date:string; open:number; high:number; low:number; close:number; volume:number|null; captured_at:string; partial?:boolean; end_date?:string}
export interface UnderlyingPrices {
  parameters:{ticker:string; start:string; end:string; interval:string; stock_feed:'iex'|'sip'};
  bars:(HistoryBar & {date:string;partial?:boolean})[]; feed:'iex'|'sip'; captured_at:string;
  cache_hit:boolean; warnings:string[]; session_calendar:HistorySession[]; coverage:PriceCoverage;
  quality:{rejected_rows:number; duplicate_rows:number; outside_regular_session:number}; basis:string;
}
export const intraday = (interval:PriceInterval):interval is keyof typeof PRICE_INTERVALS => interval in PRICE_INTERVALS;
export const dayTime = (day:string) => Date.parse(`${day}T00:00:00Z`)/1000;
function period(day:string, interval:PriceInterval) {
  if(interval==='1M') return day.slice(0,7);
  if(interval!=='1W') return day;
  const d=new Date(dayTime(day)*1000); d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7); return d.toISOString().slice(0,10);
}
export function dailyPrices(analysis:HistoryAnalysis, interval:PriceInterval, start:string, end:string):PriceBar[] {
  const sessions=(analysis.session_calendar||[]).filter(s=>s.date>=start&&s.date<=end);
  const source=new Map((analysis.price_bars||[]).map(b=>[b.date,b]));
  const groups=new Map<string,HistorySession[]>();
  for(const s of sessions) {const key=period(s.date,interval); groups.set(key,[...(groups.get(key)||[]),s]);}
  return Array.from(groups.values()).flatMap(group=>{
    const rows=group.flatMap(s=>source.has(s.date)?[source.get(s.date)!]:[]);
    if(!rows.length) return [];
    const first=group[0], last=group.at(-1)!;
    const partial=rows.length!==group.length || (interval!=='1D' &&
      (period(first.previous_session,interval)===period(first.date,interval) || !!last.next_session&&period(last.next_session,interval)===period(last.date,interval)));
    return [{time:dayTime(first.date),date:first.date,end_date:last.date,open:rows[0].o,high:Math.max(...rows.map(r=>r.h)),
      low:Math.min(...rows.map(r=>r.l)),close:rows.at(-1)!.c,volume:rows.every(r=>r.v!==null)?rows.reduce((n,r)=>n+r.v!,0):null,
      captured_at:rows.map(r=>r.captured_at).sort().at(-1)!,partial}];
  });
}
export function levelDate(bar:PriceBar, interval:PriceInterval, sessions:HistorySession[]) {
  return intraday(interval)?sessions.find(s=>s.date===bar.date)?.previous_session||null:bar.end_date||bar.date;
}
export function priceSlots(bars:PriceBar[], interval:PriceInterval, sessions:HistorySession[], start:string, end:string) {
  const observed=new Map(bars.map(b=>[b.time,b]));
  if(intraday(interval)) {
    const seconds={'1m':60,'5m':300,'15m':900,'1h':3600}[interval];
    return sessions.filter(s=>s.date>=start&&s.date<=end).flatMap(s=>{
      const rows=[];for(let t=s.open_at;t<s.close_at;t+=seconds) rows.push({time:t,bar:observed.get(t)||null});return rows;
    });
  }
  const keys=Array.from(new Set(sessions.filter(s=>s.date>=start&&s.date<=end).map(s=>period(s.date,interval))));
  return keys.map(key=>{const s=sessions.find(s=>s.date>=start&&s.date<=end&&period(s.date,interval)===key)!;const t=dayTime(s.date);return {time:t,bar:observed.get(t)||null};});
}
export function sma(slots:{time:number;bar:PriceBar|null}[], length:number) {
  let values:number[]=[];
  return slots.map(s=>{
    if(!s.bar||s.bar.partial) values=[];else {values.push(s.bar.close);if(values.length>length)values.shift();}
    return {time:s.time,value:values.length===length?values.reduce((a,b)=>a+b,0)/length:null};
  });
}
export function formatPriceTime(time:number, zone:DisplayZone, daily=false) {
  if(daily) return new Date(time*1000).toISOString().slice(0,10);
  return new Intl.DateTimeFormat('en-GB',{timeZone:{ET:'America/New_York',UTC:'UTC',WIB:'Asia/Jakarta'}[zone],
    month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(time*1000));
}
export function priceCsv(bars:PriceBar[], ticker:string, interval:PriceInterval, feed:string, sessions:HistorySession[]) {
  const escape=(v:unknown)=>`"${String(v??'').replace(/"/g,'""')}"`;
  const rows:unknown[][]=[['ticker','source','feed','interval','timestamp_utc','session','open','high','low','close','volume','captured_at','level_reference_date','partial','period_end']];
  for(const b of bars) rows.push([ticker,intraday(interval)?'alpaca':'marketdata-eod',feed,interval,new Date(b.time*1000).toISOString(),b.date,
    b.open,b.high,b.low,b.close,b.volume,b.captured_at,levelDate(b,interval,sessions),!!b.partial,b.end_date||b.date]);
  return rows.map(row=>row.map(escape).join(',')).join('\r\n');
}
