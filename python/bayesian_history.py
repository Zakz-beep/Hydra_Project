"""Local EOD pattern research. No provider calls, trading instructions or live model."""
from collections import Counter, OrderedDict
from datetime import date, timedelta
from threading import Lock
import hashlib
import json
import math
import numpy as np
from scipy.integrate import quad
from scipy.stats import beta
from options_price_context import atm_reference, valid_bar
from marketdata_model import reconstruct, MODEL_VERSION
from marketdata_provider import chain_rows

VERSION = 'bayesian-options-history-v1'
PATTERNS = {
    'negative_gex': 'Negative gamma proxy', 'positive_gex': 'Positive gamma proxy',
    'put_skew': 'Elevated put skew', 'term_inversion': 'Inverted IV term structure',
    'near_put': 'Near put wall', 'near_call': 'Near call wall',
}
_cache = OrderedDict()
_cache_lock = Lock()


def posterior(outcomes, mean=.5, strength=2):
    n = len(outcomes); wins = sum(outcomes)
    a = mean*strength+wins; b = (1-mean)*strength+n-wins
    return dict(n=n, successes=wins, failures=n-wins, alpha=a, beta=b,
                mean=a/(a+b), interval=beta.ppf([.025,.975],a,b).tolist(),
                empirical=wins/n if n else None)


def contrast(a, b, minimum_lift):
    if not a['n'] or not b['n']:
        return dict(mean=None, interval=None, probability_positive=None, probability_material=None)
    # Seeded posterior draws for difference intervals, quadrature for tail probabilities.
    rng=np.random.default_rng(1709)
    diff=rng.beta(a['alpha'],a['beta'],40000)-rng.beta(b['alpha'],b['beta'],40000)
    def probability(margin):
        value=quad(lambda p: beta.pdf(p,a['alpha'],a['beta'])*beta.cdf(p-margin,b['alpha'],b['beta']),
                   margin,1,epsabs=1e-8,limit=150)[0]
        return min(1.,max(0.,value))
    return dict(mean=a['mean']-b['mean'], interval=np.quantile(diff,[.025,.975]).tolist(),
                probability_positive=probability(0), probability_material=probability(minimum_lift))


def select_expiry(day, target, tolerance):
    dates=[x['expiry'] for x in day['expiries']]
    ranked=sorted(dates,key=lambda e:(abs((date.fromisoformat(e)-date.fromisoformat(day['date'])).days-target),e))
    if not ranked or abs((date.fromisoformat(ranked[0])-date.fromisoformat(day['date'])).days-target)>tolerance:
        return None
    return ranked[0]


def features(day, cfg):
    out=dict(expiry=None, short_expiry=None, atm_iv=None, short_iv=None, skew_pp=None,
             term_pp=None, gex=None, call_wall=None, put_wall=None, spot=day['spot'],
             contracts=day['contracts_used'], oi_coverage=day['oi_coverage'], reason=None)
    if day['contracts_used']<cfg['min_contracts'] or day['oi_coverage'] is None or day['oi_coverage']<cfg['min_coverage']:
        return {**out,'reason':'Insufficient modeled contracts / OI coverage'}
    expiry=select_expiry(day,cfg['tenor_days'],cfg['tenor_tolerance'])
    if not expiry:return {**out,'reason':'No actual expiry within reference tenor tolerance'}
    contracts=[c for c in day['contracts'] if c['expiry']==expiry]
    if len(contracts)<cfg['min_expiry_contracts']:
        return {**out,'reason':'Too few eligible contracts in reference expiry'}
    level=next(e for e in day['expiries'] if e['expiry']==expiry)
    out.update(expiry=expiry, gex=level['gex'],call_wall=level['call_wall'],put_wall=level['put_wall'])
    atm=atm_reference(contracts,day['spot'])
    out['atm_iv']=atm['iv'] if atm else None
    wings=[]
    for side in ('put','call'):
        choices=sorted([c for c in contracts if c['side']==side and (c['strike']<day['spot'] if side=='put' else c['strike']>day['spot'])],
                       key=lambda c:(abs(abs(c['delta'])-.25),c['strike']))
        wings.append(choices[0]['iv'] if choices and abs(abs(choices[0]['delta'])-.25)<=.05 else None)
    if all(v is not None for v in wings):out['skew_pp']=(wings[0]-wings[1])*100
    short=select_expiry(day,7,3)
    if short and short<expiry:
        short_rows=[c for c in day['contracts'] if c['expiry']==short]
        ref=atm_reference(short_rows,day['spot']) if len(short_rows)>=cfg['min_expiry_contracts'] else None
        if ref:
            out.update(short_expiry=short,short_iv=ref['iv'])
            if out['atm_iv'] is not None:out['term_pp']=(ref['iv']-out['atm_iv'])*100
    return out


