"""Provider-free migration regressions. Credentials, orders and production DBs are never used."""
import atexit
import copy
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

temp = tempfile.TemporaryDirectory()
atexit.register(temp.cleanup)
os.environ['GREEKS_DB_PATH'] = str(Path(temp.name)/'test.db')
from alpaca_options import AlpacaOptionsProvider, OptionsDataError, NY, DATA_URL
from Greeks import OptionsInventoryEngine, implied_vol_from_mid
from greeks_db import GreeksDatabase
from fastapi.testclient import TestClient
import greeks_api

CONFIG={'APCA_API_KEY_ID':'fixture-key', 'APCA_API_SECRET_KEY':'fixture-secret', 'ALPACA_OPTIONS_FEED':'indicative'}


def fixture():
    now=datetime.now(timezone.utc)
    today=now.astimezone(NY).date()
    expiry=str(today+timedelta(days=7))
    contracts=[]; snaps={}
    for i, kind in enumerate(['call', 'put']):
        symbol=f"SPY{(today+timedelta(days=7)).strftime('%y%m%d')}{'C' if kind=='call' else 'P'}00100000"
        contracts.append({'symbol':symbol, 'root_symbol':'SPY', 'underlying_symbol':'SPY', 'size':'100', 'type':kind,
            'strike_price':'100', 'expiration_date':expiry, 'open_interest':'200', 'open_interest_date':str(today)})
        snaps[symbol]={'latestQuote':{'bp':2,'ap':2.2,'t':now.isoformat()}, 'latestTrade':{'p':2,'s':99,'t':now.isoformat()},
            'impliedVolatility':.25, 'greeks':{'delta':.5 if i==0 else -.5,'gamma':.03}}
    return now,contracts,snaps


def provider_fixture(contracts=None, snaps=None, volume=True):
    now,default_contracts,default_snaps=fixture()
    contracts=default_contracts if contracts is None else contracts
    snaps=default_snaps if snaps is None else snaps
    provider=AlpacaOptionsProvider(config=CONFIG)
    calls=[]
    def get(base,path,params,deadline):
        calls.append((base,path,dict(params)))
        if path.endswith('/snapshot'): return {'latestTrade':{'p':100,'t':now.isoformat()}}
        if path.endswith('/contracts'): return {'option_contracts':contracts,'next_page_token':None}
        if '/snapshots/' in path: return {'snapshots':snaps,'next_page_token':None}
        if path.endswith('/bars'):
            if not volume: raise OptionsDataError('Fixture volume unavailable')
            return {'bars':{contracts[0]['symbol']:[{'t':params['start'],'v':500}]}, 'next_page_token':None}
        raise AssertionError(path)
    provider._get=get
    return provider,calls


