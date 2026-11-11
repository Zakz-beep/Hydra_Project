const {test}=require('node:test');const assert=require('node:assert/strict');const ts=require('typescript'),fs=require('node:fs');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {comparePrices,priceSummary,historyCsv,dateOffset}=require('../app/lib/alpacaHistory.ts');
const bar=(time,close)=>({time,open:10,high:Math.max(12,close),low:5,close,volume:0,vwap:null,trades:null});
test('comparison uses common observed timestamps and never fills gaps',()=>{
 const a={symbol:'A',bars:[bar(1,10),bar(2,20),bar(4,30)]},b={symbol:'B',bars:[bar(2,4),bar(3,6),bar(4,8)]};
 const r=comparePrices([a,b]);assert.equal(r.baseline,2);assert.deepEqual(r.series[0].points,[{time:2,value:0},{time:4,value:50}]);assert.equal(r.series[1].points[1].value,100);
 assert.equal(comparePrices([a,b],1).series.length,0);assert.equal(comparePrices([a,b],3).observations,1);assert.equal(comparePrices([a,{symbol:'X',bars:[]}]).series.length,0);
});
test('price summary is premium change and preserves absent bars/zero volume',()=>{
 assert.equal(priceSummary([]),null);const r=priceSummary([bar(1,11),bar(2,15)]);assert.equal(r.change,50);assert.equal(r.volume,0);assert.equal(r.low,5);
 assert.equal(dateOffset('2026-03-09',-2),'2026-03-07');
});
test('CSV keeps native fields, quote absence, stock feed and capture timestamp',()=>{
 const csv=historyCsv({parameters:{interval:'1Day'},captured_at:'2026-09-22',series:[{symbol:'SPY260918C00765000',bars:[bar(1780000000,11)]}],underlying:{symbol:'SPY',feed:'iex',bars:[bar(1780000000,765)]}});
 assert.match(csv,/alpaca-historical-bars/);assert.match(csv,/alpaca-iex/);assert.match(csv,/"0","","","2026-09-22"/);assert.ok(!csv.includes('greeks'));
});
