"""European Heston/BSM comparison on one immutable historical quote universe."""
from functools import lru_cache
import json
import threading
import time
import numpy as np
from scipy.optimize import least_squares
from marketdata_model import levels

VERSION = 'heston-gex-v1'
LOCK = threading.Lock()
NAMES = ('v0', 'kappa', 'theta', 'xi', 'rho')
LOW = np.array([.0025, .05, .0025, .02, -.95])
HIGH = np.array([1., 15., 1., 2., .95])


class Unavailable(ValueError):
    pass


class Pricer:
    """Exact remaining-year fractions; no changes to global evaluation date."""
    def __init__(self, spot, rate, dividend, parameters):
        import QuantLib as ql
        self.ql = ql
        reference = ql.Date(1, 1, 2020)
        dc = ql.Actual365Fixed()
        self.rate, self.dividend = rate, dividend
        self.quote = ql.SimpleQuote(spot)
        risk = ql.YieldTermStructureHandle(ql.FlatForward(reference, rate, dc))
        div = ql.YieldTermStructureHandle(ql.FlatForward(reference, dividend, dc))
        v0, kappa, theta, xi, rho = parameters
        self.model = ql.HestonModel(ql.HestonProcess(risk, div, ql.QuoteHandle(self.quote), v0, kappa, theta, xi, rho))
        self.surface = ql.HestonBlackVolSurface(ql.HestonModelHandle(self.model))

    def set_parameters(self, p):
        v0, kappa, theta, xi, rho = p
        self.model.setParams(self.ql.Array([theta, kappa, xi, rho, v0]))

    def price(self, spot, strike, t, call=True):
        self.quote.setValue(float(spot))
        iv = self.surface.blackVol(float(t), float(strike), True)
        value = self.ql.blackFormula(self.ql.Option.Call if call else self.ql.Option.Put,
            float(strike), float(spot*np.exp((self.rate-self.dividend)*t)), float(iv*np.sqrt(t)), float(np.exp(-self.rate*t)))
        if not np.isfinite(value) or value < 0:
            raise Unavailable('Non-finite Heston price; comparison withheld.')
        return float(value)

    def gamma(self, spot, strike, t, bump=.001):
        h = spot*bump
        return (self.price(spot+h,strike,t)-2*self.price(spot,strike,t)+self.price(spot-h,strike,t))/(h*h)


def universe(day):
    spot=day['spot']
    if not spot: return []
    # Shared research universe for BOTH models. Near expiry and deep tails
    # remain outside this first calibration release, explicitly reported.
    return [c for c in day['contracts'] if 7/365 <= c['t'] <= 90/365 and abs(c['strike']/spot-1)<=.2 and .02<=abs(c['delta'])<=.98]


def sample_contracts(rows, spot):
    groups={}
    for c in rows:
        if (c['strike'] < spot and c['side']!='put') or (c['strike']>=spot and c['side']!='call'): continue
        groups.setdefault(c['expiry'],[]).append(c)
    sample=[]
    for expiry in sorted(groups):
        group=sorted(groups[expiry],key=lambda c:c['strike'])
        sample.extend(group[i] for i in np.unique(np.linspace(0,len(group)-1,min(10,len(group))).astype(int)))
    return sample


def profile(rows):
    values={}
    for c in rows:
        p=values.setdefault(c['strike'],dict(strike=c['strike'],call=0.,put=0.,net=0.))
        p[c['side']]+=c['gex'];p['net']+=c['gex']
    return [values[k] for k in sorted(values)]


def nearest_crossing(x,y,spot):
    roots=[]
    for i in range(len(x)-1):
        if y[i]*y[i+1]<0: roots.append(float(x[i]-y[i]*(x[i+1]-x[i])/(y[i+1]-y[i])))
        elif 0<i<len(x)-1 and y[i]==0 and y[i-1]*y[i+1]<0: roots.append(float(x[i]))
    return min(roots,key=lambda v:abs(v-spot)) if roots else None


