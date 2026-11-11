"""Local archived option marks and European scenario payoffs; never places orders."""
from datetime import date
import json
import numpy as np
from scipy.special import ndtr
from marketdata_model import price
from marketdata_provider import chain_rows, instant, number, NY

VERSION = 'historical-options-strategy-v3'
GREEK_KEYS = ('delta', 'vega', 'theta', 'rho', 'gamma', 'vanna', 'volga', 'charm')


def leg_greeks(c, spot, cfg, scenario=True):
    """Signed position sensitivities. Vol/rate bumps are percentage points; time is elapsed days."""
    t = c['t'] - (cfg['elapsed_days']/365 if scenario else 0)
    iv = c['iv'] + (cfg['iv_shift_pp']/100 if scenario else 0)
    if t <= 1e-12 or spot <= 0:
        return dict.fromkeys(GREEK_KEYS)
    if not .00001 <= iv <= 5:
        raise ValueError('Scenario IV is outside the supported range.')
    k, r, q = c['strike'], cfg['rate'], cfg['dividend_yield']
    root = np.sqrt(t)
    d1 = (np.log(spot/k)+(r-q+.5*iv*iv)*t)/(iv*root)
    d2 = d1-iv*root
    disc, df = np.exp(-q*t), np.exp(-r*t)
    phi = np.exp(-.5*d1*d1)/np.sqrt(2*np.pi)
    call = c['side'] == 'call'
    delta = disc*(ndtr(d1) if call else ndtr(d1)-1)
    vega = spot*disc*phi*root
    theta = -spot*disc*phi*iv/(2*root)
    theta += (q*spot*disc*ndtr(d1)-r*k*df*ndtr(d2)) if call else (-q*spot*disc*ndtr(-d1)+r*k*df*ndtr(-d2))
    rho = k*t*df*(ndtr(d2) if call else -ndtr(-d2))
    d1_dt = ((r-q+.5*iv*iv)*t-np.log(spot/k))/(2*iv*t**1.5)
    raw = dict(delta=delta, vega=vega/100, theta=theta/365, rho=rho/100,
               gamma=disc*phi/(spot*iv*root), vanna=-disc*phi*d2/iv/100,
               volga=vega*d1*d2/iv/10000, charm=(q*delta-disc*phi*d1_dt)/365)
    return {key: float(value*c['quantity']*100) for key, value in raw.items()}


def position_greeks(legs, spot, cfg, scenario=True):
    rows = [leg_greeks(c, spot, cfg, scenario) for c in legs]
    return {key: None if any(row[key] is None for row in rows) else sum(row[key] for row in rows)
            for key in GREEK_KEYS}


def premium(c, quantity, basis, entry):
    if basis == 'mid':
        return (c['bid'] + c['ask']) / 2
    # Buy at ask / sell at bid; reverse the direction when liquidating.
    return c['ask'] if (quantity > 0) == entry else c['bid']


def expiry_pnl(legs, spot, cost):
    return sum(x['quantity'] * 100 * max(spot-x['strike'] if x['side']=='call' else x['strike']-spot, 0) for x in legs)-cost


def expiry_risk(legs, cost):
    # A same-expiry portfolio is piecewise linear; evaluate all kinks and its tail.
    knots=sorted({0., *[x['strike'] for x in legs]})
    ys=[expiry_pnl(legs,s,cost) for s in knots]
    slope=100*sum(x['quantity'] for x in legs if x['side']=='call')
    roots=[]; intervals=[]
    for a,b,ya,yb in zip(knots,knots[1:],ys,ys[1:]):
        if abs(ya)<1e-8 and abs(yb)<1e-8: intervals.append([a,b])
        elif ya*yb<0: roots.append(a-ya*(b-a)/(yb-ya))
        if abs(ya)<1e-8: roots.append(a)
    if abs(ys[-1])<1e-8: roots.append(knots[-1])
    if slope and -ys[-1]/slope>0: roots.append(knots[-1]-ys[-1]/slope)
    if not slope and abs(ys[-1])<1e-8: intervals.append([knots[-1],None])
    return dict(max_profit=None if slope>0 else max(0.,max(ys)),
                max_loss=None if slope<0 else max(0.,-min(ys)),
                unlimited_profit=slope>0,unlimited_loss=slope<0,
                breakevens=sorted(set(round(x,6) for x in roots)),breakeven_intervals=intervals)