class AlpacaMigrationTests(unittest.TestCase):
    def test_missing_credentials_and_feed_fail_closed(self):
        with self.assertRaisesRegex(OptionsDataError,'belum dikonfigurasi'): AlpacaOptionsProvider(config={})
        with self.assertRaises(OptionsDataError): AlpacaOptionsProvider(config={**CONFIG,'ALPACA_OPTIONS_FEED':'auto'})

    def test_pagination_collects_all_pages_and_filters_expiries_explicitly(self):
        provider,_=provider_fixture()
        provider._get=Mock(side_effect=[{'snapshots':{'a':{}},'next_page_token':'next'}, {'snapshots':{'b':{}},'next_page_token':None}])
        result=provider._pages(DATA_URL,'/snapshots',{'limit':1000},'snapshots',float('inf'))
        self.assertEqual(len(result),2)
        self.assertEqual(provider._get.call_args_list[1].args[2]['page_token'],'next')

    def test_repeated_token_is_rejected_not_partial_success(self):
        provider,_=provider_fixture()
        provider._get=Mock(return_value={'snapshots':{},'next_page_token':'repeat'})
        with self.assertRaisesRegex(OptionsDataError,'Repeated'): provider._pages(DATA_URL,'/x',{},'snapshots',float('inf'))

    def test_feed_oi_dates_and_volume_are_distinct(self):
        provider,calls=provider_fixture()
        result=provider.load('SPY')
        call,put=next(iter(result['chains'].values()))
        self.assertEqual(call.iloc[0]['volume'],500)
        self.assertIsNone(put.iloc[0]['volume'])
        self.assertEqual(call.iloc[0]['openinterest'],200)
        self.assertEqual(result['provenance']['feed'],'indicative')
        self.assertEqual(result['provenance']['volume_covered'],1)
        self.assertTrue(all('expiration_date_lte' in params for _,path,params in calls if '/contracts' in path or '/snapshots/' in path))
        self.assertTrue(any(params.get('feed')=='indicative' for _,path,params in calls if '/snapshots/' in path))
        self.assertTrue(all('feed' not in params for _,path,params in calls if path.endswith('/bars')))

    def test_previous_close_is_dated_and_current_session_range_is_not_invented(self):
        now=datetime.now(timezone.utc)
        today=now.astimezone(NY).date()
        yesterday=today-timedelta(days=1)
        def run_with_stock(stock):
            provider,_=provider_fixture()
            original_get=provider._get
            provider._get=lambda base,path,params,deadline: stock if path.endswith('/snapshot') else original_get(base,path,params,deadline)
            return provider.load('SPY')['provenance']
        stamp=lambda day: datetime.combine(day, datetime.min.time(), NY).isoformat()
        latest={'latestTrade':{'p':100,'t':now.isoformat()}}
        current=run_with_stock({**latest,'dailyBar':{'t':stamp(today),'c':100,'h':102,'l':99,'v':25000},
                                'prevDailyBar':{'t':stamp(yesterday),'c':98,'v':1000000}})
        self.assertEqual(current['previous_close'],98)
        self.assertEqual(current['previous_close_date'],str(yesterday))
        self.assertEqual((current['session_high'],current['session_low']),(102,99))
        self.assertEqual(current['previous_session_volume'],1000000)
        self.assertEqual(current['previous_session_volume_date'],str(yesterday))
        premarket=run_with_stock({**latest,'dailyBar':{'t':stamp(yesterday),'c':99,'h':101,'l':97,'v':900000},
                                  'prevDailyBar':{'t':stamp(yesterday-timedelta(days=1)),'c':98}})
        self.assertEqual(premarket['previous_close'],99)
        self.assertEqual(premarket['previous_session_volume'],900000)
        self.assertIsNone(premarket['session_high'])
        self.assertIsNone(premarket['session_low'])
        old_trade=run_with_stock({'latestTrade':{'p':99,'t':stamp(yesterday)},
                                  'dailyBar':{'t':stamp(yesterday),'c':99,'v':900000}})
        self.assertIsNone(old_trade['previous_close'])
        self.assertEqual(old_trade['previous_session_volume'],900000)
        self.assertEqual(old_trade['previous_session_volume_date'],str(yesterday))

    def test_expected_move_uses_screened_alpaca_iv_and_missing_values(self):
        provider,_=provider_fixture()
        engine=OptionsInventoryEngine('SPY');engine._provider=provider
        snapshot=engine.compute_dict()
        snapshot['provenance'].update({'previous_close':98,'previous_close_date':'2026-09-22',
                                       'session_high':102,'session_low':99,'stock_feed':'iex'})
        snapshot['cache']={'stale':False}
        with patch('greeks_api._get_snapshot',return_value=snapshot), patch('greeks_api.yf.download') as yahoo:
            response=TestClient(greeks_api.app).get('/api/greeks/expected-move?ticker=SPY')
        yahoo.assert_not_called()
        self.assertEqual(response.status_code,200)
        body=response.json()
        self.assertEqual(body['prev_close'],98)
        self.assertEqual(body['actual_move'],2)
        self.assertEqual(body['standard_periods'][0]['calendar_days'],1)
        self.assertAlmostEqual(body['em_1d'],round(100*.25*(1/365)**.5,2),places=2)
        self.assertEqual(body['annualized_iv'],25)
        self.assertIsNotNone(body['quote_spot_gap_minutes'])
        self.assertIsNotNone(body['quote_age_minutes'])

        missing=copy.deepcopy(snapshot)
        missing['provenance']['previous_close']=None
        missing['provenance']['session_high']=None
        missing['provenance']['session_low']=None
        for inventory in missing['by_expiry'].values():
            for strike in inventory['strikes']:
                strike['quote_ask']=strike['quote_bid']*2
        with patch('greeks_api._get_snapshot',return_value=missing):
            response=TestClient(greeks_api.app).get('/api/greeks/expected-move?ticker=SPY')
        self.assertEqual(response.status_code,200)
        body=response.json()
        for field in ('prev_close','actual_move','actual_range','annualized_iv','em_1d','overextension','overextension_regime','range_utilization'):
            self.assertIsNone(body[field],field)
        self.assertEqual(body['standard_periods'],[])

    def test_missing_iv_oi_crossed_quotes_and_nonstandard_are_excluded(self):
        _,contracts,snaps=fixture()
        for mutation in ['oi','iv','quote','size']:
            cs,ss=copy.deepcopy(contracts),copy.deepcopy(snaps)
            for c in cs:
                if mutation=='oi': c['open_interest']=None
                if mutation=='size': c['size']='10'
                if mutation=='iv': ss[c['symbol']]['impliedVolatility']=None
                if mutation=='quote': ss[c['symbol']]['latestQuote']['bp']=3
            provider,_=provider_fixture(cs,ss)
            with self.assertRaisesRegex(OptionsDataError,'Tidak ada kontrak'): provider.load('SPY')

    def test_friday_0dte_missing_provider_iv_uses_only_recent_quote_midpoints(self):
        fixed=datetime(2026,9,25,14,tzinfo=timezone.utc)  # Friday, 10:00 New York
        expiry='2026-09-25'
        contracts=[]; snapshots={}
        for kind in ('call','put'):
            symbol=f"SPY260925{'C' if kind=='call' else 'P'}00100000"
            contracts.append({'symbol':symbol,'root_symbol':'SPY','size':'100','type':kind,
                'strike_price':'100','expiration_date':expiry,'open_interest':'200','open_interest_date':'2026-09-24'})
            snapshots[symbol]={'latestQuote':{'bp':2,'ap':2.1,'t':(fixed-timedelta(seconds=5)).isoformat()},
                               'impliedVolatility':None,'greeks':{}}
        provider,_=provider_fixture(contracts,snapshots,volume=False)
        original_get=provider._get
        provider._get=lambda base,path,params,deadline: {'latestTrade':{'p':100,'t':fixed.isoformat()}} if path.endswith('/snapshot') else original_get(base,path,params,deadline)
        with patch('alpaca_options.datetime',wraps=datetime) as clock:
            clock.now.return_value=fixed
            engine=OptionsInventoryEngine('SPY');engine._provider=provider
            result=engine.compute_dict()
        self.assertIn('0',result['by_expiry'])
        rows=result['by_expiry']['0']['strikes']
        self.assertEqual(len(rows),2)
        self.assertTrue(all(row['iv_source']=='mid_bsm' and .01<row['iv']<5 for row in rows))
        self.assertEqual(result['provenance']['mid_iv_modeled'],2)
        self.assertEqual(result['provenance']['mid_iv_solver_rejected'],0)
        self.assertIn(expiry,result['provenance']['listed_expiries'])
        self.assertLess(implied_vol_from_mid(2.05,100,100,.5/365,.0525,'call'),5)
        self.assertIsNone(implied_vol_from_mid(1,100,95,.5/365,.0525,'call'))

        # Same quote three minutes away from the stock trade is not inverted.
        for snap in snapshots.values():
            snap['latestQuote']['t']=(fixed-timedelta(minutes=3)).isoformat()
        provider,_=provider_fixture(contracts,snapshots,volume=False)
        fresh_get=provider._get
        provider._get=lambda base,path,params,deadline: {'latestTrade':{'p':100,'t':fixed.isoformat()}} if path.endswith('/snapshot') else fresh_get(base,path,params,deadline)
        with patch('alpaca_options.datetime',wraps=datetime) as clock:
            clock.now.return_value=fixed
            with self.assertRaisesRegex(OptionsDataError,'Tidak ada kontrak'): provider.load('SPY')

    def test_volume_failure_preserves_missing_and_provenance(self):
        provider,_=provider_fixture(volume=False)
        result=provider.load('SPY')
        self.assertEqual(result['provenance']['volume_covered'],0)
        self.assertIn('partial/unavailable',result['provenance']['warnings'][-1])
        self.assertIsNone(next(iter(result['chains'].values()))[0].iloc[0]['volume'])

    def test_contract_metadata_cached_but_quotes_refreshed(self):
        provider,calls=provider_fixture()
        provider.load('SPY'); provider.load('SPY')
        self.assertEqual(sum(path.endswith('/contracts') for _,path,_ in calls),1)
        self.assertEqual(sum('/snapshots/' in path for _,path,_ in calls),2)

    def test_engine_preserves_signs_native_greeks_and_null_volume(self):
        provider,_=provider_fixture(volume=False)
        engine=OptionsInventoryEngine('SPY');engine._provider=provider
        result=engine.compute_dict()
        rows=[s for b in result['by_expiry'].values() for s in b['strikes']]
        self.assertEqual(len(rows),2)
        self.assertGreater(next(s for s in rows if s['option_type']=='call')['gex_spotgamma'],0)
        self.assertLess(next(s for s in rows if s['option_type']=='put')['gex_spotgamma'],0)
        self.assertEqual(rows[0]['provider_greeks']['gamma'],.03)
        self.assertEqual(rows[0]['quote_bid'],2)
        self.assertEqual(rows[0]['quote_ask'],2.2)
        self.assertIsNone(rows[0]['volume'])
        json.dumps(result,allow_nan=False)
        db=GreeksDatabase(':memory:');db.insert_snapshot(result)
        history=db.get_snapshot_history('SPY')
        self.assertEqual(history[0]['provenance']['feed'],'indicative')
        with db._conn() as conn: self.assertIsNone(conn.execute('SELECT volume FROM greeks_strike_archive').fetchone()[0])

    def test_legacy_research_helpers_remain_separate_from_alpaca_engine(self):
        from Greeks import _get_expiry_dates, _fetch_options_chain, _fetch_spot_price
        ticker = Mock()
        ticker.options = ('2026-09-18',)
        ticker.fast_info = {'last_price': 123.0}
        import pandas as pd
        ticker.option_chain.return_value = Mock(calls=pd.DataFrame({'strike': [120], 'openInterest': [25]}), puts=pd.DataFrame())
        self.assertEqual(_get_expiry_dates(ticker), ['2026-09-18'])
        self.assertEqual(_fetch_spot_price(ticker, 'TEST'), (123.0, 'realtime'))
        self.assertEqual(_fetch_options_chain(ticker, '2026-09-18')[0].iloc[0]['openinterest'], 25)
        provider, _ = provider_fixture()
        engine = OptionsInventoryEngine('SPY'); engine._provider = provider
        with patch('Greeks._fetch_spot_price', side_effect=AssertionError('Yahoo fallback')), patch('Greeks._fetch_options_chain', side_effect=AssertionError('Yahoo fallback')):
            self.assertEqual(engine.compute_dict()['provenance']['provider'], 'alpaca')

    def test_no_index_proxy_or_provider_downgrade(self):
        provider,_=provider_fixture()
        with self.assertRaisesRegex(OptionsDataError,'saham/ETF'):provider.load('^GSPC')
        session=Mock();session.headers={}
        session.get.return_value=Mock(status_code=403,headers={})
        provider=AlpacaOptionsProvider(session=session,config=CONFIG)
        with patch('alpaca_options.time.sleep'):
            with self.assertRaises(OptionsDataError):provider._get(DATA_URL,'/test',{},float('inf'))
        self.assertEqual(session.get.call_count,1)
        self.assertFalse(session.get.call_args.kwargs['allow_redirects'])

    def test_rate_limit_retries_are_bounded_and_errors_do_not_leak(self):
        session=Mock();session.headers={}
        session.get.return_value=Mock(status_code=429,headers={'Retry-After':'0'},text='fixture-secret')
        provider=AlpacaOptionsProvider(session=session,config=CONFIG)
        with patch('alpaca_options.time.sleep'):
            with self.assertRaises(OptionsDataError) as err:provider._get(DATA_URL,'/test',{},float('inf'))
        self.assertEqual(session.get.call_count,3)
        self.assertNotIn('fixture-secret',str(err.exception))

    def test_api_visible_config_errors_and_no_synthetic_vvix(self):
        client=TestClient(greeks_api.app)
        with patch('Greeks.AlpacaOptionsProvider',side_effect=OptionsDataError('Missing fixture key',503)):
            response=client.get('/api/greeks?ticker=TESTKEY')
        self.assertEqual(response.status_code,503)
        self.assertEqual(client.get('/api/greeks/vvix').status_code,501)
        public=client.get('/api/greeks/provider').json()
        self.assertNotIn('secret',json.dumps(public).lower())

    def test_feed_change_requires_restart_before_cross_feed_reads_or_writes(self):
        with patch('greeks_api.provider_status',return_value={'feed':'opra'}), patch('greeks_api.ACTIVE_FEED','indicative'):
            response=TestClient(greeks_api.app).get('/api/greeks?ticker=SPY')
        self.assertEqual(response.status_code,503)
        self.assertIn('Restart',response.json()['detail'])

    def test_index_proxies_scaling_and_provenance(self):
        provider, _ = provider_fixture()
        bundle = provider.load('SPX')
        self.assertEqual(bundle['spot'], 1000.0) # 100 * 10
        self.assertEqual(bundle['provenance']['symbol'], 'SPX')
        self.assertEqual(bundle['provenance']['proxy_symbol'], 'SPY')
        self.assertEqual(bundle['provenance']['proxy_multiplier'], 10.0)
        self.assertTrue(bundle['provenance']['is_index_proxy'])
        first_expiry = list(bundle['chains'].keys())[0]
        calls, puts = bundle['chains'][first_expiry]
        self.assertEqual(calls.iloc[0]['strike'], 1000.0) # 100 * 10
        self.assertEqual(calls.iloc[0]['bid'], 20.0) # 2 * 10
        self.assertEqual(calls.iloc[0]['ask'], 22.0) # 2.2 * 10

        # Test Greeks Engine integration for SPX
        engine = OptionsInventoryEngine('SPX')
        engine._provider = provider
        snap = engine.compute_dict()
        self.assertEqual(snap['ticker'], 'SPX')
        self.assertEqual(snap['spot'], 1000.0)
        self.assertTrue(snap['provenance']['is_index_proxy'])
        self.assertEqual(snap['provenance']['proxy_symbol'], 'SPY')

    def test_legacy_history_is_read_only_and_retains_original_quality(self):
        import hashlib
        root=Path(temp.name)/'legacy'; (root/'data').mkdir(parents=True,exist_ok=True)
        legacy_path=root/'data'/'greeks.db'
        db=GreeksDatabase(str(legacy_path))
        provider,_=provider_fixture();engine=OptionsInventoryEngine('SPY');engine._provider=provider
        snapshot=engine.compute_dict();snapshot['data_source']='synthetic';snapshot.pop('provenance')
        db.insert_snapshot(snapshot)
        before=hashlib.sha256(legacy_path.read_bytes()).hexdigest()
        with patch('greeks_api.__file__',str(root/'greeks_api.py')):
            response=TestClient(greeks_api.app).get('/api/greeks/history?ticker=SPY&dataset=legacy-yahoo')
        self.assertEqual(response.status_code,200)
        history=response.json()['history']
        self.assertEqual(history[0]['data_source'],'synthetic')
        self.assertEqual(history[0]['provenance']['provider'],'yahoo')
        self.assertEqual(before,hashlib.sha256(legacy_path.read_bytes()).hexdigest())


if __name__=='__main__':unittest.main()
