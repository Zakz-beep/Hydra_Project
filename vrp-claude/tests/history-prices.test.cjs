const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file);
const {dailyPrices,dayTime,levelDate,priceSlots,sma,formatPriceTime,priceCsv}=require('../app/lib/historyPrices.ts');
const dates=['2026-09-04','2026-09-08','2026-09-09','2026-09-10','2026-09-11','2026-09-14'];
const sessions=dates.map((date,i)=>({date,previous_session:dates[i-1]||'2026-09-03',next_session:dates[i+1]||'2026-09-15',open_at:dayTime(date)+48600,close_at:dayTime(date)+72000}));
const analysis={session_calendar:sessions,price_bars:dates.filter(d=>d!=='2026-09-10').map((date,i)=>({date,o:100+i,h:110+i,l:90+i,c:101+i,v:i===2?null:10,captured_at:'capture-'+i}))};
test('weekly and monthly aggregation flags clipped/missing periods, holiday weeks and unknown volume',()=>{
 const weekly=dailyPrices(analysis,'1W',dates[0],dates.at(-1));assert.equal(weekly.length,3);assert.deepEqual(weekly.map(b=>b.partial),[true,true,true]);
 assert.equal(weekly[1].open,101);assert.equal(weekly[1].close,104);assert.equal(weekly[1].volume,null);assert.equal(weekly[1].end_date,'2026-09-11');
 const complete={...analysis,price_bars:[...analysis.price_bars,{date:'2026-09-10',o:103,h:113,l:93,c:104,v:10,captured_at:'capture'}]};
 assert.equal(dailyPrices(complete,'1W','2026-09-08','2026-09-11')[0].partial,false,'Labor Day Monday holiday is not a missing session');
 assert.equal(dailyPrices(complete,'1M',dates[0],dates.at(-1))[0].partial,true);
 const feb=Array.from({length:28},(_,i)=>`2026-02-${String(i+1).padStart(2,'0')}`).filter(date=>![0,6].includes(new Date(dayTime(date)*1000).getUTCDay())&&date!=='2026-02-16');
 const month={session_calendar:feb.map((date,i)=>({date,previous_session:feb[i-1]||'2026-01-30',next_session:feb[i+1]||'2026-03-02'})),price_bars:feb.map(date=>({...analysis.price_bars[0],date}))};
 assert.equal(dailyPrices(month,'1M','2026-02-01','2026-02-28')[0].partial,false);
 assert.equal(dailyPrices({...month,price_bars:month.price_bars.slice(1)},'1M','2026-02-01','2026-02-28')[0].partial,true);
});
test('missing sessions/intervals remain whitespace; SMA never crosses gaps or partial periods',()=>{
 const bars=dailyPrices(analysis,'1D',dates[0],dates.at(-1));const slots=priceSlots(bars,'1D',sessions,dates[0],dates.at(-1));assert.equal(slots.length,6);assert.equal(slots[3].bar,null);
 assert.deepEqual(sma(slots,2).map(s=>s.value),[null,101.5,102.5,null,null,104.5]);
 const session=sessions[0];const intraday=priceSlots([{...bars[0],time:session.open_at}],'5m',[session],session.date,session.date);assert.equal(intraday.length,78);assert.equal(intraday[1].bar,null);
 assert.equal(sma([{time:1,bar:{...bars[0],partial:true}}],1)[0].value,null);
});
test('exact previous session only, no same-day EOD; timezone formatting preserves timestamps and CSV provenance',()=>{
 const bar={time:sessions[1].open_at,date:dates[1],open:100,high:110,low:90,close:105,volume:null,captured_at:'2026-09-15T00:00:00Z'};
 assert.equal(levelDate(bar,'5m',sessions),'2026-09-04');assert.equal(levelDate(bar,'1D',sessions),'2026-09-08');assert.equal(levelDate(bar,'5m',[]),null);
 assert.match(formatPriceTime(bar.time,'ET'),/09:30/);assert.match(formatPriceTime(bar.time,'UTC'),/13:30/);assert.match(formatPriceTime(bar.time,'WIB'),/20:30/);
 assert.equal(formatPriceTime(dayTime(dates[1]),'ET',true),dates[1]);
 const csv=priceCsv([bar],'SPY','5m','sip',sessions);assert.match(csv,/"alpaca","sip","5m"/);assert.match(csv,/2026-09-08T13:30:00.000Z/);assert.match(csv,/"2026-09-04"/);assert.match(csv,/captured_at/);assert.equal(bar.time,sessions[1].open_at);
});