def prepare(spec, contracts, cfg):
    legs=[]
    for leg in spec['legs']:
        c=contracts[leg['symbol']]
        legs.append({**c,'quantity':leg['quantity'],'entry_price':premium(c,leg['quantity'],cfg['pricing'],True)})
    fees=sum(abs(x['quantity']) for x in legs)*cfg['fee_per_contract']
    debit=sum(x['entry_price']*x['quantity']*100 for x in legs)
    return dict(name=spec['name'],legs=legs,entry_premium=debit,entry_fee=fees,
                entry_cashflow=-debit-fees,round_trip_fees=2*fees,
                risk=expiry_risk(legs,debit+2*fees))


def model_curve(strategy, grid, cfg):
    cost=strategy['entry_premium']+strategy['round_trip_fees']
    scenario=np.full(len(grid),-cost)
    for c in strategy['legs']:
        t=max(0.,c['t']-cfg['elapsed_days']/365)
        iv=c['iv']+cfg['iv_shift_pp']/100
        if not .00001 <= iv <= 5:
            raise ValueError('IV shift puts a leg outside the supported 0.001%–500% volatility range.')
        if t==0:
            value=np.maximum(grid-c['strike'] if c['side']=='call' else c['strike']-grid,0)
        else:
            value=price(np.maximum(grid,1e-12),c['strike'],t,cfg['rate'],cfg['dividend_yield'],iv,c['side']=='call')
            value=np.where(grid==0,0 if c['side']=='call' else c['strike']*np.exp(-cfg['rate']*t),value)
        scenario+=value*c['quantity']*100
    return [dict(spot=float(s),expiry=expiry_pnl(strategy['legs'],s,cost),scenario=float(v)) for s,v in zip(grid,scenario)]


def valid_mark(row, contract, session, close, max_spread):
    stamp=instant(row.get('updated')); expiry=instant(row.get('expiration'))
    bid,ask=[number(row.get(k)) for k in ('bid','ask')]
    if not stamp or not expiry or row.get('side')!=contract['side'] or number(row.get('strike'))!=contract['strike']:
        return None
    local=stamp.astimezone(NY)
    if expiry.astimezone(NY).date().isoformat()!=contract['expiry'] or expiry<=stamp:
        return None
    if local.date().isoformat()!=session or stamp<close or local.hour*60+local.minute>16*60+15:
        return None
    if bid is None or ask is None or bid<=0 or ask<bid or (ask-bid)/((ask+bid)/2)*100>max_spread:
        return None
    return dict(bid=bid,ask=ask,updated=stamp.isoformat())


