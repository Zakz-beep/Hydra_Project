import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from datetime import datetime, timezone
from fastapi import HTTPException
from pydantic import ValidationError
import marketdata_history as history
from marketdata_model import reconstruct
from options_strategy import premium, expiry_risk, expiry_pnl, model_curve, prepare, simulate, leg_greeks, position_greeks
from marketdata_model import price
from test_marketdata_history import quote, envelope, CFG, CLOSE, DAY


class StrategyTests(unittest.TestCase):
    def test_greeks_against_independent_price_bumps(self):
        cfg={**CFG,'rate':.04,'dividend_yield':.015,'elapsed_days':3,'iv_shift_pp':2}
        for side in ('call','put'):
            c=dict(strike=105,side=side,iv=.27,t=.2,quantity=-2)
            s,t,v,r=100,.2-3/365,.29,.04
            def value(spot=s,vol=v,time=t,rate=r):
                return float(price(spot,105,time,rate,.015,vol,side=='call'))*-200
            g=leg_greeks(c,s,cfg)
            hs,hv,ht,hr=.01,.0001,.000001,.00001
            self.assertAlmostEqual(g['delta'],(value(spot=s+hs)-value(spot=s-hs))/(2*hs),places=4)
            self.assertAlmostEqual(g['gamma'],(value(spot=s+hs)-2*value()+value(spot=s-hs))/hs**2,places=4)
            self.assertAlmostEqual(g['vega'],(value(vol=v+hv)-value(vol=v-hv))/(2*hv)/100,places=4)
            self.assertAlmostEqual(g['theta'],(value(time=t-ht)-value(time=t+ht))/(2*ht)/365,places=4)
            self.assertAlmostEqual(g['rho'],(value(rate=r+hr)-value(rate=r-hr))/(2*hr)/100,places=4)
            cross=(value(spot=s+hs,vol=v+hv)-value(spot=s+hs,vol=v-hv)-value(spot=s-hs,vol=v+hv)+value(spot=s-hs,vol=v-hv))/(4*hs*hv)/100
            self.assertAlmostEqual(g['vanna'],cross,places=4)
            self.assertAlmostEqual(g['volga'],(value(vol=v+hv)-2*value()+value(vol=v-hv))/hv**2/10000,places=4)
            charm=(value(spot=s+hs,time=t-ht)-value(spot=s-hs,time=t-ht)-value(spot=s+hs,time=t+ht)+value(spot=s-hs,time=t+ht))/(4*hs*ht)/365
            self.assertAlmostEqual(g['charm'],charm,places=4)

    def test_greek_aggregation_scaling_and_expiry_null(self):
        cfg={**CFG,'elapsed_days':0,'iv_shift_pp':0}
        c=dict(strike=100,side='call',iv=.2,t=.1,quantity=1)
        g=leg_greeks(c,100,cfg)
        totals=position_greeks([c,{**c,'quantity':-3}],100,cfg)
        for key in g:self.assertAlmostEqual(totals[key],-2*g[key])
        self.assertTrue(all(v is None for v in leg_greeks(c,0,cfg).values()))
        self.assertTrue(all(v is None for v in leg_greeks(c,100,{**cfg,'elapsed_days':36.5}).values()))
        self.assertEqual(leg_greeks(c,100,cfg,False),g)

    def test_bid_ask_direction_and_mid(self):
        c={'bid':2.,'ask':3.}
        self.assertEqual([premium(c,q,'bid_ask',entry) for q,entry in [(1,True),(-1,True),(1,False),(-1,False)]],[3,2,2,3])
        self.assertEqual(premium(c,-1,'mid',True),2.5)

    def test_expiry_straddle_spread_condor_risk(self):
        call=dict(side='call',strike=100,quantity=1);put=dict(side='put',strike=100,quantity=1)
        r=expiry_risk([call,put],1000)
        self.assertEqual(r['breakevens'],[90,110]);self.assertEqual(r['max_loss'],1000);self.assertTrue(r['unlimited_profit'])
        r=expiry_risk([{**call,'quantity':-1},{**put,'quantity':-1}],-1000)
        self.assertEqual(r['max_profit'],1000);self.assertTrue(r['unlimited_loss'])
        spread=[call,dict(side='call',strike=110,quantity=-1)]
        self.assertEqual(expiry_risk(spread,300)['max_profit'],700)
        self.assertEqual(expiry_risk(spread,300)['max_loss'],300)
        condor=[dict(side=s,strike=k,quantity=q) for s,k,q in [('put',90,1),('put',95,-1),('call',105,-1),('call',110,1)]]
        r=expiry_risk(condor,-200)
        self.assertEqual(r['max_profit'],200);self.assertEqual(r['max_loss'],300);self.assertEqual(r['breakevens'],[93,107])
        self.assertEqual(expiry_pnl([put],0,500),9500)

    def test_fees_multiplier_and_zero_time_curve(self):
        day=reconstruct([quote()], 'SPY',DAY,CLOSE,CFG);c=day['contracts'][0]
        cfg={**CFG,'pricing':'bid_ask','fee_per_contract':.65,'elapsed_days':c['t']*365,'iv_shift_pp':0}
        s=prepare(dict(name='call',legs=[dict(symbol=c['symbol'],quantity=2)]),{c['symbol']:c},cfg)
        self.assertAlmostEqual(s['entry_premium'],c['ask']*200);self.assertAlmostEqual(s['round_trip_fees'],2.6)
        curve=model_curve(s,__import__('numpy').array([0.,100.,110.]),cfg)
        for p in curve:self.assertAlmostEqual(p['expiry'],p['scenario'])
        with self.assertRaises(ValueError):model_curve(s,__import__('numpy').array([100.]),{**cfg,'iv_shift_pp':-99})

    def test_observed_quotes_gaps_and_capture_guards(self):
        rows=[quote(),quote('put')];day=reconstruct(rows,'SPY',DAY,CLOSE,CFG);day['captured_at']='entry-capture'
        specs=[dict(name='long',legs=[dict(symbol=c['symbol'],quantity=1) for c in day['contracts']]),dict(name='short',legs=[dict(symbol=c['symbol'],quantity=-1) for c in day['contracts']])]
        cfg={**CFG,'start':DAY,'end':DAY,'exit_date':'2026-09-09','pricing':'bid_ask','fee_per_contract':.65,'elapsed_days':0,'iv_shift_pp':0,'range_pct':20,'captured_at':'entry-capture','strategies':specs}
        with tempfile.TemporaryDirectory() as td, patch.object(history,'DB_PATH',Path(td)/'history.db'):
            with history.database() as conn:
                conn.execute('INSERT INTO chains VALUES(?,?,?,?,?)',('SPY','2026-09-09',45,'later-capture',json.dumps(envelope([{**x,'bid':x['bid']+1,'ask':x['ask']+1,'updated':datetime(2026,9,9,20,tzinfo=timezone.utc).timestamp()} for x in rows]))))
            r=simulate(day,cfg,specs)
            long,short=r['strategies']
            self.assertEqual([x['date'] for x in long['history']],[DAY,'2026-09-08','2026-09-09'])
            self.assertIsNone(long['history'][1]['pnl']);self.assertEqual(long['missing_sessions'],1)
            self.assertLess(long['history'][0]['pnl'],0);self.assertLess(short['history'][0]['pnl'],0)
            expected=sum((x['bid']+1-x['ask'])*100 for x in day['contracts'])-2.6
            self.assertAlmostEqual(long['exit_pnl'],expected)
            self.assertEqual(long['history'][-1]['captured_at'],'later-capture')
            self.assertEqual(len(long['history'][-1]['legs']),2)
            with patch.object(history,'replay',return_value=day):
                self.assertEqual(history.strategy_simulation(history.StrategyRequest(**cfg))['version'],r['version'])
                with self.assertRaises(HTTPException) as e:history.strategy_simulation(history.StrategyRequest(**{**cfg,'captured_at':'wrong'}))
                self.assertEqual(e.exception.status_code,409)
                bad=[dict(name='bad',legs=[dict(symbol='FAKE',quantity=1)])]
                with self.assertRaises(HTTPException):history.strategy_simulation(history.StrategyRequest(**{**cfg,'strategies':bad}))
                with self.assertRaises(HTTPException):history.strategy_simulation(history.StrategyRequest(**{**cfg,'strategies':[dict(name='zero',legs=[dict(symbol=day['contracts'][0]['symbol'],quantity=0)])]}))
                with self.assertRaises(HTTPException):history.strategy_simulation(history.StrategyRequest(**{**cfg,'elapsed_days':90}))
            expiry_cfg={**cfg,'exit_date':'2026-09-18'}
            self.assertIsNone(simulate(day,expiry_cfg,specs)['strategies'][0]['exit_pnl'])
        with self.assertRaises(ValidationError):history.StrategyLeg(symbol='x',quantity=1.5)


if __name__=='__main__':unittest.main()
