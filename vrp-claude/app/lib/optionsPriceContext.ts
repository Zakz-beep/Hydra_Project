export type PriceCondition={code:string;reason:string;wall:number|null;distance_pct:number|null};
export type PriceContextRow={date:string;bar:{o:number;h:number;l:number;c:number;v:number|null}|null;captured_at:string|null;dte:number;expected_move:number|null;upper:number|null;lower:number|null;realized_move:number|null;realized_pct:number|null;move_ratio:number|null;condition:PriceCondition};
export type OptionsPriceContext={version:string;entry_date:string;exit_date:string;expiry:string;anchor:number|null;chain_spot:number;aligned:boolean;entry_price_capture:string|null;levels_capture:string;contracts_used:number;levels:{call_wall:number|null;put_wall:number|null;gamma_flip:number|null;max_pain:number|null;gex:number|null};atm:{strike:number;iv:number;symbols:string[];quote_times:string[]}|null;expiry_expected_move:number|null;rows:PriceContextRow[];target:PriceContextRow|null;missing_sessions:number;max_up:number|null;max_down:number|null;excursions_complete:boolean;warnings:string[]};
export const conditionLabels:Record<string,string>={context:'Before entry',entry:'Entry snapshot',missing:'Price missing',unclassified:'No classification',pinning_candidate:'Pinning candidate',overlapping_walls:'Overlapping walls',call_breakout:'Call-wall breakout',above_call_wall:'Above call wall',put_breakdown:'Put-wall breakdown',below_put_wall:'Below put wall',wall_test:'Wall test',inside_walls:'Inside walls'};

// LWC v5 may connect across whitespace for line series. Separate runs prevent bridging gaps.
export function contiguousSegments<T>(rows:T[],value:(row:T)=>number|null):T[][] {
  const runs:T[][]=[];let run:T[]=[];
  for(const row of rows){const v=value(row);if(v===null||!Number.isFinite(v)){if(run.length)runs.push(run);run=[];}else run.push(row);}
  if(run.length)runs.push(run);return runs;
}
