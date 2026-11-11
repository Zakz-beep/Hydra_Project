const {test}=require('node:test');const assert=require('node:assert/strict');const ts=require('typescript'),fs=require('node:fs');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {advanceAlerts,alertEligibility,levelLines,sortScan,scanTickers}=require('../app/lib/chart-studio/optionsMap.ts');
const now=Date.now()/1000;
const capture=()=>({ticker:'SPY',timestamp:'capture',capture_time:now,source:'alpaca:indicative:iex:v1',scope:'all',spot:99,expiries:['2026-09-25'],contracts:20,cache:{stale:false},provenance:{quote_newest:new Date(now*1000).toISOString()},call_wall:100,put_wall:90,gamma_flip:null,key_gamma:105});
test('alerts baseline silently, then near/cross with cooldown',()=>{
 const c=capture();let r=advanceAlerts(null,c,{value:99,time:now},now,.25);assert.equal(r.events.length,0);
 r=advanceAlerts(r.state,c,{value:99.9,time:now+10},now+10,.25);assert.deepEqual(r.events.map(e=>e.kind),['near']);
 r=advanceAlerts(r.state,c,{value:100.1,time:now+20},now+20,.25);assert.deepEqual(r.events.map(e=>e.kind),['cross']);
 r=advanceAlerts(r.state,c,{value:99.9,time:now+30},now+30,.25);assert.equal(r.events.length,0);
});
test('moving walls are migration, scope changes and missing-price gaps reset',()=>{
 const c=capture();const r=advanceAlerts(null,c,{value:99,time:now},now,.25);
 assert.deepEqual(advanceAlerts(r.state,{...c,call_wall:98},{value:99,time:now+10},now+10,.25).events.map(e=>e.kind),['migration']);
 assert.equal(advanceAlerts(r.state,{...c,scope:'0dte'},{value:101,time:now+10},now+10,.25).events.length,0);
 assert.equal(advanceAlerts(r.state,{...c,capture_time:now+300},{value:101,time:now+300},now+300,.25).events.length,0);
});
test('stale observations pause alerts and replay hides current lines',()=>{
 assert.match(alertEligibility(capture(),{value:99,time:now-181},now),/fresh/);
 assert.match(alertEligibility({...capture(),cache:{stale:true}},{value:99,time:now},now),/stale/);
 assert.match(alertEligibility({...capture(),provenance:{}},{value:99,time:now},now),/options/);
 assert.deepEqual(levelLines(capture(),true),[]);assert.equal(levelLines(capture(),false).length,3);
});
test('scanner bounds/deduplicates symbols; null metrics sort last both directions',()=>{
 assert.deepEqual(scanTickers('spy, QQQ spy'),['SPY','QQQ']);assert.throws(()=>scanTickers('SPY ^SPX'));
 assert.throws(()=>scanTickers(Array.from({length:13},(_,i)=>'A'+i).join(',')));
 const rows=[{ticker:'SPY',metrics:{net_gex:null}},{ticker:'QQQ',metrics:{net_gex:3}},{ticker:'IWM',metrics:{net_gex:-2}}];
 assert.deepEqual(sortScan(rows,'net_gex',true).map(r=>r.ticker),['QQQ','IWM','SPY']);
 assert.deepEqual(sortScan(rows,'net_gex',false).map(r=>r.ticker),['IWM','QQQ','SPY']);
});