def matches(f,cfg):
    valid=f['reason'] is None
    return {
        'negative_gex': f['gex']<0 if valid and f['gex'] is not None else None,
        'positive_gex': f['gex']>0 if valid and f['gex'] is not None else None,
        'put_skew': f['skew_pp']>=cfg['skew_threshold_pp'] if valid and f['skew_pp'] is not None else None,
        'term_inversion': f['term_pp']>=cfg['term_threshold_pp'] if valid and f['term_pp'] is not None else None,
        'near_put': abs(f['spot']/f['put_wall']-1)*100<=cfg['wall_distance_pct'] if valid and f['put_wall'] else None,
        'near_call': abs(f['spot']/f['call_wall']-1)*100<=cfg['wall_distance_pct'] if valid and f['call_wall'] else None,
    }


def cached_features(ticker, session, captured, scope, body_hash, body, settings):
    from marketdata_history import calendar_for
    key=(MODEL_VERSION,VERSION,ticker,session,captured,scope,body_hash,settings)
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    cfg=json.loads(settings)
    day=reconstruct(chain_rows(json.loads(body)),ticker,session,calendar_for(int(session[:4])).session_close(session).to_pydatetime(),cfg)
    result=features(day,cfg)
    with _cache_lock:
        _cache[key]=result
        while len(_cache)>512:_cache.popitem(last=False)
    return result


