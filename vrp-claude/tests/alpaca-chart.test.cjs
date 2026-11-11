const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript'), fs = require('node:fs');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f);
process.env.APCA_API_KEY_ID = 'test-key'; process.env.APCA_API_SECRET_KEY = 'test-secret'; process.env.ALPACA_ACCOUNT_ENV = 'paper';
const { getAlpacaBars, alpacaQuote, alpacaTrade } = require('../app/lib/chart-studio/alpaca.ts');
const { keyOf, instrumentFromKey, marketQuery } = require('../app/lib/chart-studio/types.ts');
const { parseMarket } = require('../app/lib/chart-studio/providers.ts');
const row = (t, v = 10) => ({ t, o: 10, h: 12, l: 9, c: 11, v, vw: 10.5, n: 3 });

test('Alpaca feed identity survives persistence/compare and rejects invalid inputs', () => {
  const i = { provider: 'alpaca', symbol: 'BRK.B', name: 'BRK.B', feed: 'overnight' };
  assert.deepEqual(instrumentFromKey(keyOf(i)), i);
  assert.equal(parseMarket(marketQuery(i, '4h')).instrument.feed, 'overnight');
  assert.notEqual(keyOf(i), keyOf({ ...i, feed: 'iex' }));
  assert.equal(instrumentFromKey('hyperliquid:xyz:TSLA').symbol, 'xyz:TSLA');
  assert.throws(() => parseMarket(new URLSearchParams('provider=alpaca&symbol=SPY&feed=opra')), /Invalid/);
  assert.throws(() => parseMarket(new URLSearchParams('provider=alpaca&symbol=BTC/USD')), /Invalid/);
});

test('overnight historical bars use delayed BOATS, follow pages, and keep indicative quotes separate', async () => {
  const original = global.fetch; const env = [process.env.APCA_API_KEY_ID, process.env.APCA_API_SECRET_KEY];
  process.env.APCA_API_KEY_ID = 'test'; process.env.APCA_API_SECRET_KEY = 'fake';
  const calls = [];
  global.fetch = async (url, options) => {
    const u = new URL(url); calls.push(u);
    assert.equal(options.redirect, 'error');
    if (u.pathname.endsWith('/snapshot')) return Response.json({ latestQuote: { bp: 10, ap: 11, bs: 2, as: 4, t: '2026-09-01T01:00Z' }, latestTrade: { p: 99, s: 3, t: '2026-09-01T00:45Z' } });
    return Response.json({ bars: { SPY: u.searchParams.has('page_token') ? [row('2026-09-01T00:00Z')] : [row('2026-09-01T01:00Z')] }, next_page_token: u.searchParams.has('page_token') ? null : 'page2' });
  };
  try {
    const data = await getAlpacaBars({ provider: 'alpaca', symbol: 'SPY', feed: 'overnight' }, '4h');
    assert.equal(calls[0].searchParams.get('feed'), 'boats');
    assert.equal(calls[0].searchParams.get('timeframe'), '4Hour');
    assert.equal(calls[0].searchParams.get('adjustment'), 'raw');
    assert.ok(Date.now() - Date.parse(calls[0].searchParams.get('end')) >= 16 * 60000);
    assert.equal(calls[1].searchParams.get('page_token'), 'page2');
    assert.equal(calls[2].searchParams.get('feed'), 'overnight');
    assert.equal(data.bars.length, 2); assert.ok(data.bars[0].time < data.bars[1].time);
    assert.equal(data.bars[1].close, 11); assert.equal(data.stock.trade.price, 99);
    assert.equal(data.bars[0].vwap, 10.5); assert.equal(data.bars[0].trades, 3);
    assert.match(data.note, /indicative/);
  } finally { global.fetch = original; env.forEach((v, i) => { const k = ['APCA_API_KEY_ID', 'APCA_API_SECRET_KEY'][i]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }); }
});

test('feed rejection never falls back or reflects response secrets', async () => {
  const original = global.fetch; let count = 0;
  global.fetch = async () => { count++; return new Response('secret-provider-message', { status: 403 }); };
  try {
    await assert.rejects(getAlpacaBars({ provider: 'alpaca', symbol: 'SPY', feed: 'sip' }, '1m'), e => /403/.test(e.message) && !e.message.includes('secret-provider-message'));
    assert.equal(count, 1);
  } finally { global.fetch = original; }
});

test('missing quote prices and trade sizes remain unavailable', () => {
  assert.equal(alpacaQuote({ bp: null, ap: 1, bs: 0, as: 0, t: '2026-09-01' }), undefined);
  assert.equal(alpacaTrade({ p: 10, t: '2026-09-01' }), undefined);
});

