import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
import marketdata_history as history
import bayesian_history as bayes
from test_marketdata_history import quote, CFG, DAY, CLOSE
from marketdata_model import reconstruct


def request(**changes):
    return history.BayesianRequest(ticker='SPY',start=changes.pop('start','2026-08-03'),end=changes.pop('end','2026-09-11'),
        min_contracts=1,min_expiry_contracts=2,warmup=5,min_group=3,**changes)


def fake_feature(ticker,session,*args):
    return dict(reason=None,expiry='2026-10-16',short_expiry='2026-09-11',atm_iv=.2,short_iv=.3,
        gex=1 if int(session[-2:])%2 else -1,spot=100.,put_wall=99.9,call_wall=103.,skew_pp=4.,term_pp=10.,contracts=40,oi_coverage=.9)


class BayesianTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.dbpatch=patch.object(history,'DB_PATH',Path(self.tmp.name)/'test.db');self.dbpatch.start()
        self.req=request();self.cal=history.calendar_for(2026)
        self.dates=[d.date().isoformat() for d in self.cal.sessions_in_range('2026-08-03','2026-09-11')]
        with history.database() as conn:
            for i,d in enumerate(self.dates):
                close=101 if i%3 else 99
                conn.execute('INSERT INTO chains VALUES(?,?,?,?,?)',('SPY',d,45,'capture-'+d,'{}'))
                conn.execute('INSERT INTO prices VALUES(?,?,?,?)',('SPY',d,'price-'+d,json.dumps(dict(date=d,o=100,h=102,l=98,c=close,v=100))))

    def tearDown(self):self.dbpatch.stop();self.tmp.cleanup()

    def run_lab(self,req=None):
        with patch.object(bayes,'cached_features',side_effect=fake_feature),patch.object(history.MarketDataProvider,'__init__',side_effect=AssertionError('Network forbidden')):
            return bayes.run(req or self.req)

    def test_beta_counts_prior_and_disjoint_contrast(self):
        p=bayes.posterior([1,1,0]);self.assertEqual((p['alpha'],p['beta']),(3,2));self.assertEqual(p['mean'],.6)
        empty=bayes.posterior([]);self.assertEqual(empty['mean'],.5);self.assertEqual(empty['n'],0)
        self.assertIsNone(bayes.contrast(p,empty,.05)['mean'])
        same=bayes.contrast(p,p,.05);self.assertAlmostEqual(same['probability_positive'],.5,places=6)
        self.assertLess(same['probability_material'],.5)
        result=self.run_lab();r=result['patterns'][0]
        self.assertEqual(r['matched']['n']+r['control']['n'],r['baseline']['n'])
        self.assertGreater(r['matched']['n'],0);self.assertGreater(r['control']['n'],0)

    def test_holiday_horizon_nonoverlap_and_asof_censor(self):
        r=self.run_lab(request(start='2026-09-04',end='2026-09-11',horizon=2))
        first=r['ledger'][0]
        self.assertEqual(first['entry_date'],'2026-09-08');self.assertEqual(first['end_date'],'2026-09-09')
        self.assertEqual([x['date'] for x in r['ledger'] if x['sampled']],['2026-09-04','2026-09-09','2026-09-11'])
        self.assertEqual(r['ledger'][-1]['status'],'pending_horizon')
        preds=r['patterns'][0]['predictions'];self.assertEqual(preds[1]['train_n'],0) # same-close label excluded
        self.assertEqual(preds[2]['train_n'],1)

    def test_future_outcomes_do_not_change_earlier_predictions(self):
        before=self.run_lab()
        with history.database() as conn:
            conn.execute('UPDATE prices SET body=? WHERE day=?',(json.dumps(dict(date='2026-09-10',o=100,h=106,l=98,c=105,v=100)),'2026-09-10'))
        after=self.run_lab()
        for a,b in zip(before['patterns'],after['patterns']):
            for x,y in zip(a['predictions'],b['predictions']):
                if x['date']<='2026-09-10':
                    for key in ('probability','baseline','train_n','group_n','interval'):self.assertEqual(x[key],y[key])

    def test_missing_path_no_fill_and_fixed_sampling(self):
        req=request(horizon=3)
        base=self.run_lab(req)
        with history.database() as conn:conn.execute('DELETE FROM prices WHERE day=?',('2026-08-05',))
        r=self.run_lab(req)
        self.assertEqual(r['ledger'][0]['status'],'missing_price_path');self.assertIsNone(r['ledger'][0]['outcome'])
        self.assertEqual([x['date'] for x in base['ledger'] if x['sampled']],[x['date'] for x in r['ledger'] if x['sampled']])

    def test_unknown_features_not_control_and_combination(self):
        def missing(*args):return {**fake_feature(*args),'skew_pp':None}
        with patch.object(bayes,'cached_features',side_effect=missing):r=bayes.run(request(condition_b='put_skew'))
        for key in ('put_skew','combined'):
            p=next(x for x in r['patterns'] if x['key']==key)
            self.assertEqual(p['control']['n'],0);self.assertEqual(p['matched']['n'],0)
            self.assertEqual(p['verdict'],'insufficient');self.assertIsNone(p['walk_forward']['brier'])

    def test_expected_move_uses_holding_horizon_and_expiry_coverage(self):
        r=self.run_lab(request(start='2026-09-04',end='2026-09-11',horizon=1,outcome='outside_em'))
        row=r['ledger'][0];expected=20*(6.5/(365*24))**.5
        self.assertAlmostEqual(row['expected_move_pct'],expected)
        self.assertEqual(row['outcome'],int(abs(row['return_pct'])>expected))
        def expired(*args):return {**fake_feature(*args),'expiry':'2026-09-04'}
        with patch.object(bayes,'cached_features',side_effect=expired):bad=bayes.run(request(start='2026-09-04',end='2026-09-11',outcome='outside_em'))
        self.assertEqual(bad['ledger'][0]['status'],'missing_expected_move')

    def test_real_feature_selection_and_missing_wings(self):
        day=reconstruct([quote(),quote('put')],'SPY',DAY,CLOSE,CFG)
        cfg=request(tenor_days=14,tenor_tolerance=0).model_dump(mode='json')
        f=bayes.features(day,cfg)
        self.assertEqual(f['expiry'],'2026-09-18');self.assertAlmostEqual(f['atm_iv'],.25)
        self.assertIsNone(f['skew_pp']);self.assertIsNone(f['term_pp'])
        self.assertIsNone(bayes.matches(f,cfg)['put_skew'])
        f=bayes.features(day,{**cfg,'min_expiry_contracts':3});self.assertIsNotNone(f['reason'])

    def test_validation_and_api_local_only(self):
        for cfg in ({'condition_b':'negative_gex'},{'condition_b':'positive_gex'},{'horizon':0},{'prior_mean':float('nan')},{'tenor_days':90,'tenor_tolerance':0}):
            with self.assertRaises(ValidationError):request(**cfg)
        with self.assertRaises(ValidationError):history.Analysis(ticker='SPY',start='2025-01-01',end='2026-01-01')
        history.BayesianRequest(ticker='SPY',start='2025-01-01',end='2026-01-01')
        app=FastAPI();app.include_router(history.router)
        with TestClient(app) as client,patch.object(bayes,'cached_features',side_effect=fake_feature):
            resp=client.post('/api/greeks/marketdata/bayesian',json=self.req.model_dump(mode='json'))
            self.assertEqual(resp.status_code,200);self.assertEqual(resp.json()['version'],bayes.VERSION)
            self.assertNotIn('token',resp.text.lower())

    def test_two_year_window_preserves_forward_calendar_boundary(self):
        result=self.run_lab(request(start='2023-12-31',end='2025-12-30',horizon=20))
        self.assertGreater(result['ledger'][-1]['end_date'],'2025-12-31')
        self.assertEqual(result['patterns'][0]['matched']['n'],0)
        self.assertIsNone(result['patterns'][0]['walk_forward']['brier'])


if __name__=='__main__':unittest.main()
