const {test}=require('node:test'),assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {normalizedInput,scopeKey,analysisCSV,fetchAnalysis,fmt}=require('../app/lib/dispersion.ts');
const input={etf:'SPY',target_dte:14,lookback:20,watchlist:[' aapl ','BRK.B','AAPL'],min_oi:100,max_spread_pct:20};
test('canonical scope ignores response metadata and watchlist ordering; validates controls',()=>{
 assert.deepEqual(normalizedInput(input).watchlist,['AAPL','BRK-B']);
 assert.equal(scopeKey(input),scopeKey({...input,watchlist:['BRK-B','AAPL'],holdings_hash:'capture'}));
 assert.throws(()=>normalizedInput({...input,min_oi:NaN}),/Periksa/);
 assert.throws(()=>normalizedInput({...input,watchlist:['^GSPC']}),/Watchlist/);
 assert.equal(fmt(null),'—');assert.equal(fmt(-.4),'-0.40');
});
test('CSV preserves nulls, negative values, captures, feeds and rejected reasons',()=>{
 const row={ticker:'AAPL',cache:{prices:{captured_at:'price capture'}},provenance:{retrieved_at:'option capture',spot_timestamp:'spot'},
  call:null,put:null,reasons:['=danger,"quote"'],rv:null,iv_rv_gap:-3,correlation:-.6,eligible:false};
 const data={benchmark:row,candidates:[],timestamp:'analysis',provider:{feed:'indicative',stock_feed:'iex'},
  holdings:{source:'actual top holdings',retrieved_at:'holdings capture',holdings_asof:null,coverage:.3},scope:input};
 const csv=analysisCSV(data);assert.match(csv,/option_capture/);assert.match(csv,/price capture/);
 assert.match(csv,/"-3"/);assert.match(csv,/"-0.6"/);assert.match(csv,/'=danger/);assert.match(csv,/"indicative"/);assert.doesNotMatch(csv,/NaN|undefined/);
});
test('POST has explicit refresh, canonical watchlist and cancellation signal; surfaces server errors',async()=>{
 const original=global.fetch,abort=new AbortController();let received;
 global.fetch=async(url,options)=>{received={url,options};return Response.json({version:2});};
 try{
  await fetchAnalysis(input,true,abort.signal);
  assert.equal(received.url,'/api/dispersion/analysis');assert.equal(received.options.signal,abort.signal);
  assert.equal(received.options.method,'POST');assert.equal(JSON.parse(received.options.body).refresh,true);
  assert.deepEqual(JSON.parse(received.options.body).watchlist,['AAPL','BRK-B']);
  global.fetch=async()=>Response.json({detail:'Alpaca 403 entitlement'},{status:503});
  await assert.rejects(fetchAnalysis(input,false,abort.signal),/Alpaca 403 entitlement/);
 }finally{global.fetch=original;}
});

test('dedicated proxy supports POST, longer analysis budget, upstream errors and abort',async()=>{
 const proxy=require('../app/api/dispersion/[...path]/route.ts');
 const original=global.fetch,timeout=AbortSignal.timeout;let captured;
 const controller=new AbortController(),req={method:'POST',signal:controller.signal,nextUrl:{search:''},text:async()=>JSON.stringify(input)};
 try{
  AbortSignal.timeout=(ms)=>{assert.ok(ms>120000);return timeout(ms);};
  global.fetch=async(url,options)=>{captured={url,options};return Response.json({detail:'Fixture validation'},{status:422});};
  const res=await proxy.POST(req,{params:{path:['analysis']}});
  assert.equal(res.status,422);assert.equal(captured.options.method,'POST');assert.match(captured.url,/:8009\/api\/dispersion\/analysis$/);
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.equal((await proxy.GET(req,{params:{path:['not-an-api']}})).status,404);
  controller.abort();global.fetch=async()=>{throw new Error('aborted');};
  assert.equal((await proxy.POST(req,{params:{path:['analysis']}})).status,499);
 }finally{global.fetch=original;AbortSignal.timeout=timeout;}
});

test('rewrites cannot bypass the dynamic Dispersion proxy',async()=>{
 const config=require('../next.config.js'),{pathToRegexp}=require('next/dist/compiled/path-to-regexp');
 const rewrites=await config.rewrites();
 for(const pathname of ['/api/dispersion/analysis','/api/dispersion/svi','/api/dispersion/scan']){
  assert.ok(rewrites.every(r=>!pathToRegexp(r.source).test(pathname)),pathname);
 }
 assert.ok(rewrites.some(r=>pathToRegexp(r.source).test('/api/risk/example')));
});
