import {HistoryParameters} from './marketdataHistory';
export const patternNames={negative_gex:'Negative gamma proxy',positive_gex:'Positive gamma proxy',put_skew:'Elevated put skew',term_inversion:'Inverted IV term structure',near_put:'Near put wall',near_call:'Near call wall'};
export type PatternKey=keyof typeof patternNames;
export interface BayesianParameters extends HistoryParameters {
  horizon:number;outcome:'up'|'down'|'outside_em';move_threshold_pct:number;em_multiple:number;
  prior_mean:number;prior_strength:number;minimum_lift_pp:number;warmup:number;min_group:number;
  tenor_days:number;tenor_tolerance:number;min_expiry_contracts:number;skew_threshold_pp:number;
  term_threshold_pp:number;wall_distance_pct:number;condition_a:PatternKey;condition_b:PatternKey|null;
}
export function bayesianDefaults(p:HistoryParameters):BayesianParameters{return {...p,horizon:1,outcome:'up',move_threshold_pct:0,em_multiple:1,prior_mean:.5,prior_strength:2,minimum_lift_pp:5,warmup:10,min_group:5,tenor_days:30,tenor_tolerance:7,min_expiry_contracts:10,skew_threshold_pp:3,term_threshold_pp:1,wall_distance_pct:.5,condition_a:'negative_gex',condition_b:null};}
export interface Posterior{n:number;successes:number;failures:number;alpha:number;beta:number;mean:number;interval:number[];empirical:number|null}
export interface BayesianPattern {
  key:string;name:string;matched:Posterior;control:Posterior;baseline:Posterior;
  lift:{mean:number|null;interval:number[]|null;probability_positive:number|null;probability_material:number|null};
  verdict:'insufficient'|'positive_association'|'negative_association'|'uncertain';eligible_n:number;unknown_n:number;
  density:{p:number;prior:number;matched:number;control:number}[];
  sensitivity:{strength:number;matched:number;control:number;interval:number[];lift:number|null}[];
  predictions:{date:string;end_date:string;matched:boolean;probability:number;interval:number[];baseline:number;outcome:number|null;train_n:number;group_n:number;scored:boolean}[];
  calibration:{low:number;high:number;n:number;predicted:number|null;observed:number|null}[];
  walk_forward:{n:number;brier:number|null;baseline_brier:number|null;log_loss:number|null;baseline_log_loss:number|null;brier_skill:number|null};
}
export interface BayesianRow {
  date:string;entry_date:string;end_date:string;sampled:boolean;status:string;outcome:number|null;return_pct:number|null;expected_move_pct:number|null;
  matches:Record<string,boolean|null>;chain_capture:string|null;scope:number|null;
  features:{expiry:string|null;short_expiry:string|null;atm_iv:number|null;skew_pp:number|null;term_pp:number|null;gex:number|null;call_wall:number|null;put_wall:number|null;spot:number|null;reason:string|null}|null;
}
export interface BayesianResult{version:string;parameters:BayesianParameters;requested_sessions:number;sampled_sessions:number;status_counts:Record<string,number>;patterns:BayesianPattern[];ledger:BayesianRow[];warnings:string[]}
export const verdictNames={insufficient:'Sampel belum cukup',positive_association:'Asosiasi positif · eksploratif',negative_association:'Asosiasi negatif · eksploratif',uncertain:'Belum ada perbedaan yang jelas'};