test('Alpaca shares a feed socket, handles corrections, isolates symbols and closes the last subscription', () => {
  const original = global.WebSocket; const sockets=[];
  class MockSocket { static OPEN=1; readyState=1; sent=[]; closed=false; constructor(url){this.url=url;sockets.push(this);} send(s){this.sent.push(JSON.parse(s));} close(){this.closed=true;this.onclose?.();} }
  global.WebSocket=MockSocket;
  const {subscribeAlpaca}=require('../app/lib/chart-studio/alpacaStream.ts');
  let a,b,c; const first=[],second=[];
  try {
    a=subscribeAlpaca('SPY','iex',e=>first.push(e)); b=subscribeAlpaca('SPY','iex',()=>{}); c=subscribeAlpaca('QQQ','iex',e=>second.push(e));
    assert.equal(sockets.length,1); const ws=sockets[0];ws.onopen();
    assert.equal(ws.sent[0].action,'auth');ws.onmessage({data:JSON.stringify([{T:'success',msg:'authenticated'}])});
    assert.deepEqual(ws.sent[1].bars,['SPY','QQQ']);
    ws.onmessage({data:JSON.stringify([{T:'u',S:'SPY'}])});
    assert.equal(first.filter(e=>e.type==='refresh').length,1); assert.equal(second.filter(e=>e.type==='refresh').length,0);
    a();assert.equal(ws.sent.filter(m=>m.action==='unsubscribe').length,0);
    b();assert.deepEqual(ws.sent.at(-1).bars,['SPY']);assert.equal(ws.closed,false);
    c();assert.equal(ws.closed,true);
  } finally {a?.();b?.();c?.();global.WebSocket=original;}
});

test('Alpaca auth/entitlement failure stays explicit and does not reconnect or downgrade', () => {
  const original = global.WebSocket;const sockets=[];const events=[];
  class MockSocket {static OPEN=1;readyState=1;send(){}constructor(url){sockets.push(this);this.url=url;}close(){this.onclose?.();}}
  global.WebSocket=MockSocket;let off;
  try{
    const {subscribeAlpaca}=require('../app/lib/chart-studio/alpacaStream.ts');off=subscribeAlpaca('SPY','boats',e=>events.push(e));
    sockets[0].onmessage({data:JSON.stringify([{T:'error',code:409,msg:'sensitive-provider-detail'}])});
    assert.equal(sockets.length,1);assert.match(sockets[0].url,/v1beta1\/boats/);
    assert.match(events.at(-1).status,/409/);assert.ok(!JSON.stringify(events).includes('sensitive-provider-detail'));
  }finally{off?.();global.WebSocket=original;}
});

test('duplicate candle pages fail explicitly instead of publishing incomplete history', async () => {
  const original = global.fetch;let calls=0;
  global.fetch=async()=>{calls++;return Response.json({bars:{SPY:[row('2026-09-01T00:00Z')]},next_page_token:'same'});};
  try{await assert.rejects(getAlpacaBars({provider:'alpaca',symbol:'SPY',feed:'iex'},'1m'),/pagination incomplete/);assert.equal(calls,2);}finally{global.fetch=original;}
});

test('history requests coalesce per feed and preserve separate feed caches', async () => {
  const original=global.fetch;let calls=0;
  global.fetch=async url=>{calls++;await new Promise(r=>setTimeout(r,5));return url.includes('/snapshot')?Response.json({}):Response.json({bars:{TEST:[row('2026-09-01T00:00Z')]}});};
  try{
    const {getBars}=require('../app/lib/chart-studio/providers.ts');const i={provider:'alpaca',symbol:'TEST',feed:'iex'};
    await Promise.all([getBars(i,'1m'),getBars(i,'1m')]);assert.equal(calls,2);
    await getBars({...i,feed:'boats'},'1m');assert.equal(calls,4);
  }finally{global.fetch=original;}
});

test('asset discovery uses official attribute flags without inventing eligibility for absent metadata',()=>{
 const {alpacaAsset}=require('../app/lib/chart-studio/alpaca.ts');
 assert.equal(alpacaAsset({symbol:'SPY',attributes:['overnight_tradable']}).overnightTradable,true);
 assert.equal(alpacaAsset({symbol:'SPY',attributes:['overnight_halted']}).overnightHalted,true);
 assert.equal(alpacaAsset({symbol:'SPY',attributes:[]}).overnightTradable,false);
 assert.equal(alpacaAsset({symbol:'SPY'}).overnightTradable,undefined);
});

test('overnight subscribes only to supported channels and waits for subscription acknowledgement',()=>{
 const original=global.WebSocket;let socket;const events=[];
 class MockSocket{static OPEN=1;readyState=1;sent=[];constructor(){socket=this;}send(s){this.sent.push(JSON.parse(s));}close(){this.onclose?.();}}
 global.WebSocket=MockSocket;let off;
 try{const {subscribeAlpaca}=require('../app/lib/chart-studio/alpacaStream.ts');off=subscribeAlpaca('SPY','overnight',e=>events.push(e));socket.onmessage({data:JSON.stringify([{T:'success',msg:'authenticated'}])});assert.equal(socket.sent[0].updatedBars,undefined);assert.equal(events.at(-1).status,'Subscribing');socket.onmessage({data:JSON.stringify([{T:'subscription',quotes:['SPY'],trades:['SPY'],bars:['SPY']}])});assert.equal(events.at(-1).status,'Connected');}finally{off?.();global.WebSocket=original;}
});
