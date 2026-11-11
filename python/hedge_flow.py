"""Scenario hedge-flow research on an assumed, unsigned-OI dealer inventory.

All share flows are changes in the hedge implied by BSM delta repricing, not
observed positions, orders, or market impact. Only standard contracts already
admitted to the live Alpaca snapshot are used.
"""

from collections import defaultdict
from itertools import permutations
import math

from alpaca_options import finite, timestamp
from Greeks import RISK_FREE_RATE


DEALER_PROFILES = {
    'short_puts': {'put': -1},
    'short_calls': {'call': -1},
    'short_both': {'call': -1, 'put': -1},
    'long_puts': {'put': 1},
    'long_both': {'call': 1, 'put': 1},
}


def _normal_cdf(value):
    return .5 * (1 + math.erf(value / math.sqrt(2)))


def _core(spot, strike, years, rate, iv, side):
    """BSM delta/gamma/vega, with vega per unit IV rather than per vol point."""
    root = math.sqrt(years)
    d1 = (math.log(spot / strike) + (rate + .5 * iv * iv) * years) / (iv * root)
    pdf = math.exp(-.5 * d1 * d1) / math.sqrt(2 * math.pi)
    return (_normal_cdf(d1) - (side == 'put'), pdf / (spot * iv * root), spot * pdf * root)


def _row_greeks(spot, strike, years, rate, iv, side):
    delta, gamma, vega = _core(spot, strike, years, rate, iv, side)
    root = math.sqrt(years)
    d1 = (math.log(spot / strike) + (rate + .5 * iv * iv) * years) / (iv * root)
    d2 = d1 - iv * root
    pdf = math.exp(-.5 * d1 * d1) / math.sqrt(2 * math.pi)
    discounted_strike = strike * math.exp(-rate * years)
    if side == 'call':
        theta_day = (-spot * pdf * iv / (2 * root) - rate * discounted_strike * _normal_cdf(d2)) / 365
        rho_per_rate_pp = discounted_strike * years * _normal_cdf(d2) / 100
    else:
        theta_day = (-spot * pdf * iv / (2 * root) + rate * discounted_strike * _normal_cdf(-d2)) / 365
        rho_per_rate_pp = -discounted_strike * years * _normal_cdf(-d2) / 100
    ds = max(spot * .001, .01)
    # BSM remains defined infinitesimally beyond the provider's IV screening
    # bound; only scenario shocks, not numerical derivatives, are clipped.
    dv = min(.001, iv * .25)
    dh = min(.25, years * 365 * 24 * .25)
    if dv <= 0 or dh <= 0:
        raise ValueError('Finite-difference step unavailable.')
    yr_hour = 1 / (365 * 24)
    up_s = _core(spot + ds, strike, years, rate, iv, side)[1]
    dn_s = _core(spot - ds, strike, years, rate, iv, side)[1]
    up_v = _core(spot, strike, years, rate, iv + dv, side)
    dn_v = _core(spot, strike, years, rate, iv - dv, side)
    earlier = _core(spot, strike, years + dh * yr_hour, rate, iv, side)
    later = _core(spot, strike, years - dh * yr_hour, rate, iv, side)
    return {
        'delta': delta, 'gamma': gamma, 'vega': vega,
        'theta_day': theta_day, 'rho_per_rate_pp': rho_per_rate_pp,
        'vanna': (up_v[0] - dn_v[0]) / (2 * dv),
        'charm_day': (later[0] - earlier[0]) * 12 / dh,
        'speed': (up_s - dn_s) / (2 * ds),
        'zomma': (up_v[1] - dn_v[1]) / (2 * dv),
        'color_hour': (later[1] - earlier[1]) / (2 * dh),
        'volga': (up_v[2] - dn_v[2]) / (2 * dv),
    }


