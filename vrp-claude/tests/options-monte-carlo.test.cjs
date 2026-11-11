const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file);

const {contiguousMonteCarloSegments,originStatus}=require('../app/lib/optionsMonteCarlo.ts');

test('Monte Carlo chart segments retain zeroes and split unavailable values',()=>{
  const rows=[
    {origin_date:'2026-09-01',observed_pnl:0,model_unavailable:false},
    {origin_date:'2026-09-02',observed_pnl:4,model_unavailable:false},
    {origin_date:'2026-09-03',observed_pnl:null,model_unavailable:false},
    {origin_date:'2026-09-04',observed_pnl:-2,model_unavailable:false},
    {origin_date:'2026-09-05',observed_pnl:NaN,model_unavailable:false},
  ];
  assert.deepEqual(contiguousMonteCarloSegments(rows,row=>row.observed_pnl),[[rows[0],rows[1]],[rows[3]]]);
});

test('origin status distinguishes model gaps, realization gaps, breaches and evaluated rows',()=>{
  assert.equal(originStatus({model_unavailable:true,unavailable_reason:'short sample'}).code,'unavailable');
  assert.equal(originStatus({model_unavailable:false,observed_pnl:null,missing_realization_reason:'missing quote'}).code,'missing');
  assert.equal(originStatus({model_unavailable:false,observed_pnl:-5,q05_breach:true}).code,'breach');
  assert.equal(originStatus({model_unavailable:false,observed_pnl:2,q05_breach:false}).code,'evaluated');
});

test('research workspace source exposes explicit modes and never labels model output probability of profit',()=>{
  const source=fs.readFileSync(require.resolve('../app/components/greeks/HistoricalStrategyLab.tsx'),'utf8');
  assert.match(source,/Monte Carlo calibration/);
  assert.match(source,/Strategy analysis/);
  assert.doesNotMatch(source,/probability of profit/i);
});
