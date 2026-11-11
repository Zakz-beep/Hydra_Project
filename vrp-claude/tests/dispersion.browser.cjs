const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const out=path.resolve(__dirname,'../../.ua/dispersion');fs.mkdirSync(out,{recursive:true});
const capture='2026-09-14T15:00:00Z',expiry='2026-09-28';
function candidate(ticker,iv,rv,weight,eligible=true) {
 const leg=type=>({contract_symbol:ticker+'260928'+(type==='call'?'C':'P')+'00100000',strike:100,expiry,type,
  iv,iv_source:'alpaca',bid:2,ask:2.2,spread_pct:9.5,oi:200,oi_date:'2026-09-11',volume:null,
  quote_timestamp:capture,quote_age_minutes:5});
 return {ticker,name:ticker+' Company',weight,is_holding:weight!=null,spot:100,expiry,dte:14,atm_iv:iv,
  rv,rv_samples:20,price_asof:'2026-09-11',iv_rv_gap:iv!=null&&rv!=null?iv-rv:null,beta:.9,correlation:ticker==='AAPL'?-.6:.7,
  paired_samples:20,spread_pct:iv==null?null:9.5,min_oi:iv==null?null:200,eligible,reasons:eligible?[]:['Exact ETF expiry has no eligible native-IV chain.'],errors:[],
  call:iv==null?null:leg('call'),put:iv==null?null:leg('put'),
  cache:{prices:{stale:false,captured_at:capture},options:{stale:false,captured_at:capture}},
  smile_points:iv==null?[]:[90,95,100,105,110].flatMap(strike=>['call','put'].map(type=>({strike,market_iv:iv+Math.abs(strike-100)/10,type,oi:200,quote_timestamp:capture}))),
  provenance:{provider:'alpaca',feed:'indicative',stock_feed:'iex',retrieved_at:capture,spot_timestamp:capture,
   spot_basis:'latestTrade',oi_dates:['2026-09-11'],quote_oldest:capture,quote_newest:capture,warnings:[],eligible_contracts:10,excluded:{},pagination_complete:true}};
}
function fixture(input) {
 const {refresh,...scope}=input,benchmark=candidate(scope.etf,22,20,null);
 const candidates=[candidate('AAPL',18,26,.2),candidate('MSFT',36,20,.1),candidate('NVDA',null,null,null,false)];
 const tickers=[scope.etf,...candidates.map(r=>r.ticker)];
 return {version:2,timestamp:capture,scope:{...scope,holdings_hash:'fixture'},expiry,benchmark,candidates,
  holdings:{rows:[{symbol:'AAPL',name:'Apple',weight:.2},{symbol:'MSFT',name:'Microsoft',weight:.1}],coverage:.3,
   holdings_asof:null,retrieved_at:capture,source:'Yahoo Finance fund top holdings',scope_hash:'fixture',cache:{stale:false,error:null}},
  rankings:{iv_below_rv:['AAPL'],iv_above_rv:['MSFT']},session:{regular_session:true,reference_session:'2026-09-11',session_open:capture,session_close:capture},
  summary:{selected_basket_iv:24,iv_weight_coverage:.3,eligible_candidates:2,candidate_count:3,
   selected_basket_realized_correlation:-.25,implied_correlation:null,signal:null,trade_blueprint:null,
   unavailable_reason:'Top holdings are a partial ETF basket. Whole-ETF implied correlation, automatic signals and trade blueprints are unavailable.'},
  correlation_matrix:{tickers,values:tickers.map((_,i)=>tickers.map((_,j)=>i===j?1:i===3||j===3?null:-.6)),
   samples:tickers.map((_,i)=>tickers.map((_,j)=>i===3||j===3?0:20))},
  provider:{provider:'alpaca',feed:'indicative',stock_feed:'iex',credentials_configured:true},stale:false,quality:'partial_basket',errors:[]};
}
let posts=[],scans=0,smiles=0,slow=false,fail=false,smileFail=false;
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);
 await page.route('**/api/dispersion/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname.endsWith('/analysis')){
   const input=route.request().postDataJSON();posts.push(input);
   if(slow)await new Promise(r=>setTimeout(r,1300));
   if(fail)return route.fulfill({status:503,json:{detail:'Alpaca 403 entitlement; original feed retained.'}});
   return route.fulfill({json:fixture(input)});
  }
  if(url.pathname.endsWith('/scan')){scans++;return route.fulfill({json:{timestamp:capture,dte:14,window_days:20,scan_results:[
   {index:'SPY',error:null,coverage:.3,summary:fixture(posts.at(-1)).summary,benchmark:candidate('SPY',22,20,null),description:'Partial basket',errors:[]},
   {index:'QQQ',error:null,coverage:.25,summary:fixture(posts.at(-1)).summary,benchmark:candidate('QQQ',25,24,null),description:'Partial basket',errors:[]},
   {index:'IWM',error:'ETF source unavailable',summary:null}
  ]}});}
  if(url.pathname.endsWith('/svi')){
   smiles++;if(smileFail)return route.fulfill({status:409,json:{detail:'Option capture changed. Run analysis again before loading this smile.'}});
   const row=candidate(url.searchParams.get('ticker'),25,20,null);
   assert.equal(url.searchParams.get('capture'),capture);assert.equal(url.searchParams.get('expiry'),expiry);
   return route.fulfill({json:{version:2,ticker:row.ticker,timestamp:capture,spot:100,expiry,dte:14,T:14/365,
    params:null,rmse:null,fit_quality:'INSUFFICIENT_DATA',butterfly_check:null,market_points:row.smile_points,
    curve_points:[],provenance:row.provenance,assumptions:'Zero carry, finite-grid butterfly check only.'}});
  }
  throw new Error('Unexpected endpoint '+url.pathname);
 });
 try{
  await page.goto('http://127.0.0.1:3000/?view=disp&ticker=SPY');
  const panel=page.getByLabel('Dispersion workspace');await panel.waitFor();
  assert.equal(posts.length,0);
  await panel.getByLabel('Dispersion watchlist').fill('NVDA, AAPL');assert.equal(posts.length,0);
  await panel.getByRole('button',{name:'Run analysis',exact:true}).click();
  await panel.getByText('Partial basket research',{exact:true}).waitFor();
  assert.equal(posts.length,1);assert.equal(posts[0].target_dte,14);assert.equal(posts[0].refresh,false);
  for(const tab of ['Holdings','Charts','Scanner','Overview'])await panel.getByRole('button',{name:tab,exact:true}).click();
  assert.equal(posts.length,1);assert.equal(scans,0);assert.equal(smiles,0);
  await panel.getByRole('button',{name:'Scanner',exact:true}).click();
  const table=panel.getByRole('table',{name:'Stock candidates'});
  assert.ok((await table.innerText()).includes('—'));
  await panel.getByRole('button',{name:'View AAPL details'}).click();
  await panel.getByLabel('Stock detail').getByText(/AAPL260928C/).waitFor();
  assert.ok((await panel.getByLabel('Stock detail').innerText()).includes('-0.600'));
  await panel.getByLabel('Candidate filter').selectOption('excluded');
  assert.equal(await table.locator('tbody tr').count(),1);
  await panel.getByLabel('Candidate filter').selectOption('all');
  await panel.getByLabel('Search candidates').fill('MSFT');assert.equal(await table.locator('tbody tr').count(),1);
  await panel.getByLabel('Search candidates').fill('');await panel.getByLabel('Sort candidates').selectOption('ticker');
  await panel.getByRole('button',{name:'Toggle sort direction'}).click();
  await panel.getByRole('button',{name:'Charts',exact:true}).click();
  const matrix=panel.getByRole('table',{name:'Correlation matrix'});
  assert.ok((await matrix.innerText()).includes('-0.60'));assert.ok((await matrix.innerText()).includes('—'));
  await panel.getByRole('button',{name:'Smile',exact:true}).click();assert.equal(smiles,0);
  await panel.getByRole('button',{name:'Load smile',exact:true}).click();
  await panel.getByText(/SVI fit unavailable/).waitFor();assert.equal(smiles,1);
  smileFail=true;await panel.getByRole('button',{name:'Load smile',exact:true}).click();
  await panel.getByText(/Option capture changed/).waitFor();smileFail=false;
  await panel.getByRole('button',{name:'ETF scan',exact:true}).click();assert.equal(scans,0);
  await panel.getByRole('button',{name:'Scan three ETFs',exact:true}).click();await panel.getByText('ETF source unavailable',{exact:true}).waitFor();assert.equal(scans,1);
  await panel.getByRole('button',{name:'Overview',exact:true}).click();
  const download=page.waitForEvent('download');await panel.getByRole('button',{name:'Export CSV'}).click();
  const csv=await download;assert.match(csv.suggestedFilename(),/SPY-dispersion.csv/);
  assert.match(fs.readFileSync(await csv.path(),'utf8'),/option_capture/);
  await panel.getByLabel('Target DTE').selectOption('30');await panel.getByText(/Inputs changed/).waitFor();assert.equal(posts.length,1);
  await panel.getByLabel('Minimum OI').fill('200');await panel.getByLabel('Maximum spread percent').fill('15');
  await panel.getByRole('button',{name:'Run analysis',exact:true}).click();await panel.getByText('Partial basket research',{exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('[aria-label="Dispersion workspace"]').innerText.includes('Loading analysis'));
  assert.equal(posts.at(-1).min_oi,200);assert.equal(posts.at(-1).max_spread_pct,15);
  fail=true;await panel.getByRole('button',{name:'Refresh source',exact:true}).click();
  await panel.getByText(/Alpaca 403 entitlement/).waitFor();assert.ok(await panel.getByText('Partial basket research',{exact:true}).isVisible());assert.equal(posts.at(-1).refresh,true);fail=false;
  slow=true;await panel.getByRole('button',{name:'Refresh source',exact:true}).click();await panel.getByRole('button',{name:'Cancel',exact:true}).click();
  await panel.getByText(/Request cancelled/).waitFor();await page.waitForTimeout(1500);
  await panel.getByRole('button',{name:'Refresh source',exact:true}).click();
  await panel.getByLabel('Dispersion ETF').selectOption('QQQ');
  await panel.getByText(/Inputs changed/).waitFor();await page.waitForTimeout(1500);
  assert.ok((await panel.innerText()).includes('masih untuk SPY'));
  slow=false;await panel.getByRole('button',{name:'Run analysis',exact:true}).click();
  await panel.getByText('QQQ ATM IV',{exact:true}).waitFor();
  for(const width of [1440,768,390]){
   await page.setViewportSize({width,height:1000});
   for(const tab of ['Overview','Scanner','Charts','Holdings','Smile','ETF scan']){
    await panel.getByRole('button',{name:tab,exact:true}).click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no page overflow '+width+' '+tab);
   }
   await panel.getByRole('button',{name:'Scanner',exact:true}).click();
   await page.screenshot({path:path.join(out,'scanner-'+width+'.png'),fullPage:true});
  }
  await page.reload();await panel.waitFor();assert.equal(await panel.getByLabel('Dispersion watchlist').inputValue(),'NVDA, AAPL');
  assert.deepEqual(errors,[]);
  console.log('PASS explicit load, shared tabs, rankings/detail, filters/sort, negative/missing chart, exact smile capture, scan errors, CSV, stale scope, failed refresh, cancel/input race, watchlist persistence and 390–1440px');
 }catch(e){console.log('Runtime errors:',errors);console.log((await page.locator('body').innerText()).slice(-5000));await page.screenshot({path:path.join(out,'failure.png'),fullPage:true});throw e;}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
