const {test,beforeEach}=require('node:test');
const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {readLayouts,writeLayouts,workspaceKey,layoutUrl,LEGACY_KEY,LAYOUTS_KEY}=require('../app/lib/supercharts.ts');
beforeEach(()=>{const values=new Map();global.localStorage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)}});
const id='11111111-1111-4111-8111-111111111111';
const layout={id,name:'Research',ticker:'NVDA',interval:'1h',updatedAt:123,favorite:false};
test('saved layouts are isolated from the pre-existing chart workspace',()=>{
 writeLayouts([layout]);localStorage.setItem(LEGACY_KEY,JSON.stringify({version:1,name:'Old chart',instrument:{provider:'yahoo',symbol:'SPY'},interval:'1d'}));
 const loaded=readLayouts();assert.equal(loaded.length,2);assert.equal(loaded[0].id,'legacy');assert.equal(loaded[0].updatedAt,0);assert.equal(workspaceKey('legacy'),LEGACY_KEY);assert.notEqual(workspaceKey(id),LEGACY_KEY);
 assert.equal(localStorage.getItem(LEGACY_KEY).includes('Old chart'),true);
});
test('layout cards use saved canonical provider symbols and actual workspace edits',()=>{
 writeLayouts([layout]);localStorage.setItem(workspaceKey(id),JSON.stringify({version:1,name:'Venue study',instrument:{provider:'hyperliquid',symbol:'xyz:TSLA'},interval:'4h'}));
 assert.deepEqual(readLayouts()[0],{...layout,name:'Venue study',ticker:'xyz:TSLA',interval:'4h'});
 const url=new URL(layoutUrl(readLayouts()[0]),'https://test.local');assert.equal(url.searchParams.get('ticker'),'xyz:TSLA');assert.equal(url.searchParams.get('layout'),id);
});
test('invalid layout metadata cannot supply a storage key or ticker',()=>{
 localStorage.setItem(LAYOUTS_KEY,JSON.stringify([null,{...layout,id:'../unexpected'},{...layout,ticker:'https://bad'},{...layout,interval:'unknown'},layout]));assert.deepEqual(readLayouts(),[layout]);
 localStorage.setItem(LAYOUTS_KEY,'{broken');assert.throws(()=>readLayouts());
});
