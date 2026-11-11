const { chromium } = require('playwright');
const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const output = path.resolve(__dirname, '../../.ua/options-map'); fs.mkdirSync(output, {recursive:true});
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'}); const page=await browser.newPage({viewport:{width:1440,height:1000}}); page.setDefaultTimeout(30000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));const requests=[];let slow=false;let spot=99;
 const now=()=>Date.now()/1000;
 function capture(ticker,scope,t=now()) { const expiry=scope==='all'?'2026-09-25':scope==='0dte'?'2026-09-20':scope;return {ticker,scope,source:'alpaca:indicative:iex:v1',timestamp:new Date(t*1000).toISOString(),capture_time:t,recorded_at:t,spot,expiries:[expiry],available_expiries:['2026-09-25','2026-10-02'],contracts:24,call_wall:100,put_wall:95,gamma_flip:98,key_gamma:100,max_pain:scope==='all'?null:100,cache:{stale:false},provenance:{provider:'alpaca',feed:'indicative',stock_feed:'iex',quote_newest:new Date(t*1000).toISOString(),spot_timestamp:new Date(t*1000).toISOString(),oi_dates:['2026-09-18']},metrics:{net_gex:1000000,gross_gex:3000000,zero_dte_share_pct:20,pcr_oi:1.2,atm_iv_pct:25,atm_strike:100,reference_expiry:expiry,skew_25d_pp:3,nearest_wall_pct:1},profile:Array.from({length:21},(_,i)=>({strike:90+i,call:(i+1)*10000,put:-(21-i)*10000,net:(i-10)*20000}))}; }
 await page.route('**/api/chart-studio/bars?*',r=>{const t=Math.floor(now()/3600)*3600;return r.fulfill({json:{bars:Array.from({length:100},(_,i)=>({time:t-(99-i)*3600,open:98.5,high:100.5,low:98,close:99,volume:1000})),currency:'USD',timezone:'America/New_York',asOf:Date.now(),note:'Browser verification fixture'}})});
 await page.route('**/api/chart-studio/stream?*',r=>r.fulfill({contentType:'text/event-stream',body:'data: {"type":"status","status":"Connected"}\n\n'}));
 await page.route('**/api/greeks/options-map/**',async r=>{const u=new URL(r.request().url()),ticker=u.searchParams.get('ticker'),scope=u.searchParams.get('scope');requests.push({ticker,scope,method:r.request().method(),before:u.searchParams.get('before')});
  if(u.pathname.endsWith('capture')){if(slow)await new Promise(resolve=>setTimeout(resolve,2500));if(ticker==='BAD')return r.fulfill({status:422,json:{detail:'No eligible contracts'}});return r.fulfill({json:capture(ticker,scope)});}
  const before=Number(u.searchParams.get('before'))||now();return r.fulfill({json:{ticker,scope,source:'alpaca:indicative:iex:v1',captures:[capture(ticker,scope,before-86400),capture(ticker,scope,before-300),capture(ticker,scope,before-10)]}});
 });
 await page.addInitScript(()=>localStorage.setItem('vrp.chart-studio.v1',JSON.stringify({version:1,name:'Options Map verification',instrument:{provider:'alpaca',symbol:'SPY',name:'SPY',feed:'iex'},interval:'1h',drawings:{},studies:[],watchlist:[],light:false})));
 try{
 await page.clock.install(); await page.goto('http://127.0.0.1:3000/terminal',{waitUntil:'domcontentloaded'});await page.getByLabel('Toggle Options Map').click();const panel=page.getByRole('region',{name:'Options Map'});
 await panel.getByText('CURRENT CAPTURE',{exact:false}).waitFor();assert.equal(await panel.locator('.om-level-grid article').count(),4);assert.match(await panel.innerText(),/1M/);
 await page.screenshot({path:path.join(output,'levels.png')});
 await panel.getByLabel('Options Map expiry').selectOption('2026-09-25');await page.waitForResponse(r=>r.url().includes('scope=2026-09-25'));await panel.getByLabel('Options Map expiry').selectOption('all');
 await panel.getByRole('button',{name:'Heatmap',exact:true}).click();await panel.locator('canvas').waitFor();await page.screenshot({path:path.join(output,'heatmap.png')});await panel.getByLabel('Heatmap exposure').selectOption('put');await panel.getByLabel('Inspect gamma capture').fill('0');
 await panel.getByRole('button',{name:'Scanner',exact:true}).click();const count=requests.filter(r=>r.method==='POST').length;await panel.getByLabel('Scanner symbols').fill('SPY, BAD, QQQ');assert.equal(requests.filter(r=>r.method==='POST').length,count);await panel.getByRole('button',{name:'Run scan',exact:true}).click();await panel.getByText(/Finished 3 symbols/).waitFor();assert.equal(await panel.locator('tbody tr').count(),2);await panel.getByText('BAD: No eligible contracts',{exact:true}).waitFor();await page.screenshot({path:path.join(output,'scanner.png')});
 slow=true;await panel.getByLabel('Scanner symbols').fill('AAPL, NVDA, IWM');await panel.getByRole('button',{name:'Run scan',exact:true}).click();await panel.getByText(/Capturing AAPL/).waitFor();await panel.getByRole('button',{name:'Stop scan',exact:true}).click();await page.waitForTimeout(2800);assert.ok(!requests.some(r=>r.ticker==='IWM'));slow=false;
 await panel.getByRole('button',{name:'Alerts',exact:true}).click();const baseline=page.waitForResponse(r=>r.url().includes('options-map/capture'));await panel.getByLabel('In-app alerts').check();await baseline;await panel.getByRole('button',{name:'Capture now',exact:true}).waitFor();await panel.getByText(/Armed:/).waitFor();await page.waitForTimeout(100);spot=100.1;
 // Refresh automatically without replacing the alert baseline; fake only elapsed time, keeping the fixture fresh.
 await page.clock.fastForward(61000);await panel.getByText(/Observed price crossed Call wall/).waitFor();assert.ok(await panel.locator('.om-alert-list>div').count()>0);
 await panel.getByRole('button',{name:'Levels',exact:true}).click();const posts=requests.filter(r=>r.method==='POST').length;assert.ok(posts>0);
 await page.getByRole('button',{name:'Replay',exact:true}).click();await panel.getByText(/Replay: only captures/).waitFor();await panel.getByText(/ARCHIVED/).waitFor();assert.equal(requests.filter(r=>r.method==='POST').length,posts);assert.ok(requests.some(r=>r.before));assert.ok(await panel.getByLabel('In-app alerts').isDisabled());
 await panel.getByRole('button',{name:'Scanner',exact:true}).click();assert.ok(await panel.getByRole('button',{name:'Run scan',exact:true}).isDisabled());
 await page.getByRole('button',{name:'Replay',exact:true}).click();await panel.getByRole('button',{name:'Levels',exact:true}).click();
 await page.setViewportSize({width:390,height:900});await page.screenshot({path:path.join(output,'mobile.png')});const box=await panel.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=391);assert.deepEqual(errors,[]);
 console.log('PASS levels, expiry, sparse archive heatmap, explicit scanner/partial errors/cancel, alert crossing, replay cutoff and mobile bounds');
 }catch(e){console.log((await page.locator('body').innerText()).slice(-6000));await page.screenshot({path:path.join(output,'failure.png')});throw e;}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});



