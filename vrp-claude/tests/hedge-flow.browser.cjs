// Isolated provider fixtures only; no simulated values enter production APIs.
const {chromium}=require('playwright'), assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path');
const out=path.resolve(__dirname,'../../.ua/hedge-flow');fs.mkdirSync(out,{recursive:true});
let capture=Date.now(), sources=[],posts=[], fail=false, slow=false;
const captures=new Map();
function snapshot(ticker){
 const stamp=new Date(capture).toISOString(), expiry='2026-10-16';
 const strikes=['call','put'].map(side=>({contract_symbol:`${ticker}261016${side==='call'?'C':'P'}00100000`,
  expiry,dte:14,strike:100,option_type:side,oi:1000,volume:null,iv:.3+(capture%1000)/10000,
  iv_source:'alpaca',quote_timestamp:stamp,delta:side==='call'?.5:-.5,gamma:.05,vega:7,
  theta:0,rho:0,vanna:0,charm:0,gex_spotgamma:0,gex_raw:0,vanna_exp:0,charm_exp:0,delta_exp:0,vega_exp:0}));
 const row={timestamp:stamp,ticker,spot:100+(capture%1000)/1000,data_source:'live',
  total_net_gex:0,total_gross_gex:0,total_net_vanna:0,total_net_charm:0,total_net_dai:0,total_net_vex:0,
  gamma_flip:null,signals:{},cache:{stale:false,age_seconds:0,ttl_seconds:180,refreshing:false},
  provenance:{provider:'alpaca',feed:'indicative',stock_feed:'iex',spot_timestamp:stamp,quote_newest:stamp,oi_dates:['2026-10-01']},
  by_expiry:{7:{dte_bucket:7,expiry_dates:[expiry],n_strikes:2,total_oi_calls:1000,total_oi_puts:1000,pcr_oi:1,
   net_gex_spotgamma:0,net_gex_raw:0,net_vanna:0,net_charm:0,strikes}}};
 captures.set(stamp,row);return row;
}
function flow(input){
 const current=captures.get(input.snapshot), base=captures.get(input.reference)||current;
 const live=input.mode==='live', reference=live?base:current;
 const greeks={delta:.5,gamma:.05,vega:7,theta_day:-.1,rho_per_rate_pp:.1,vanna:.01,charm_day:.001,speed:0,zomma:0,color_hour:0,volga:0};
 const contracts=current.by_expiry[7].strikes.map((row,i)=>({
  ...row,original_iv_pct:reference.by_expiry[7].strikes[i].iv*100,
  scenario_iv_pct:live?row.iv*100:(input.iv_overrides[row.contract_symbol]??row.iv*100+input.iv_change_pp),
  iv_override:false,dealer_delta_before_shares:-12500,dealer_delta_after_shares:-12600,hedge_shares:live&&current===base?0:100,
  before:greeks,after:{...greeks,delta:.51},reference_quote_timestamp:reference.timestamp}));
 const hedge=contracts.reduce((s,r)=>s+r.hedge_shares,0),wall={expiry:input.expiry==='all'?'2026-10-16':input.expiry,strike:100,hedge_shares:hedge,hedge_notional:hedge*100,gex_usd_per_1pct:-1000,contracts:2,oi:2000};
 return {ticker:input.ticker,snapshot_timestamp:current.timestamp,spot:reference.spot,scenario_spot:current.spot,
  mode:input.mode,reference_timestamp:reference.timestamp,reference_contracts:2,added_contracts:0,spot_timestamp:current.timestamp,
  expiry:input.expiry,profile:input.profile,participation:input.participation,
  spot_move_pct:live?(current.spot/reference.spot-1)*100:input.spot_move_pct,
  iv_change_pp:live?contracts[0].scenario_iv_pct-contracts[0].original_iv_pct:input.iv_change_pp,hours:live?(Date.parse(current.timestamp)-Date.parse(reference.timestamp))/3600000:input.hours,
  dealer_delta_before_shares:-25000,dealer_delta_after_shares:-25000-hedge,hedge_shares:hedge,hedge_notional:hedge*100,
  attribution_hedge_shares:{spot:hedge,iv:0,time:0},exposure:{dex_shares:-25000-hedge},
  liquidity:{reference_shares:null,source:'unavailable',stock_feed:'iex',reference_date:null,pressure_pct_of_reference:null,abs_pressure_pct_of_reference:null},
  walls:[wall],peak_wall:wall,contracts,expiry_calendar:[],by_expiry:[],eligible_contracts:2,excluded:{},quote_newest:current.timestamp,oi_dates:['2026-10-01'],basis:'Fixture assumed rehedge.'};
}
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(30000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/greeks**',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.pathname==='/api/greeks'){
   sources.push({ticker:url.searchParams.get('ticker'),force:url.searchParams.get('force')});
   if(fail)return route.fulfill({status:503,json:{detail:'Fixture source unavailable'}});
   capture=Date.now();return route.fulfill({json:snapshot(url.searchParams.get('ticker'))});
  }
  if(url.pathname==='/api/greeks/hedge-flow'){
   const input=request.postDataJSON();posts.push(input);
   if(slow)await new Promise(r=>setTimeout(r,1000));
   return route.fulfill({json:flow(input)}).catch(()=>{});
  }
  return route.fulfill({json:{}});
 });
 await page.goto('http://localhost:3000/?view=gex&ticker=SPY');
 await page.getByRole('tab',{name:'Hedge flow',exact:true}).click();
 await page.getByRole('columnheader',{name:'Latest native IV · Δ pp',exact:true}).waitFor();
 assert.equal(posts.at(-1).mode,'live');assert.equal(posts.at(-1).hours,0);assert.equal(posts.at(-1).spot_move_pct,0);assert.deepEqual(posts.at(-1).iv_overrides,{});
 assert.ok(sources.some(r=>r.force==='true'));
 assert.equal(await page.getByRole('spinbutton',{name:/Scenario IV percent/}).count(),0);
 // The scheduler must bypass the 180-second compute cache during monitoring.
 const count=sources.length;
 await page.waitForRequest(r=>new URL(r.url()).pathname==='/api/greeks'&&r.url().includes('force=true'),{timeout:20000});
 await page.waitForTimeout(800);assert.ok(sources.length>count);
 await page.getByRole('button',{name:'Pause updates',exact:true}).click();
 assert.ok(posts.some(r=>r.reference));
 const paused=sources.length;await page.waitForTimeout(15500);assert.equal(sources.length,paused);
 const previous=posts.length;
 await page.getByRole('button',{name:'Reset reference',exact:true}).click();
 await page.waitForTimeout(600);assert.ok(posts.length>previous);assert.equal(posts.at(-1).reference,undefined);
 await page.getByRole('button',{name:'View',exact:true}).first().click();
 await page.getByText(/Reference quote/).waitFor();
 fail=true;await page.getByRole('button',{name:'Refresh now',exact:true}).click();
 await page.getByText('Waiting / last result stale',{exact:true}).waitFor();
 assert.equal(await page.getByRole('columnheader',{name:'Latest native IV · Δ pp',exact:true}).count(),1);
 fail=false;await page.getByRole('button',{name:'Refresh now',exact:true}).click();await page.waitForTimeout(700);
  const scenarioResponse = page.waitForResponse(r=>r.url().endsWith('/hedge-flow')&&r.request().postDataJSON()?.mode==='scenario');
  await page.getByRole('button',{name:'Manual scenario',exact:true}).click();
  await scenarioResponse;
 await page.getByRole('spinbutton',{name:/Scenario IV percent/}).first().waitFor();
 assert.equal(posts.at(-1).mode,'scenario');assert.equal(posts.at(-1).spot_move_pct,1);
 await page.getByRole('spinbutton',{name:/Scenario IV percent/}).first().fill('45');await page.waitForTimeout(650);
 assert.equal(Object.values(posts.at(-1).iv_overrides)[0],45);
 slow=true;await page.getByRole('button',{name:'Automatic / live',exact:true}).click();
 await page.waitForTimeout(350);
  await page.getByRole('button',{name:'QQQ',exact:true}).click();
  await page.getByRole('tab',{name:'Hedge flow',exact:true}).click();
 await page.getByRole('columnheader',{name:'Latest native IV · Δ pp',exact:true}).waitFor();
 await page.waitForTimeout(1500);assert.equal(posts.at(-1).ticker,'QQQ');assert.equal(posts.at(-1).reference,undefined);
 assert.equal(await page.getByText(/SPY261016/).count(),0);
 slow=false;
 for(const width of [390,768,1440]){
  await page.setViewportSize({width,height:1000});await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`overflow ${width}`);
  await page.getByRole('region',{name:'Dealer hedge-flow monitor'}).screenshot({path:path.join(out,`monitor-${width}.png`)});
 }
 assert.deepEqual(errors,[]);await browser.close();console.log('Hedge flow browser: native IV, forced polling, pause/reset, stale retention, manual edits, cancellation/ticker and responsive layout passed.');
})().catch(e=>{console.error(e);process.exit(1)});
