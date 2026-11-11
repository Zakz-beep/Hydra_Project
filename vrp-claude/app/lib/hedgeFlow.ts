export type HedgeProfile = 'short_puts' | 'short_calls' | 'short_both' | 'long_puts' | 'long_both';

export interface HedgeWall {
  expiry: string; strike: number; hedge_shares: number; hedge_notional: number;
  gex_usd_per_1pct: number; contracts: number; oi: number;
}

export interface HedgeContractGreeks {
  delta: number; gamma: number; vega: number; theta_day: number; rho_per_rate_pp: number;
  vanna: number; charm_day: number; speed: number; zomma: number;
  color_hour: number; volga: number;
}

export interface HedgeContract {
  contract_symbol: string; expiry: string; strike: number; option_type: 'call' | 'put';
  oi: number; iv_source: 'alpaca' | 'mid_bsm'; quote_timestamp: string | null;
  reference_quote_timestamp?: string | null;
  original_iv_pct: number; scenario_iv_pct: number; iv_override: boolean;
  dealer_delta_before_shares: number; dealer_delta_after_shares: number;
  hedge_shares: number; before: HedgeContractGreeks; after: HedgeContractGreeks;
}

export interface HedgeExpiryCalendarRow {
  expiry: string; net_hedge_shares: number; gross_abs_hedge_shares: number;
  gross_share_pct: number; strike_count: number; top_walls: HedgeWall[];
  strongest_buy: HedgeWall | null; strongest_sell: HedgeWall | null;
}

export interface HedgeFlowResult {
  mode?: 'scenario' | 'live'; reference_timestamp?: string; reference_contracts?: number;
  added_contracts?: number; spot_timestamp?: string; reference_spot_timestamp?: string; feed?: string;
  ticker: string; snapshot_timestamp: string; spot: number; scenario_spot: number;
  expiry: string; spot_move_pct: number; iv_change_pp: number; hours: number;
  profile: HedgeProfile; participation: number;
  dealer_delta_before_shares: number; dealer_delta_after_shares: number;
  hedge_shares: number; hedge_notional: number;
  attribution_hedge_shares: { spot: number; iv: number; time: number };
  exposure: Record<string, number>;
  liquidity: { reference_shares: number | null; source: string; stock_feed: string | null;
    reference_date: string | null; pressure_pct_of_reference: number | null; abs_pressure_pct_of_reference: number | null };
  walls: HedgeWall[]; peak_wall: HedgeWall;
  contracts: HedgeContract[];
  expiry_calendar: HedgeExpiryCalendarRow[];
  by_expiry: { expiry: string; hedge_shares: number }[];
  eligible_contracts: number; excluded: Record<string, number>;
  quote_newest: string | null; oi_dates: string[]; basis: string;
}

export async function loadHedgeFlow(input: {
  ticker: string; snapshot: string; expiry: string; spotMove: number; ivChange: number;
  hours: number; profile: HedgeProfile; participation: number; liquidityShares?: number;
  ivOverrides?: Record<string, number>;
  mode?: 'scenario' | 'live'; reference?: string;
}, signal?: AbortSignal): Promise<HedgeFlowResult> {
  const response = await fetch('/api/greeks/hedge-flow', {
    method: 'POST', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ticker: input.ticker, snapshot: input.snapshot, expiry: input.expiry,
      spot_move_pct: input.spotMove, iv_change_pp: input.ivChange,
      hours: input.hours, profile: input.profile, participation: input.participation,
      liquidity_shares: input.liquidityShares, iv_overrides: input.ivOverrides || {},
      mode: input.mode || 'scenario', reference: input.reference,
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : `Hedge flow unavailable (${response.status}).`);
  return body as HedgeFlowResult;
}