def compare(day,cfg):
    rows=universe(day);spot=day['spot'];sample=sample_contracts(rows,spot) if spot else []
    if len(sample)<20 or len({c['expiry'] for c in sample})<2 or len({c['strike'] for c in sample})<8:
        raise Unavailable('Need at least 20 eligible OTM quotes, 8 strikes and 2 actual expiries in the 7–90 day research universe. Widen the imported/analysis scope.')
    start=time.monotonic()
    mid=np.array([(c['bid']+c['ask'])/2 for c in sample])
    scale=np.array([max((c['ask']-c['bid'])/2,.01,spot*.0001) for c in sample])
    base=float(np.clip(np.median([c['iv'] for c in sample])**2,.005,.8))
    pricer=Pricer(spot,cfg['rate'],cfg['dividend_yield'],[base,2,base,.4,-.5])
    def residual(p):
        if time.monotonic()-start>45: raise Unavailable('Calibration time limit reached. Narrow the analysis expiry range.')
        try:
            pricer.set_parameters(p)
            predicted=np.array([pricer.price(spot,c['strike'],c['t'],c['side']=='call') for c in sample])
            return (predicted-mid)/scale
        except RuntimeError: return np.full(len(sample),1e6)
    fits=[]
    for seed in ([base,1,base,.3,-.6],[base,4,base,.8,-.3]):
        fit=least_squares(residual,seed,bounds=(LOW,HIGH),max_nfev=90,ftol=1e-5,xtol=1e-5,gtol=1e-5,x_scale='jac')
        fits.append(fit)
    good=[f for f in fits if f.success and np.isfinite(f.cost) and np.max(np.abs(f.fun))<1e6]
    if not good: raise Unavailable('Heston optimizer did not converge. No Heston levels were published; BSM remains available in Historical Surfaces.')
    best=min(good,key=lambda f:f.cost);pricer.set_parameters(best.x)
    modeled=[];errors=[];inside=[];fit_symbols={c['symbol'] for c in sample};holdout=[];max_gamma_error=0.
    for c in rows:
        if time.monotonic()-start>80:
            raise Unavailable('Comparison time limit reached. Narrow the analysis expiry range.')
        try:
            value=pricer.price(spot,c['strike'],c['t'],c['side']=='call')
            g=pricer.gamma(spot,c['strike'],c['t'],.001)
            refined=pricer.gamma(spot,c['strike'],c['t'],.0005)
        except RuntimeError as exc: raise Unavailable('Heston pricing failed on the shared universe; no partial exposure published.') from exc
        diff=abs(g-refined)/max(abs(refined),1e-6);max_gamma_error=max(max_gamma_error,diff)
        if not np.isfinite(refined) or refined < -1e-8 or diff>.05:
            raise Unavailable('Heston gamma failed the spot-bump convergence check; no partial exposure published.')
        gamma=max(0.,refined)
        modeled.append({**c,'gamma':gamma,'gex':gamma*(1 if c['side']=='call' else -1)*c['oi']*100*spot**2*.01})
        err=value-(c['bid']+c['ask'])/2;errors.append(err);inside.append(c['bid']<=value<=c['ask'])
        if c['symbol'] not in fit_symbols:holdout.append(err)
    # Both curves share the same 81-point spot grid, frozen parameters and OI.
    grid=np.linspace(spot*.5,spot*1.5,81)
    curves={e:dict(bsm=np.zeros(len(grid)),heston=np.zeros(len(grid))) for e in {c['expiry'] for c in rows}}
    # Put/call gamma parity lets us combine identical expiry/strike/time rows.
    weights={}
    for c in rows:
        ident=(c['expiry'],c['strike'],c['t'])
        weights[ident]=weights.get(ident,0)+(1 if c['side']=='call' else -1)*c['oi']*100
        d1=(np.log(grid/c['strike'])+(cfg['rate']-cfg['dividend_yield']+.5*c['iv']**2)*c['t'])/(c['iv']*np.sqrt(c['t']))
        gamma=np.exp(-cfg['dividend_yield']*c['t'])*np.exp(-.5*d1*d1)/np.sqrt(2*np.pi)/(grid*c['iv']*np.sqrt(c['t']))
        curves[c['expiry']]['bsm']+=gamma*(1 if c['side']=='call' else -1)*c['oi']*100*grid**2*.01
    for (e,k,t),weight in weights.items():
        if time.monotonic()-start>80:
            raise Unavailable('Comparison time limit reached. Narrow the analysis expiry range.')
        if not weight:continue
        try:
            gammas=np.array([pricer.gamma(s,k,t) for s in grid])
        except RuntimeError as exc: raise Unavailable('Heston spot-sweep pricing failed. No gamma-flip boundary substituted.') from exc
        if not np.all(np.isfinite(gammas)) or np.min(gammas)<-1e-6:
            raise Unavailable('Heston spot sweep is numerically unstable; no gamma flip substituted.')
        curves[e]['heston']+=np.maximum(gammas,0)*weight*grid**2*.01
    warnings=['European pricing approximation; American exercise/discrete dividends are not modeled.',
        'Calibration parameters are risk-neutral pricing parameters, not forecasts of realized volatility.',
        'Research universe: 7–90 remaining days, strikes within 20% of spot, absolute BSM delta 0.02–0.98. Both models use identical rows.',
        'Gamma: frozen Heston parameters vs frozen per-contract BSM IV. GEX sign is an assumed call-positive/put-negative convention.',
        'Gamma flip uses the nearest strict crossing on an 81-point 50–150% spot sweep; interpolation is approximate.',
        'Spot scenarios extend beyond the calibrated quote region; tail results are model extrapolations.']
    if np.mean(inside)<.5: warnings.append('Less than half of shared-universe model prices fall within bid–ask. Interpret differences as model sensitivity, not a trading edge.')
    feller=2*best.x[1]*best.x[2]-best.x[3]**2
    if feller<0:warnings.append('Feller sufficient positivity condition is not met. Variance can reach zero; this does not by itself invalidate Heston pricing.')
    if np.any((best.x-LOW)/(HIGH-LOW)<.001) or np.any((HIGH-best.x)/(HIGH-LOW)<.001):warnings.append('A calibrated parameter is near its bound; parameters may be weakly identified.')
    return dict(version=VERSION,parameters=dict(zip(NAMES,map(float,best.x))),
        diagnostics=dict(calibration_quotes=len(sample),universe_contracts=len(rows),source_contracts=len(day['contracts']),
            oi_coverage=sum(c['oi'] for c in rows)/sum(c['oi'] for c in day['contracts']),
            price_rmse=float(np.sqrt(np.mean(np.square(errors)))),holdout_rmse=float(np.sqrt(np.mean(np.square(holdout)))) if holdout else None,
            inside_spread=float(np.mean(inside)),max_gamma_relative_error=max_gamma_error,feller_margin=float(feller),
            starts=len(fits),converged_starts=len(good),elapsed_seconds=round(time.monotonic()-start,2),
            fit_status='fit_warning' if np.mean(inside)<.5 else 'converged'),
        bsm_rows=rows,heston_rows=modeled,grid=grid.tolist(),
        curves={e:{k:v.tolist() for k,v in values.items()} for e,values in curves.items()},warnings=warnings)