def evaluate_pattern(ledger, key, cfg):
    usable=[r for r in ledger if r['sampled'] and r['status']=='observed' and r['matches'].get(key) is not None]
    yes=[r['outcome'] for r in usable if r['matches'][key]]
    no=[r['outcome'] for r in usable if not r['matches'][key]]
    args=(cfg['prior_mean'],cfg['prior_strength'])
    matched=posterior(yes,*args); control=posterior(no,*args); baseline=posterior(yes+no,*args)
    predictions=[]
    for row in ledger:
        if not row['sampled'] or row['matches'].get(key) is None:continue
        # Strict inequality: even a label ending at today's close is not used today.
        past=[r for r in usable if r['end_date']<row['date']]
        group=[r['outcome'] for r in past if r['matches'][key]==row['matches'][key]]
        post=posterior(group,*args); base=posterior([r['outcome'] for r in past],*args)
        scored=row['status']=='observed' and len(past)>=cfg['warmup'] and len(group)>=cfg['min_group']
        predictions.append(dict(date=row['date'],end_date=row['end_date'],matched=row['matches'][key],
            probability=post['mean'],interval=post['interval'],baseline=base['mean'],outcome=row['outcome'],
            train_n=len(past),group_n=len(group),scored=scored))
    scored=[p for p in predictions if p['scored']]
    def score(key, logarithmic=False):
        if not scored:return None
        if logarithmic:return float(np.mean([-p['outcome']*math.log(p[key])-(1-p['outcome'])*math.log1p(-p[key]) for p in scored]))
        return float(np.mean([(p[key]-p['outcome'])**2 for p in scored]))
    brier=score('probability'); base_brier=score('baseline')
    calibration=[]
    for i in range(5):
        rows=[p for p in scored if i/5<=p['probability']<(i+1)/5]
        calibration.append(dict(low=i/5,high=(i+1)/5,n=len(rows),predicted=float(np.mean([p['probability'] for p in rows])) if rows else None,
            observed=float(np.mean([p['outcome'] for p in rows])) if rows else None))
    lift=contrast(matched,control,cfg['minimum_lift_pp']/100)
    verdict='insufficient' if min(len(yes),len(no))<cfg['min_group'] else 'positive_association' if lift['interval'][0]>0 else 'negative_association' if lift['interval'][1]<0 else 'uncertain'
    grid=np.linspace(.001,.999,151)
    densities=[dict(p=float(x),prior=float(beta.pdf(x,args[0]*args[1],(1-args[0])*args[1])),
        matched=float(beta.pdf(x,matched['alpha'],matched['beta'])),control=float(beta.pdf(x,control['alpha'],control['beta']))) for x in grid]
    sensitivity=[]
    for strength in sorted(set([2.,10.,20.,cfg['prior_strength']])):
        a=posterior(yes,cfg['prior_mean'],strength); b=posterior(no,cfg['prior_mean'],strength)
        sensitivity.append(dict(strength=strength,matched=a['mean'],control=b['mean'],interval=a['interval'],lift=a['mean']-b['mean'] if yes and no else None))
    return dict(key=key,name=PATTERNS.get(key,'Combined pattern (AND)'),matched=matched,control=control,baseline=baseline,lift=lift,
        verdict=verdict,density=densities,sensitivity=sensitivity,predictions=predictions,calibration=calibration,
        eligible_n=len(usable),unknown_n=sum(r['sampled'] and r['matches'].get(key) is None for r in ledger),
        walk_forward=dict(n=len(scored),brier=brier,baseline_brier=base_brier,log_loss=score('probability',True),baseline_log_loss=score('baseline',True),
                          brier_skill=1-brier/base_brier if brier is not None and base_brier else None))


