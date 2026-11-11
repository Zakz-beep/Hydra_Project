"""Archived underlying price versus entry-known, exact-expiry option references."""
from datetime import date, timedelta
import json
import math
from marketdata_model import levels
from marketdata_provider import number


def valid_bar(raw, session):
    values = {k: number(raw.get(k)) for k in ('o', 'h', 'l', 'c', 'v')}
    if raw.get('date') != session or any(values[k] is None or values[k] <= 0 for k in ('o','h','l','c')):
        return None
    if not values['l'] <= min(values['o'], values['c']) <= max(values['o'], values['c']) <= values['h']:
        return None
    if values['v'] is not None and values['v'] < 0:
        values['v'] = None
    return values


def atm_reference(contracts, spot):
    """Require a paired call/put strike within 2% of entry common spot."""
    calls = {c['strike']: c for c in contracts if c['side'] == 'call'}
    puts = {c['strike']: c for c in contracts if c['side'] == 'put'}
    strikes = sorted(set(calls) & set(puts), key=lambda k: (abs(k-spot), k))
    if not strikes or abs(strikes[0]/spot-1) > .02:
        return None
    k = strikes[0]; c, p = calls[k], puts[k]
    return dict(strike=k, iv=math.sqrt((c['iv']**2+p['iv']**2)/2),
                symbols=[c['symbol'],p['symbol']], quote_times=[c['updated'],p['updated']])


def condition(rows, index, walls, entry, expiry, tolerance=.35):
    """Descriptive heuristic against frozen entry walls; no inferred dealer causality."""
    row = rows[index]; bar = row['bar']; session = row['date']
    result = dict(code='unclassified', reason='No usable entry wall.', wall=None, distance_pct=None)
    if session < entry:
        return {**result, 'code':'context', 'reason':'Before entry; future entry levels are not evaluated.'}
    if session == entry:
        return {**result, 'code':'entry', 'reason':'Entry EOD snapshot; no same-day wall reaction is inferred.'}
    if not bar:
        return {**result, 'code':'missing', 'reason':'Missing or invalid archived OHLC.'}
    cw, pw = walls['call_wall'], walls['put_wall']
    candidates = [x for x in (cw,pw) if x is not None]
    if not candidates:
        return result
    wall = min(candidates, key=lambda x: abs(bar['c']/x-1))
    result.update(wall=wall, distance_pct=(bar['c']/wall-1)*100)
    # Three consecutive exchange sessions AFTER entry, without filling any gap.
    recent = rows[max(0,index-2):index+1]
    near = lambda b: abs(b['c']/wall-1)*100 <= tolerance
    quiet = lambda b: (b['h']-b['l'])/wall*100 <= 1
    dte = (date.fromisoformat(expiry)-date.fromisoformat(session)).days
    if 0 <= dte <= 3 and len(recent)==3 and all(r['date']>entry and r['bar'] and near(r['bar']) and quiet(r['bar']) for r in recent):
        return {**result, 'code':'pinning_candidate', 'reason':'≤3 DTE; three consecutive post-entry closes within ±0.35% of one entry wall; each daily range ≤1% of that wall.'}
    if cw is not None and pw is not None and cw <= pw:
        return {**result, 'code':'overlapping_walls', 'reason':'Call wall ≤ put wall. No ordered support/resistance corridor is inferred.'}
    previous = rows[index-1]['bar'] if index>0 else None
    if cw is not None and bar['c'] > cw*(1+tolerance/100):
        crossing = previous is not None and previous['c'] <= cw*(1+tolerance/100)
        return {**result, 'code':'call_breakout' if crossing else 'above_call_wall', 'reason':'Close > entry call wall +0.35%.' + (' Prior session confirms the crossing.' if crossing else ' No fresh crossing confirmed.')}
    if pw is not None and bar['c'] < pw*(1-tolerance/100):
        crossing = previous is not None and previous['c'] >= pw*(1-tolerance/100)
        return {**result, 'code':'put_breakdown' if crossing else 'below_put_wall', 'reason':'Close < entry put wall −0.35%.' + (' Prior session confirms the crossing.' if crossing else ' No fresh crossing confirmed.')}
    if near(bar):
        return {**result, 'code':'wall_test', 'reason':'Close within ±0.35% of an entry wall; pinning criteria not met.'}
    if cw is not None and pw is not None and pw < bar['c'] < cw:
        return {**result, 'code':'inside_walls', 'reason':'Close between entry put and call walls; this alone does not establish a range or a pin.'}
    return {**result, 'reason':'Price is outside the defined wall-test/corridor thresholds.'}