def simulate(day, cfg, specs):
    from marketdata_history import database, cached_chain, calendar_for
    from options_price_context import build_price_context
    contracts={c['symbol']:c for c in day['contracts']}
    strategies=[prepare(s,contracts,cfg) for s in specs]
    selected={c['symbol']:c for s in strategies for c in s['legs']}
    expiry=next(iter(selected.values()))['expiry']
    grid=np.unique(np.r_[np.linspace(day['spot']*(1-cfg['range_pct']/100),day['spot']*(1+cfg['range_pct']/100),201),day['spot'],[c['strike'] for c in selected.values()]])
    for s in strategies:
        s['curve']=model_curve(s,grid,cfg)
        s['greeks'] = dict(entry=position_greeks(s['legs'],day['spot'],cfg,False),
                           scenario=position_greeks(s['legs'],day['spot'],cfg))
        for c in s['legs']:
            c['position_greeks'] = dict(entry=leg_greeks(c,day['spot'],cfg,False),
                                        scenario=leg_greeks(c,day['spot'],cfg))
        for point in s['curve']:
            point['greeks'] = position_greeks(s['legs'],point['spot'],cfg)
        s['history']=[]
    cal=calendar_for(date.fromisoformat(day['date']).year)
    dates=[x.date().isoformat() for x in cal.sessions_in_range(day['date'],cfg['exit_date'])]
    with database() as conn:
        for session in dates:
            capture=None;scope=None;marks={};reason=None
            if session==day['date']:
                marks={k:dict(bid=c['bid'],ask=c['ask'],updated=c['updated']) for k,c in selected.items()}
                capture=day['captured_at'];scope=day.get('import_max_dte',cfg['max_dte'])
            elif session>=expiry:
                reason='Expiry EOD is not an observed liquidation quote; use the hypothetical expiry payoff curve.'
            else:
                scope_needed=max(1,(date.fromisoformat(expiry)-date.fromisoformat(session)).days)
                record=cached_chain(conn,cfg['ticker'],session,scope_needed)
                if record is None: reason='No archive covering the selected expiry.'
                else:
                    capture=record['captured'];scope=record['scope']
                    rows=chain_rows(json.loads(record['body']))
                    close=cal.session_close(session).to_pydatetime()
                    seen=set();duplicates=set()
                    for row in rows:
                        symbol=row.get('optionSymbol')
                        if symbol not in selected:continue
                        if symbol in seen:duplicates.add(symbol)
                        seen.add(symbol)
                        if row.get('underlying')!=cfg['ticker']:continue
                        mark=valid_mark(row,selected[symbol],session,close,cfg['max_spread_pct'])
                        if mark:marks[symbol]=mark
                    for symbol in duplicates:marks.pop(symbol,None)
            for s in strategies:
                missing=[c['symbol'] for c in s['legs'] if c['symbol'] not in marks]
                leg_marks=[];pnl=None
                if not missing:
                    for c in s['legs']:
                        mark=marks[c['symbol']];exit_price=premium(mark,c['quantity'],cfg['pricing'],False)
                        leg_marks.append(dict(symbol=c['symbol'],quantity=c['quantity'],**mark,exit_price=exit_price,
                            gross_pnl=(exit_price-c['entry_price'])*c['quantity']*100))
                    pnl=sum(x['gross_pnl'] for x in leg_marks)-s['round_trip_fees']
                s['history'].append(dict(date=session,pnl=pnl,captured_at=capture,import_max_dte=scope,
                    missing_symbols=missing,reason=reason if missing else None,legs=leg_marks))
    for s in strategies:
        s['exit_pnl']=s['history'][-1]['pnl'] if s['history'] and s['history'][-1]['date']==cfg['exit_date'] else None
        s['observed_sessions']=sum(x['pnl'] is not None for x in s['history'])
        s['missing_sessions']=sum(x['pnl'] is None for x in s['history'])
    return dict(version=VERSION,date=day['date'],captured_at=day['captured_at'],spot=day['spot'],expiry=expiry,
                parameters=cfg,strategies=strategies,price_context=build_price_context(day,cfg,expiry),warnings=[
        'Manual hypothetical entry at archived EOD quotes, not a next-session executable signal backtest. No guaranteed fills.',
        'Bid/ask mode buys at ask and sells at bid; midpoint is optimistic. Quantity is contracts, multiplier 100. Fees apply per contract per side.',
        'Historical P&L is hypothetical liquidation from exact archived contract quotes, with round-trip fees. Missing sessions remain gaps, not interpolated prices.',
        'Scenario curve uses European BSM with per-leg entry IV plus the selected shift. It is a model scenario, not a historical observed option price.',
        'Position Greeks use signed contracts times 100, not open interest or dealer sign conventions. Vega/rho are per percentage point, theta/charm per elapsed calendar day, volga per squared IV percentage point. Greeks are unavailable at expiry or nonpositive spot.',
        'Expiry payoff assumes cash-valued intrinsic and the same closing fee; American early exercise, assignment, margin, funding, discrete dividends and corporate actions are not modeled.',
        'Risk bounds are expiry payoffs across nonnegative spot, not margin requirements or guarantees. No probability of profit or strategy edge is inferred.'])
