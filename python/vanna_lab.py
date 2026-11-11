"""Read-only vanna scenarios and a bounded, indicative single-contract IV watch."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import math
import re
import time

from alpaca_options import AlpacaOptionsProvider, DATA_URL, NY, OptionsDataError, finite, timestamp
from Greeks import bsm_greeks, implied_vol_from_mid, RISK_FREE_RATE
from options_workspace import contract_symbol


PROFILES = {
    'short_puts': {'put': -1},
    'short_calls': {'call': -1},
    'short_both': {'put': -1, 'call': -1},
    'long_puts': {'put': 1},
}


def vanna_scenario(snapshot: dict, expiry: str, shock_pp: float, profile: str, participation: float) -> dict:
    """Exact fixed-spot delta repricing; signed dealer inventory is an explicit assumption."""
    if profile not in PROFILES or not math.isfinite(shock_pp) or not -20 <= shock_pp <= 20:
        raise ValueError('Invalid dealer profile or IV shock.')
    if not math.isfinite(participation) or not 0 < participation <= 1:
        raise ValueError('Assumed OI participation must be above 0 and at most 100%.')
    if snapshot.get('data_source') != 'live' or snapshot.get('provenance', {}).get('provider') != 'alpaca':
        raise ValueError('Vanna scenario requires a provider-backed Alpaca snapshot.')
    spot = finite(snapshot.get('spot'))
    if spot is None or spot <= 0:
        raise ValueError('Snapshot spot is unavailable.')
    rate = finite(snapshot.get('provenance', {}).get('risk_free_rate'))
    rate = RISK_FREE_RATE if rate is None else rate
    rows = {}
    for bucket in snapshot.get('by_expiry', {}).values():
        for row in bucket.get('strikes', []):
            if expiry != 'all' and row.get('expiry') != expiry:
                continue
            side = row.get('option_type')
            if side not in PROFILES[profile]:
                continue
            key = (row.get('expiry'), side, row.get('strike'))
            rows[key] = row
    if not rows:
        raise ValueError('No eligible contracts for the selected expiry and dealer assumption.')
    groups = defaultdict(lambda: {'shares': 0.0, 'contracts': 0, 'oi': 0})
    excluded = 0
    selected = 0
    for row in rows.values():
        base_iv = finite(row.get('iv'))
        strike = finite(row.get('strike'))
        oi = finite(row.get('oi'))
        dte = finite(row.get('dte'))
        if any(v is None for v in (base_iv, strike, oi, dte)) or strike <= 0 or oi <= 0:
            excluded += 1
            continue
        shifted_iv = base_iv + shock_pp / 100
        if not .01 <= shifted_iv <= 5:
            excluded += 1
            continue
        t = max(dte, .5) / 365
        side = row['option_type']
        delta_before = bsm_greeks(spot, strike, t, rate, base_iv, side)['delta']
        delta_after = bsm_greeks(spot, strike, t, rate, shifted_iv, side)['delta']
        # Hedge is the negative of the *assumed* dealer option delta change.
        hedge_shares = -PROFILES[profile][side] * (delta_after - delta_before) * oi * 100 * participation
        key = (row['expiry'], strike)
        groups[key]['shares'] += hedge_shares
        groups[key]['contracts'] += 1
        groups[key]['oi'] += int(oi)
        selected += 1
    if not selected:
        raise ValueError('No contracts remain after the scenario IV bounds check.')
    heat = [
        {'expiry': exp, 'strike': strike, 'hedge_shares': round(item['shares']),
         'hedge_notional': round(item['shares'] * spot), 'contracts': item['contracts'], 'oi': item['oi']}
        for (exp, strike), item in groups.items()
    ]
    heat.sort(key=lambda item: (-abs(item['hedge_shares']), item['expiry'], item['strike']))
    total_shares = sum(item['shares'] for item in groups.values())
    by_expiry = defaultdict(float)
    for (exp, _), item in groups.items():
        by_expiry[exp] += item['shares']
    return {
        'ticker': snapshot['ticker'], 'snapshot_timestamp': snapshot['timestamp'], 'spot': spot,
        'expiry': expiry, 'shock_pp': shock_pp, 'profile': profile, 'participation': participation,
        'total_hedge_shares': round(total_shares), 'total_hedge_notional': round(total_shares * spot),
        'peak_strike': heat[0], 'hotspots': heat[:15],
        'by_expiry': [{'expiry': exp, 'hedge_shares': round(value), 'hedge_notional': round(value * spot)}
                      for exp, value in sorted(by_expiry.items())],
        'eligible_contracts': selected, 'excluded_by_scenario': excluded,
        'quote_newest': snapshot.get('provenance', {}).get('quote_newest'),
        'oi_dates': snapshot.get('provenance', {}).get('oi_dates', []),
        'basis': 'Exact BSM delta repricing at fixed spot/time; OI participation and dealer side are user assumptions, not observed positions or trades.',
    }


@lru_cache(maxsize=128)
def _watch_cached(symbol: str, slot: int, feed: str, stock_feed: str) -> dict:
    provider = AlpacaOptionsProvider()
    if provider.feed != feed or provider.stock_feed != stock_feed:
        raise OptionsDataError('Feed changed during IV watch. Restart the Greeks service.', 503)
    now = datetime.now(timezone.utc)
    deadline = time.monotonic() + 20
    root = re.fullmatch(r'([A-Z][A-Z0-9.]{0,5})(\d{6})([CP])(\d{8})', symbol).group(1)
    option = provider._get(DATA_URL, '/v1beta1/options/snapshots', {'symbols': symbol, 'feed': feed}, deadline)
    stock = provider._get(DATA_URL, f'/v2/stocks/{root}/snapshot', {'feed': stock_feed}, deadline)
    snap = (option.get('snapshots') or {}).get(symbol) or {}
    q = snap.get('latestQuote') or {}
    bid, ask, quote_at = finite(q.get('bp')), finite(q.get('ap')), timestamp(q.get('t'))
    trade = stock.get('latestTrade') or {}
    spot, spot_at = finite(trade.get('p')), timestamp(trade.get('t'))
    result = {'symbol': symbol, 'feed': feed, 'stock_feed': stock_feed,
              'captured_at': now.isoformat(), 'quote_timestamp': quote_at.isoformat() if quote_at else None,
              'spot_timestamp': spot_at.isoformat() if spot_at else None,
              'spot': spot, 'bid': bid, 'ask': ask, 'iv': None,
              'native_iv': finite(snap.get('impliedVolatility')), 'reason': None,
              'basis': 'BSM IV inverted from an indicative quote midpoint and IEX spot; not native streaming IV.'}
    if (bid is None or ask is None or bid <= 0 or ask < bid or quote_at is None or
        spot is None or spot <= 0 or spot_at is None or
        quote_at > now + timedelta(minutes=1) or spot_at > now + timedelta(minutes=1) or
        now - quote_at > timedelta(minutes=2) or now - spot_at > timedelta(minutes=2) or
        abs((quote_at - spot_at).total_seconds()) > 120):
        result['reason'] = 'No recent, aligned two-sided option quote and underlying trade.'
        return result
    mid = (bid + ask) / 2
    if (ask - bid) / mid > .30:
        result['reason'] = 'Indicative quote spread exceeds 30% of midpoint.'
        return result
    expiry = datetime.strptime(symbol[len(root):len(root)+6], '%y%m%d').date()
    today = now.astimezone(NY).date()
    if expiry < today or (expiry == today and now.astimezone(NY).hour >= 16):
        result['reason'] = 'Selected contract is expired or past the standard close.'
        return result
    strike = int(symbol[-8:]) / 1000
    side = 'call' if symbol[-9] == 'C' else 'put'
    t = max((expiry - today).days, .5) / 365
    iv = implied_vol_from_mid(mid, spot, strike, t, RISK_FREE_RATE, side)
    if iv is None:
        result['reason'] = 'Midpoint cannot be repriced within the BSM 1–500% IV range.'
        return result
    result['iv'] = round(iv, 6)
    result['mid'] = round(mid, 4)
    return result


def iv_watch(symbol: str) -> dict:
    symbol = contract_symbol(symbol)
    provider = AlpacaOptionsProvider()
    return _watch_cached(symbol, int(time.time() // 15), provider.feed, provider.stock_feed)
