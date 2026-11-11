import type {HistoricalContract, HistoryParameters} from './marketdataHistory';
import type {OptionsPriceContext} from './optionsPriceContext';

export type StrategyLeg={symbol:string;quantity:number};
export type StrategyDraft={name:string;legs:StrategyLeg[]};
export const greekInfo = {
  delta: {label:'Delta', symbol:'Δ', unit:'$ / $1 spot', hint:'Perubahan nilai posisi untuk kenaikan harga underlying $1.', order:1},
  vega: {label:'Vega', symbol:'ν', unit:'$ / 1 IV pp', hint:'Perubahan nilai posisi jika IV seluruh leg naik 1 percentage point.', order:1},
  theta: {label:'Theta', symbol:'Θ', unit:'$ / day', hint:'Perubahan nilai posisi setelah satu hari kalender berlalu.', order:1},
  rho: {label:'Rho', symbol:'ρ', unit:'$ / 1 rate pp', hint:'Perubahan nilai posisi jika suku bunga naik 1 percentage point.', order:1},
  gamma: {label:'Gamma', symbol:'Γ', unit:'Δ / $1 spot', hint:'Perubahan delta untuk kenaikan harga underlying $1.', order:2},
  vanna: {label:'Vanna', symbol:'∂Δ/∂σ', unit:'Δ / 1 IV pp', hint:'Perubahan delta jika IV seluruh leg naik 1 percentage point.', order:2},
  volga: {label:'Volga', symbol:'∂ν/∂σ', unit:'$ / IV pp²', hint:'Perubahan vega per kenaikan IV 1 percentage point. Juga disebut vomma.', order:2},
  charm: {label:'Charm', symbol:'∂Δ/∂day', unit:'Δ / day', hint:'Perubahan delta setelah satu hari kalender berlalu; tanda mengikuti elapsed time.', order:2},
} as const;
export type GreekKey=keyof typeof greekInfo;
export type PositionGreeks=Record<GreekKey,number|null>;
export type GreekSnapshot={entry:PositionGreeks;scenario:PositionGreeks};
export const presets={long_straddle:'Long straddle',short_straddle:'Short straddle',long_strangle:'Long strangle',short_strangle:'Short strangle',bull_call:'Bull call spread',bear_put:'Bear put spread',iron_condor:'Iron condor',long_call:'Long call',long_put:'Long put'};
export type Preset=keyof typeof presets;
export function presetLegs(kind:Preset,chain:HistoricalContract[],spot:number):StrategyLeg[]|null {
  const calls=chain.filter(c=>c.side==='call').sort((a,b)=>a.strike-b.strike);
  const puts=chain.filter(c=>c.side==='put').sort((a,b)=>a.strike-b.strike);
  const nearest=(rows:HistoricalContract[],target:number)=>rows.reduce<HistoricalContract|undefined>((best,c)=>!best||Math.abs(c.strike-target)<Math.abs(best.strike-target)?c:best,undefined);
  const leg=(c:HistoricalContract|undefined,quantity:number)=>c?{symbol:c.symbol,quantity}:null;
  const atm=nearest(calls.filter(c=>puts.some(p=>p.strike===c.strike)),spot);
  const call=nearest(calls,spot),put=nearest(puts,spot);
  const low=nearest(puts.filter(c=>c.strike<spot),spot*.98),high=nearest(calls.filter(c=>c.strike>spot),spot*1.02);
  let legs:(StrategyLeg|null)[]=[];
  if(kind.includes('straddle')){const q=kind==='long_straddle'?1:-1;legs=[leg(atm,q),leg(puts.find(p=>p.strike===atm?.strike),q)];}
  if(kind.includes('strangle')){const q=kind==='long_strangle'?1:-1;legs=[leg(low,q),leg(high,q)];}
  if(kind==='bull_call')legs=[leg(call,1),leg(nearest(calls.filter(c=>call&&c.strike>call.strike),spot*1.03),-1)];
  if(kind==='bear_put')legs=[leg(put,1),leg(nearest(puts.filter(c=>put&&c.strike<put.strike),spot*.97),-1)];
  if(kind==='iron_condor')legs=[leg(nearest(puts.filter(c=>low&&c.strike<low.strike),spot*.95),1),leg(low,-1),leg(high,-1),leg(nearest(calls.filter(c=>high&&c.strike>high.strike),spot*1.05),1)];
  if(kind==='long_call')legs=[leg(call,1)];
  if(kind==='long_put')legs=[leg(put,1)];
  return legs.length&&legs.every(Boolean)?legs as StrategyLeg[]:null;
}
export interface StrategyResult {
  price_context:OptionsPriceContext;
  version:string;date:string;captured_at:string;spot:number;expiry:string;warnings:string[];
  parameters:HistoryParameters & {exit_date:string;pricing:string;fee_per_contract:number;elapsed_days:number;iv_shift_pp:number;range_pct:number};
  strategies:{name:string;entry_premium:number;entry_fee:number;entry_cashflow:number;round_trip_fees:number;exit_pnl:number|null;observed_sessions:number;missing_sessions:number;
    legs:(HistoricalContract & StrategyLeg & {entry_price:number;updated:string;position_greeks:GreekSnapshot})[];
    greeks:GreekSnapshot;
    risk:{max_profit:number|null;max_loss:number|null;unlimited_profit:boolean;unlimited_loss:boolean;breakevens:number[];breakeven_intervals:[number,number|null][]};
    curve:{spot:number;expiry:number;scenario:number;greeks:PositionGreeks}[];
    history:{date:string;pnl:number|null;captured_at:string|null;import_max_dte:number|null;missing_symbols:string[];reason:string|null;
      legs:{symbol:string;quantity:number;bid:number;ask:number;exit_price:number;updated:string;gross_pnl:number}[]}[];
  }[];
}