def hedge_flow_scenario(snapshot, expiry='all', spot_move_pct=1, iv_change_pp=-4,
                        hours=6, profile='short_both', participation=.25,
                        liquidity_shares=None, iv_overrides=None, *, _exposure_at_target=False):
    """Return exact joint-shock hedge and Shapley attribution for 3 risk axes."""
    if profile not in DEALER_PROFILES:
        raise ValueError('Unknown dealer-position assumption.')
    if not all(math.isfinite(v) for v in (spot_move_pct, iv_change_pp, hours, participation)):
        raise ValueError('Scenario inputs must be finite.')
    if not -20 <= spot_move_pct <= 20 or not -20 <= iv_change_pp <= 20 or not 0 <= hours <= 24:
        raise ValueError('Spot, IV or elapsed-time shock is outside the supported range.')
    if not 0 < participation <= 1:
        raise ValueError('Assumed OI participation must be above zero and at most 100%.')
    if liquidity_shares is not None and (not math.isfinite(liquidity_shares) or liquidity_shares <= 0):
        raise ValueError('Liquidity reference must be positive shares.')
    iv_overrides = iv_overrides or {}
    if not isinstance(iv_overrides, dict):
        raise ValueError('Scenario IV overrides must be keyed by contract symbol.')
    for symbol, value in iv_overrides.items():
        if not isinstance(symbol, str) or not symbol or isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 1 <= value <= 500:
            raise ValueError('Each scenario IV override must be a finite percentage between 1 and 500.')
    if snapshot.get('data_source') != 'live' or snapshot.get('provenance', {}).get('provider') != 'alpaca':
        raise ValueError('A provider-backed Alpaca live snapshot is required.')
    if snapshot.get('cache', {}).get('stale'):
        raise ValueError('The current Greeks snapshot is stale. Refresh before modeling hedge flow.')
    spot = finite(snapshot.get('spot'))
    if spot is None or spot <= 0:
        raise ValueError('Snapshot spot is unavailable.')
    rate = finite(snapshot.get('provenance', {}).get('risk_free_rate'))
    rate = RISK_FREE_RATE if rate is None else rate
    target_spot = spot * (1 + spot_move_pct / 100)
    if target_spot <= 0:
        raise ValueError('Scenario spot must remain positive.')

    rows = {}
    for bucket in snapshot.get('by_expiry', {}).values():
        for row in bucket.get('strikes', []):
            if expiry != 'all' and row.get('expiry') != expiry:
                continue
            side = row.get('option_type')
            if side not in DEALER_PROFILES[profile]:
                continue
            key = row.get('contract_symbol') or (row.get('expiry'), side, row.get('strike'))
            rows[key] = row
    if not rows:
        raise ValueError('No eligible contracts for this actual expiry and dealer assumption.')
    unknown_overrides = set(iv_overrides) - {row.get('contract_symbol') for row in rows.values()}
    if unknown_overrides:
        raise ValueError('Scenario IV override does not match a contract in the selected snapshot, expiry and dealer assumption.')

    strike_map = defaultdict(lambda: {'hedge_shares': 0., 'gex_usd_1pct': 0., 'oi': 0, 'contracts': 0})
    expiry_map = defaultdict(float)
    exposure = defaultdict(float)
    attribution = defaultdict(float)
    excluded = defaultdict(int)
    contract_details = []
    chosen = 0
    base_book_delta = scenario_book_delta = 0.
    perms = tuple(permutations(('spot', 'iv', 'time')))

    for row in rows.values():
        iv, strike, oi, dte = (finite(row.get(key)) for key in ('iv', 'strike', 'oi', 'dte'))
        if any(v is None for v in (iv, strike, oi, dte)) or not .01 <= iv <= 5 or strike <= 0 or oi <= 0 or dte < 0:
            excluded['invalid_contract'] += 1
            continue
        symbol = row.get('contract_symbol')
        next_iv = iv_overrides[symbol] / 100 if symbol in iv_overrides else iv + iv_change_pp / 100
        if not .01 <= next_iv <= 5:
            excluded['iv_bounds'] += 1
            continue
        years = max(dte, .5) / 365
        next_years = years - hours / (365 * 24)
        if next_years <= 0:
            excluded['elapsed_past_modeled_expiry'] += 1
            continue
        side = row['option_type']
        weight = DEALER_PROFILES[profile][side] * oi * 100 * participation
        values = {}
        for mask in range(8):
            s = target_spot if mask & 1 else spot
            v = next_iv if mask & 2 else iv
            t = next_years if mask & 4 else years
            values[mask] = _core(s, strike, t, rate, v, side)[0]
        greek = _row_greeks(spot, strike, years, rate, iv, side)
        scenario_greek = _row_greeks(target_spot, strike, next_years, rate, next_iv, side)
        hedge = -weight * (values[7] - values[0])
        base_book_delta += weight * values[0]
        scenario_book_delta += weight * values[7]
        chosen += 1
        contract_details.append({
            'contract_symbol': symbol, 'expiry': row['expiry'], 'strike': strike,
            'option_type': side, 'oi': int(oi), 'iv_source': row.get('iv_source', 'alpaca'),
            'quote_timestamp': row.get('quote_timestamp'),
            'original_iv_pct': round(iv * 100, 4), 'scenario_iv_pct': round(next_iv * 100, 4),
            'iv_override': symbol in iv_overrides,
            'dealer_delta_before_shares': round(weight * values[0], 3),
            'dealer_delta_after_shares': round(weight * values[7], 3),
            'hedge_shares': round(hedge, 3),
            'before': {name: round(value, 12) for name, value in greek.items()},
            'after': {name: round(value, 12) for name, value in scenario_greek.items()},
        })
        exposure_spot = target_spot if _exposure_at_target else spot
        if _exposure_at_target:
            greek = scenario_greek
        key = (row['expiry'], strike)
        strike_map[key]['hedge_shares'] += hedge
        strike_map[key]['gex_usd_1pct'] += weight * greek['gamma'] * exposure_spot * exposure_spot * .01
        strike_map[key]['oi'] += int(oi)
        strike_map[key]['contracts'] += 1
        expiry_map[row['expiry']] += hedge
        exposure['dex_shares'] += weight * greek['delta']
        exposure['gex_shares_per_1pct'] += weight * greek['gamma'] * exposure_spot * .01
        exposure['gex_usd_per_1pct'] += weight * greek['gamma'] * exposure_spot * exposure_spot * .01
        exposure['vanna_shares_per_iv_pp'] += weight * greek['vanna'] * .01
        exposure['charm_shares_per_day'] += weight * greek['charm_day']
        exposure['speed_shares_per_dollar_squared'] += weight * greek['speed']
        exposure['zomma_gamma_shares_per_dollar_per_iv_pp'] += weight * greek['zomma'] * .01
        exposure['color_gamma_shares_per_dollar_per_hour'] += weight * greek['color_hour']
        # Volga changes option vega, not underlying delta. It is NOT hedge flow.
        exposure['volga_option_dollars_per_iv_pp_squared'] += weight * greek['volga'] * .0001
        for perm in perms:
            mask = 0
            for axis in perm:
                next_mask = mask | {'spot': 1, 'iv': 2, 'time': 4}[axis]
                attribution[axis] += -weight * (values[next_mask] - values[mask]) / len(perms)
                mask = next_mask
    if not chosen:
        raise ValueError('No contracts remain after scenario bounds and expiry checks.')

    flow = -scenario_book_delta + base_book_delta
    heat = [{'expiry': exp, 'strike': strike, 'hedge_shares': round(item['hedge_shares'], 3),
             'hedge_notional': round(item['hedge_shares'] * spot, 2),
             'gex_usd_per_1pct': round(item['gex_usd_1pct'], 2),
             'contracts': item['contracts'], 'oi': item['oi']}
            for (exp, strike), item in strike_map.items()]
    heat.sort(key=lambda item: (-abs(item['hedge_shares']), item['expiry'], item['strike']))
    contract_details.sort(key=lambda item: (item['expiry'], item['strike'], item['option_type']))
    expiry_walls = defaultdict(list)
    for item in heat:
        expiry_walls[item['expiry']].append(item)
    total_gross = sum(abs(item['hedge_shares']) for item in heat)
    expiry_calendar = []
    for exp, items in sorted(expiry_walls.items()):
        gross = sum(abs(item['hedge_shares']) for item in items)
        expiry_calendar.append({
            'expiry': exp,
            'net_hedge_shares': round(expiry_map[exp], 3),
            'gross_abs_hedge_shares': round(gross, 3),
            'gross_share_pct': round(gross / total_gross * 100, 2) if total_gross else 0,
            'strike_count': len(items),
            'top_walls': items[:3],
            'strongest_buy': next((item for item in items if item['hedge_shares'] > 0), None),
            'strongest_sell': next((item for item in items if item['hedge_shares'] < 0), None),
        })
    provenance = snapshot.get('provenance', {})
    source_volume = finite(provenance.get('previous_session_volume'))
    source_date = provenance.get('previous_session_volume_date')
    reference = liquidity_shares if liquidity_shares is not None else source_volume
    if reference is not None and reference <= 0:
        reference = None
    return {
        'ticker': snapshot['ticker'], 'snapshot_timestamp': snapshot['timestamp'],
        'spot': spot, 'scenario_spot': target_spot, 'expiry': expiry,
        'spot_move_pct': spot_move_pct, 'iv_change_pp': iv_change_pp, 'hours': hours,
        'profile': profile, 'participation': participation,
        'dealer_delta_before_shares': round(base_book_delta, 3),
        'dealer_delta_after_shares': round(scenario_book_delta, 3),
        'hedge_shares': round(flow, 3), 'hedge_notional': round(flow * spot, 2),
        'attribution_hedge_shares': {axis: round(attribution[axis], 3) for axis in ('spot', 'iv', 'time')},
        'exposure': {name: round(value, 6) for name, value in exposure.items()},
        'liquidity': {
            'reference_shares': reference, 'source': 'manual' if liquidity_shares is not None else ('alpaca_prior_session' if reference is not None else 'unavailable'),
            'stock_feed': provenance.get('stock_feed'), 'reference_date': None if liquidity_shares is not None else source_date,
            'pressure_pct_of_reference': round(flow / reference * 100, 4) if reference else None,
            'abs_pressure_pct_of_reference': round(abs(flow) / reference * 100, 4) if reference else None,
        },
        'walls': heat[:40], 'peak_wall': heat[0],
        'contracts': contract_details,
        'expiry_calendar': expiry_calendar,
        'by_expiry': [{'expiry': exp, 'hedge_shares': round(value, 3)} for exp, value in sorted(expiry_map.items())],
        'eligible_contracts': chosen, 'excluded': dict(excluded),
        'quote_newest': provenance.get('quote_newest'), 'oi_dates': provenance.get('oi_dates', []),
        'basis': 'Assumed dealer side × dated OI participation; exact joint-shock BSM delta repricing. Shapley spot/IV/time allocation sums to the joint change. No observed dealer inventory, hedge trades, futures orders, or market-impact forecast.',
    }