@lru_cache(maxsize=6)
def cached_comparison(raw,cfg_json):
    return compare(json.loads(raw),json.loads(cfg_json))


def selected_comparison(day,cfg,expiries):
    # Do not queue unbounded CPU work or concurrently enter native pricing code.
    if not LOCK.acquire(blocking=False):
        raise Unavailable('Another Heston comparison is running. Retry after it completes.')
    try:
        result=cached_comparison(json.dumps(day,sort_keys=True),json.dumps(cfg,sort_keys=True))
    finally:
        LOCK.release()
    models={}
    for name in ('bsm','heston'):
        rows=[c for c in result[name+'_rows'] if c['expiry'] in expiries]
        metrics=levels(rows,day['spot'],cfg,flip=False)
        # Vanna/charm in these rows are BSM values, never relabel them Heston.
        metrics={k:metrics[k] for k in ('gex','gross_gex','call_wall','put_wall','max_pain')}
        sweep=np.sum([result['curves'][e][name] for e in sorted(expiries) if e in result['curves']],axis=0) if rows else np.zeros(len(result['grid']))
        metrics['gamma_flip']=nearest_crossing(result['grid'],sweep,day['spot']) if rows else None
        models[name]=dict(levels=metrics,profile=profile(rows),contracts_used=len(rows),curve=list(map(float,sweep)))
    return dict(version=VERSION,date=day['date'],captured_at=day['captured_at'],spot=day['spot'],
        selected_expiries=sorted(expiries),calibration_parameters=result['parameters'],diagnostics=result['diagnostics'],
        models=models,spot_grid=result['grid'],warnings=result['warnings'],research_parameters=cfg)
