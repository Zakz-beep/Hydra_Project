const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file);
const {presetLegs}=require('../app/lib/optionsStrategy.ts');
const {contiguousSegments}=require('../app/lib/optionsPriceContext.ts');
test('price chart P&L segments never bridge missing observations or drop real zeroes',()=>{
  const rows=[{pnl:0},{pnl:1},{pnl:null},{pnl:3},{pnl:NaN},{pnl:5}];
  assert.deepEqual(contiguousSegments(rows,r=>r.pnl),[[rows[0],rows[1]],[rows[3]],[rows[5]]]);
  assert.deepEqual(contiguousSegments([{pnl:null}],r=>r.pnl),[]);
});
const rows=[90,95,98,100,102,105,110].flatMap(strike=>['call','put'].map(side=>({strike,side,symbol:`${side}${strike}`})));
test('presets use actual strikes, correct directions and distinct contracts',()=>{
  assert.deepEqual(presetLegs('long_straddle',rows,100),[{symbol:'call100',quantity:1},{symbol:'put100',quantity:1}]);
  assert.deepEqual(presetLegs('short_strangle',rows,100),[{symbol:'put98',quantity:-1},{symbol:'call102',quantity:-1}]);
  assert.deepEqual(presetLegs('iron_condor',rows,100),[{symbol:'put95',quantity:1},{symbol:'put98',quantity:-1},{symbol:'call102',quantity:-1},{symbol:'call105',quantity:1}]);
  for(const name of ['bull_call','bear_put','long_call','long_put']){
    const legs=presetLegs(name,rows,100);assert.ok(legs?.length);assert.equal(new Set(legs.map(x=>x.symbol)).size,legs.length);
  }
});
test('missing preset contracts never manufacture legs',()=>{
  assert.equal(presetLegs('long_straddle',rows.filter(c=>c.side==='call'),100),null);
  assert.equal(presetLegs('iron_condor',rows.filter(c=>c.strike>=98&&c.strike<=102),100),null);
  assert.equal(presetLegs('long_call',[],100),null);
});