def build_price_context(day, cfg, expiry):
    from marketdata_history import database, calendar_for
    cal = calendar_for(date.fromisoformat(day['date']).year)
    start = (date.fromisoformat(day['date'])-timedelta(days=30)).isoformat()
    dates = [x.date().isoformat() for x in cal.sessions_in_range(start,cfg['exit_date'])]
    contracts = [c for c in day['contracts'] if c['expiry']==expiry]
    # Universe has already been reconstructed before applying actual-expiry scope.
    walls = levels(contracts,day['spot'],cfg)
    atm = atm_reference(contracts,day['spot']) if contracts and day['spot'] else None
    captured = {}; bars = {}
    with database() as conn:
        for r in conn.execute('SELECT day,captured,body FROM prices WHERE ticker=? AND day BETWEEN ? AND ?', (cfg['ticker'],start,cfg['exit_date'])):
            bars[r['day']] = valid_bar(json.loads(r['body']),r['day'])
            captured[r['day']] = r['captured']
    entry_bar = bars.get(day['date'])
    anchor = entry_bar['c'] if entry_bar else None
    aligned = bool(anchor and day['spot'] and abs(anchor/day['spot']-1)<=.005)
    # Stock close anchors BOTH expected and realized moves; chain spot is never silently substituted.
    usable_atm = atm if aligned else None
    entry_close = cal.session_close(day['date'])
    def expected(session):
        if not usable_atm or not cal.is_session(session):
            return None
        years = max(0,(cal.session_close(session)-entry_close).total_seconds()/31536000)
        return anchor*usable_atm['iv']*math.sqrt(years)
    rows = []
    for session in dates:
        bar = bars.get(session)
        future = session >= day['date']
        em = expected(session) if future else None
        move = bar['c']-anchor if future and bar and anchor else None
        rows.append(dict(date=session,bar=bar,captured_at=captured.get(session),
            dte=(date.fromisoformat(expiry)-date.fromisoformat(session)).days,
            expected_move=em,upper=anchor+em if em is not None else None,lower=max(0,anchor-em) if em is not None else None,
            realized_move=move,realized_pct=move/anchor*100 if move is not None else None,
            move_ratio=abs(move)/em if move is not None and em is not None and em>0 else None))
    for i,row in enumerate(rows):
        row['condition'] = condition(rows,i,walls,day['date'],expiry)
    target = next((r for r in rows if r['date']==cfg['exit_date']),None)
    post = [r for r in rows if r['date']>day['date']]
    complete = bool(anchor and post and all(r['bar'] for r in post) and target and target['bar'])
    max_up = max([0.]+[r['bar']['h']-anchor for r in post]) if complete else None
    max_down = min([0.]+[r['bar']['l']-anchor for r in post]) if complete else None
    warnings = [
        'Walls, gamma flip and max pain are frozen at entry EOD for the selected actual expiry, not daily updated levels or observed dealer positions.',
        'Expected move = entry stock close × paired ATM IV × sqrt(elapsed close-to-close seconds / 31536000). IV is fixed at entry; no scenario IV shift is used. This is a 1σ scale proxy, not a calibrated 68% prediction interval or an option breakeven.',
        'Realized move is the signed change in underlying close over the same horizon, not realized volatility or option P&L. Historical option P&L is displayed separately.',
        'Pinning candidate is a descriptive EOD heuristic. Daily OHLC cannot confirm intraday pinning, dealer hedging, exercise or assignment. Revisions/delivery delay mean the archive is not certified vintage-correct.',
        'OHLC is unadjusted daily regular-session data. Missing prices remain gaps. Entry-day high/low is excluded from post-entry excursions. No extra provider requests or credits.'
    ]
    if not anchor: warnings.append('Entry stock close is missing: expected and realized moves are unavailable.')
    elif not aligned: warnings.append('Entry stock close differs from chain common spot by >0.5%: expected move is unavailable.')
    if not atm: warnings.append('No eligible paired call/put strike within 2% of entry chain spot: expected move is unavailable.')
    return dict(version='entry-options-price-context-v1',entry_date=day['date'],exit_date=cfg['exit_date'],expiry=expiry,
        anchor=anchor,chain_spot=day['spot'],aligned=aligned,entry_price_capture=captured.get(day['date']),
        levels=walls,levels_capture=day['captured_at'],contracts_used=len(contracts),atm=usable_atm,
        expiry_expected_move=expected(expiry),rows=rows,target=target,
        missing_sessions=sum(r['bar'] is None for r in rows if r['date']>=day['date']),
        max_up=max_up,max_down=max_down,excursions_complete=complete,warnings=warnings)
