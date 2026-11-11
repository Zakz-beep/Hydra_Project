import type {HistoryParameters} from './marketdataHistory';
import type {StrategyDraft,StrategyLeg} from './optionsStrategy';

export interface OptionsMonteCarloRequest extends HistoryParameters {
  captured_at:string;
  backtest_end:string;
  pricing:'bid_ask'|'mid';
  fee_per_contract:number;
  horizon_sessions:1|5|10;
  lookback_observations:number;
  minimum_observations:number;
  iv_tenor_days:number;
  iv_tenor_tolerance:number;
  block_length:number;
  paths:number;
  seed:number;
  strategies:StrategyDraft[];
}

export interface MonteCarloProvenance {
  captured_at:string|null;
  import_max_dte:number|null;
}

export interface MonteCarloPathDiagnostics {
  available:boolean;
  requested_paths:number;
  attempted_paths:number;
  valid_paths:number;
  rejected_paths:number;
}

export interface MonteCarloCalibration {
  origin:string;
  lookback_observations:number;
  raw_candidate_pairs:number;
  valid_paired_observations:number;
  available_valid_pairs_before_truncation:number;
  missing_by_reason:Record<string,number>;
  calibration_start:string|null;
  calibration_end:string|null;
  sample_provenance:{
    previous_date:string;date:string;
    previous_price_capture:string|null;price_capture:string|null;
    previous_chain_capture:string|null;chain_capture:string|null;
    previous_import_max_dte:number|null;import_max_dte:number|null;
  }[];
}

export interface MonteCarloQuantiles {
  q01:number;q05:number;q25:number;q50:number;q75:number;q95:number;q99:number;
}

export interface MonteCarloOrigin {
  origin_date:string;
  target_date:string;
  calibration:MonteCarloCalibration;
  origin_provenance:MonteCarloProvenance;
  target_provenance:MonteCarloProvenance;
  path_diagnostics:MonteCarloPathDiagnostics|null;
  model_unavailable:boolean;
  unavailable_reason:string|null;
  missing_realization_reason:string|null;
  missing_symbols?:string[];
  observed_pnl:number|null;
  observed_gross_pnl:number|null;
  origin_entry_premium?:number;
  round_trip_fees?:number;
  mean?:number;
  median?:number;
  standard_deviation?:number;
  mean_mc_se?:number;
  quantiles?:MonteCarloQuantiles;
  var_95?:number;
  cvar_95?:number;
  probability_of_loss?:number;
  probability_of_loss_mc_se?:number;
  observed_percentile?:number|null;
  q05_breach?:boolean|null;
  central_50_contains_observed?:boolean|null;
  central_80_contains_observed?:boolean|null;
  central_95_contains_observed?:boolean|null;
}

export interface MonteCarloAggregate {
  total_origins:number;
  evaluated_origins:number;
  unavailable_origins:number;
  missing_realization_origins:number;
  mean_realized_pnl:number|null;
  median_realized_pnl:number|null;
  mean_forecast_error:number|null;
  q05_breaches:number;
  q05_breach_rate:number|null;
  central_50_coverage:number|null;
  central_80_coverage:number|null;
  central_95_coverage:number|null;
  mean_pit:number|null;
  pit_histogram:number[];
  q05_breach_posterior:{
    prior:string;alpha:number;beta:number;mean:number;lower_95:number;upper_95:number;iid_limitation:boolean;
  };
}

export interface OptionsMonteCarloResult {
  version:string;
  date:string;
  captured_at:string;
  expiry:string;
  parameters:OptionsMonteCarloRequest;
  warnings:string[];
  strategies:{name:string;legs:StrategyLeg[];origins:MonteCarloOrigin[];aggregate:MonteCarloAggregate}[];
}

export function contiguousMonteCarloSegments<T>(rows:readonly T[],value:(row:T)=>number|null|undefined):T[][] {
  const segments:T[][]=[];
  let current:T[]=[];
  for(const row of rows){
    const item=value(row);
    if(typeof item==='number'&&Number.isFinite(item))current.push(row);
    else if(current.length){segments.push(current);current=[];}
  }
  if(current.length)segments.push(current);
  return segments;
}

export type OriginStatus={code:'unavailable'|'missing'|'breach'|'evaluated';label:string;detail:string|null};

export function originStatus(origin:Partial<MonteCarloOrigin>):OriginStatus {
  if(origin.model_unavailable)return {code:'unavailable',label:'Model unavailable',detail:origin.unavailable_reason||null};
  if(origin.observed_pnl==null)return {code:'missing',label:'Missing realization',detail:origin.missing_realization_reason||null};
  if(origin.q05_breach)return {code:'breach',label:'5% tail breach',detail:'Observed P&L fell below the simulated 5th percentile.'};
  return {code:'evaluated',label:'Evaluated',detail:null};
}
