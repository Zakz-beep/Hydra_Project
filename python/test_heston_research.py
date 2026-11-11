import unittest
from unittest.mock import patch
import numpy as np
import QuantLib as ql
from fastapi import HTTPException
from heston_research import Pricer, compare, selected_comparison, cached_comparison, nearest_crossing, Unavailable
from marketdata_model import price, reconstruct
from marketdata_history import SurfaceRequest, heston_comparison
from test_marketdata_history import quote, CFG, CLOSE, DAY


class HestonTests(unittest.TestCase):
    def test_price_matches_native_heston_and_parity(self):
        p=Pricer(100,.04,.01,[.04,2,.04,.3,-.7])
        option=ql.VanillaOption(ql.PlainVanillaPayoff(ql.Option.Call,105),ql.EuropeanExercise(ql.Date(31,1,2020)))
        old=ql.Settings.instance().evaluationDate
        try:
            ql.Settings.instance().evaluationDate=ql.Date(1,1,2020)
            option.setPricingEngine(ql.AnalyticHestonEngine(p.model))
            self.assertAlmostEqual(p.price(100,105,30/365),option.NPV(),places=8)
        finally:ql.Settings.instance().evaluationDate=old
        c=p.price(100,105,30/365);put=p.price(100,105,30/365,False)
        self.assertAlmostEqual(c-put,100*np.exp(-.01*30/365)-105*np.exp(-.04*30/365),places=8)
        self.assertLess(abs(p.gamma(100,105,30/365)/p.gamma(100,105,30/365,.0005)-1),1e-4)

    def test_constant_variance_limit_and_parameter_update(self):
        p=Pricer(100,.04,0,[.04,2,.04,.0001,0])
        self.assertAlmostEqual(p.price(100,100,30/365),float(price(100,100,30/365,.04,0,.2,True)),delta=1e-6)
        before=p.price(100,100,30/365)
        p.set_parameters([.09,2,.09,.3,-.5])
        self.assertGreater(p.price(100,100,30/365),before)

    def test_flip_no_boundary_or_tangent_fabrication(self):
        self.assertIsNone(nearest_crossing([80,100,120],[1,0,1],100))
        self.assertIsNone(nearest_crossing([80,100,120],[0,0,0],100))
        self.assertEqual(nearest_crossing([80,100,120],[-1,0,1],100),100)
        self.assertEqual(nearest_crossing([80,100,120],[-2,-1,1],100),110)

    def test_insufficient_chain(self):
        with self.assertRaises(Unavailable):compare({'spot':100,'contracts':[]},CFG)

    def test_real_calibration_shared_inventory_and_cached_scope(self):
        rows=[quote(side,k,e,oi=100+k if side=='call' else 100) for e in ('2026-09-18','2026-10-02') for k in range(90,111,2) for side in ('call','put')]
        day=reconstruct(rows,'SPY',DAY,CLOSE,CFG);day['captured_at']='test-capture'
        cached_comparison.cache_clear()
        r=selected_comparison(day,CFG,{'2026-09-18','2026-10-02'})
        self.assertEqual(r['models']['bsm']['contracts_used'],r['models']['heston']['contracts_used'])
        self.assertIsNone(r['models']['heston']['levels']['max_pain'])
        self.assertLess(r['diagnostics']['price_rmse'],.1)
        self.assertNotIn('vanna_exposure',r['models']['heston']['levels'])
        with patch('heston_research.compare',side_effect=AssertionError('must use cache')):
            single=selected_comparison(day,CFG,{'2026-09-18'})
        self.assertEqual(single['models']['bsm']['levels']['max_pain'],single['models']['heston']['levels']['max_pain'])
        self.assertLess(single['models']['bsm']['contracts_used'],r['models']['bsm']['contracts_used'])
        self.assertEqual(single['calibration_parameters'],r['calibration_parameters'])
        with patch('heston_research.compare',side_effect=Unavailable('cache miss')):
            with self.assertRaises(Unavailable):selected_comparison({**day,'captured_at':'different'},CFG,{'2026-09-18'})

    def test_endpoint_capture_and_expiry_guards(self):
        day=reconstruct([quote()],'SPY',DAY,CLOSE,CFG);day['captured_at']='capture'
        base={**CFG,'end':DAY,'captured_at':'wrong','expiries':['2026-09-18']}
        with patch('marketdata_history.replay',return_value=day):
            with self.assertRaises(HTTPException) as err:heston_comparison(SurfaceRequest(**base))
            self.assertEqual(err.exception.status_code,409)
            with self.assertRaises(HTTPException) as err:heston_comparison(SurfaceRequest(**{**base,'captured_at':'capture','expiries':['2026-10-02']}))
            self.assertEqual(err.exception.status_code,422)
            with patch('heston_research.selected_comparison',return_value={'ok':True}) as fit:
                self.assertEqual(heston_comparison(SurfaceRequest(**{**base,'captured_at':'capture'})),{'ok':True})
                self.assertEqual(fit.call_args.args[0]['spot'],day['spot'])


if __name__=='__main__':unittest.main()