def run(req):
    from marketdata_history import database, cached_chain, calendar_for
    # A 730-day window plus a forward target can cross into start_year+3.
    cfg=req.model_dump(mode='json'); cal=calendar_for(req.start.year+1)
    dates=[d.date().isoformat() for d in cal.sessions_in_range(cfg['start'],cfg['end'])]
    settings=json.dumps({k:cfg[k] for k in ('min_dte','max_dte','weekday','rate','dividend_yield','min_oi','max_spread_pct','min_coverage','min_contracts','tenor_days','tenor_tolerance','min_expiry_contracts')},sort_keys=True)
    ledger=[]; captures=[]
    with database() as conn:
        prices={r['day']:(valid_bar(json.loads(r['body']),r['day']),r['captured']) for r in conn.execute('SELECT * FROM prices WHERE ticker=? AND day BETWEEN ? AND ?',(cfg['ticker'],cfg['start'],cfg['end']))}
        for i,session in enumerate(dates):
            next_dates=[d.date().isoformat() for d in cal.sessions_window(session,cfg['horizon']+1)][1:]
            record=cached_chain(conn,cfg['ticker'],session,cfg['max_dte'])
            row=dict(date=session,entry_date=next_dates[0],end_date=next_dates[-1],sampled=i%cfg['horizon']==0,
                     status='missing_chain',features=None,matches={k:None for k in PATTERNS},outcome=None,
                     return_pct=None,expected_move_pct=None,price_captures=[],chain_capture=None,scope=None)
            if record:
                digest=hashlib.sha256(record['body'].encode()).hexdigest()
                f=cached_features(cfg['ticker'],session,record['captured'],record['scope'],digest,record['body'],settings)
                row.update(features=f,matches=matches(f,cfg),chain_capture=record['captured'],scope=record['scope'])
                captures.append(dict(date=session,captured_at=record['captured'],scope=record['scope'],sha256=digest))
                if f['reason']:row['status']='quality_excluded'
                elif next_dates[-1]>cfg['end']:row['status']='pending_horizon'
                elif any(d not in prices or prices[d][0] is None for d in next_dates):row['status']='missing_price_path'
                else:
                    entry=prices[next_dates[0]][0]['o']; close=prices[next_dates[-1]][0]['c']
                    ret=100*(close/entry-1)
                    seconds=(cal.session_close(next_dates[-1])-cal.session_open(next_dates[0])).total_seconds()
                    em=f['atm_iv']*math.sqrt(seconds/31536000)*100 if f['atm_iv'] and f['expiry']>=next_dates[-1] else None
                    row.update(return_pct=ret,expected_move_pct=em,price_captures=[dict(date=d,captured_at=prices[d][1]) for d in next_dates],status='observed')
                    if cfg['outcome']=='up':row['outcome']=int(ret>cfg['move_threshold_pct'])
                    elif cfg['outcome']=='down':row['outcome']=int(ret < -cfg['move_threshold_pct'])
                    elif em is not None:row['outcome']=int(abs(ret)>cfg['em_multiple']*em)
                    else:row['status']='missing_expected_move'
            if cfg['condition_b']:
                a=row['matches'][cfg['condition_a']]; b=row['matches'][cfg['condition_b']]
                row['matches']['combined']=a and b if a is not None and b is not None else None
            ledger.append(row)
    keys=list(PATTERNS)+(['combined'] if cfg['condition_b'] else [])
    return dict(version=VERSION,reconstruction_version=MODEL_VERSION,parameters=cfg,requested_sessions=len(dates),
        sampled_sessions=sum(r['sampled'] for r in ledger),status_counts=dict(Counter(r['status'] for r in ledger)),
        patterns=[evaluate_pattern(ledger,k,cfg) for k in keys],ledger=ledger,captures=captures,
        warnings=[
            'Historical research only. No live Alpaca input, provider request, automatic import or trading execution.',
            'Hypothesis: an event probability differs when a specified EOD condition holds. Beta prior updates with successes/failures; posterior is conditional on this model, not guaranteed accuracy.',
            'Signal uses EOD D; target is underlying return from next XNYS open through the H-th subsequent session close. This is not options P&L, realized volatility, or a fill simulation.',
            'One candidate every H exchange sessions, anchored at the window start, prevents overlapping target windows. Gaps are not replaced; serial dependence and nonstationarity can still make intervals optimistic.',
            'Controls are disjoint non-matching observations with the same available features/target. All-observation baseline is descriptive; lift compares matched versus control, never a nested baseline.',
            'Walk-forward updates use labels ending strictly before each signal date. Warmup and per-group minimums gate scoring. This remains retrospective, not vintage-correct: source revisions and historical-plan delivery delays are not simulated.',
            'Fixed thresholds avoid full-sample quantile fitting, but trying patterns/thresholds after seeing outcomes creates selection bias. No multiple-testing correction, calibrated edge or automatic promotion to live trading.',
            'Reference expiry is nearest requested calendar tenor within tolerance; no constant-maturity interpolation. Near-25-delta skew uses OTM wings with absolute delta 0.20–0.30. Missing wings/expiries stay unavailable.',
            'Short tenor is 7 ±3 calendar days, strictly before reference expiry. ATM IV uses a paired strike within 2% of chain spot. IV/Greeks are European BSM reconstructions with assumed r/q; GEX is a sign-convention proxy, not dealer inventory.',
            'Expected move target uses entry-known reference ATM IV times sqrt(next-open to target-close ACT/365). Reference expiry must cover the target. It is a scale proxy, not a calibrated 68% interval.',
            'Unadjusted underlying prices are not corporate-action reconciled. OI is provider pre-session settlement information, not observed opening flow. Eligible-chain coverage is not exchange-wide completeness.',
            '95% equal-tail Beta credible intervals; difference intervals use 40,000 seeded posterior draws. Prior sensitivity keeps the same prior mean. Prior-only distributions are explicitly shown when n=0.',
        ])