def hedge_flow_live(reference, current, expiry='all', profile='short_both', participation=.25,
                    liquidity_shares=None):
    """Reprice a frozen reference book using matched, fresh native-IV captures."""
    for snap in (reference, current):
        if snap.get('data_source') != 'live' or snap.get('provenance', {}).get('provider') != 'alpaca' or snap.get('cache', {}).get('stale'):
            raise ValueError('A non-stale Alpaca snapshot is required for automatic monitoring.')
    if reference.get('ticker') != current.get('ticker') or any(
        reference['provenance'].get(key) != current['provenance'].get(key)
        for key in ('feed', 'stock_feed', 'risk_free_rate')
    ):
        raise ValueError('Ticker, feed or model assumptions changed. Reset the reference.')
    start, end = timestamp(reference.get('timestamp')), timestamp(current.get('timestamp'))
    if start is None or end is None or not 0 <= (end - start).total_seconds() <= 86400:
        raise ValueError('Reference must precede the latest capture by at most 24 hours. Reset the reference.')
    for snap, captured in ((reference, start), (current, end)):
        observed = timestamp(snap['provenance'].get('spot_timestamp'))
        if observed is None or not -30 <= (captured - observed).total_seconds() <= 1800:
            raise ValueError('Stock observation is unavailable or older than 30 minutes. Waiting for fresh source data.')
    if timestamp(current['provenance']['spot_timestamp']) < timestamp(reference['provenance']['spot_timestamp']):
        raise ValueError('Stock observation regressed. Waiting for a newer source observation.')

    def rows(snap):
        return {row['contract_symbol']: row for bucket in snap.get('by_expiry', {}).values()
                for row in bucket.get('strikes', []) if row.get('contract_symbol')
                and (expiry == 'all' or row.get('expiry') == expiry)
                and row.get('option_type') in DEALER_PROFILES.get(profile, {})}

    before, after = rows(reference), rows(current)
    matched, overrides, omitted = [], {}, defaultdict(int)
    for symbol, row in before.items():
        now = after.get(symbol)
        if now is None:
            omitted['missing_current_contract'] += 1
            continue
        if any(row.get(key) != now.get(key) for key in ('expiry', 'strike', 'option_type')):
            omitted['contract_identity_changed'] += 1
            continue
        if row.get('iv_source') != 'alpaca' or now.get('iv_source') != 'alpaca':
            omitted['non_native_iv'] += 1
            continue
        iv = finite(now.get('iv'))
        old_quote, new_quote = timestamp(row.get('quote_timestamp')), timestamp(now.get('quote_timestamp'))
        if old_quote is None or new_quote is None or new_quote < old_quote or not -30 <= (start-old_quote).total_seconds() <= 1800 or not -30 <= (end-new_quote).total_seconds() <= 1800:
            omitted['stale_or_regressed_quote'] += 1
            continue
        if iv is None or not .01 <= iv <= 5:
            omitted['missing_native_iv'] += 1
            continue
        matched.append(row)
        overrides[symbol] = iv * 100
    if not matched:
        raise ValueError('No matching contracts with fresh native Alpaca IV. Waiting for source data; missing contracts are not zero flow.')
    baseline = {**reference, 'by_expiry': {'matched': {'strikes': matched}}}
    move = (current['spot'] / reference['spot'] - 1) * 100
    result = hedge_flow_scenario(baseline, expiry, move, 0, (end-start).total_seconds()/3600,
                                 profile, participation, liquidity_shares, overrides, _exposure_at_target=True)
    total_oi = sum(row['oi'] for row in result['contracts'])
    result['iv_change_pp'] = sum((row['scenario_iv_pct']-row['original_iv_pct'])*row['oi'] for row in result['contracts']) / total_oi
    for row in result['contracts']:
        row['reference_quote_timestamp'] = row['quote_timestamp']
        row['quote_timestamp'] = after[row['contract_symbol']].get('quote_timestamp')
        row['iv_override'] = False
    result['excluded'] = {**dict(omitted), **result['excluded']}
    result.update({
        'mode': 'live', 'snapshot_timestamp': current['timestamp'],
        'reference_timestamp': reference['timestamp'], 'reference_contracts': len(before),
        'added_contracts': len(set(after)-set(before)),
        'quote_newest': current['provenance'].get('quote_newest'),
        'spot_timestamp': current['provenance'].get('spot_timestamp'),
        'reference_spot_timestamp': reference['provenance'].get('spot_timestamp'),
        'feed': current['provenance'].get('feed'),
        'basis': 'Automatic native-IV snapshot comparison on matched contracts. Reference OI, dealer side and participation are frozen; new/missing contracts do not become flow. Exact BSM delta repricing and Shapley attribution use observed spot/IV changes and elapsed capture time, with the reference calendar-DTE approximation. Estimated rehedge of an assumed book, not observed dealer trades. Quotes, IV capture and spot are not synchronized.',
    })
    return result
