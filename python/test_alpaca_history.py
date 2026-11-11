import unittest
from datetime import date, datetime, timezone
from unittest.mock import Mock
from pydantic import ValidationError
from alpaca_history import HistoryQuery, bounds, bars_for, pages, identity, coverage
from alpaca_options import OptionsDataError

CALL='SPY260918C00765000'
PUT='SPY260918P00765000'
def query(**kwargs):
    return HistoryQuery(**dict(ticker='SPY',symbols=[CALL,PUT],start='2026-09-14',end='2026-09-18',**kwargs))

class HistoryTests(unittest.TestCase):
    def test_validation_identity_and_dst_bounds(self):
        self.assertEqual(identity(CALL)['strike'],765)
        self.assertEqual(identity(PUT)['side'],'put')
        for overrides in [{'symbols':['QQQ260918C00765000']},{'symbols':['SPY261332C00765000']},{'start':'2020-01-01'},{'end':'2099-01-01'},{'start':'2026-09-01','interval':'1Min'}]:
            args=dict(ticker='SPY',symbols=[CALL],start='2026-09-14',end='2026-09-18');args.update(overrides)
            with self.assertRaises(ValidationError):HistoryQuery(**args)
        req=HistoryQuery(ticker='SPY',symbols=[CALL],start='2026-03-07',end='2026-03-09')
        start,end=bounds(req);self.assertEqual((end-start).total_seconds(),71*3600)
    def test_bars_missing_invalid_and_duplicates(self):
        req=query();start,end=bounds(req)
        row={'t':'2026-09-14T14:00:00Z','o':1,'h':2,'l':.5,'c':1.5,'v':0}
        bars,info=bars_for([{CALL:[row,row,{**row,'t':end.isoformat()},{**row,'h':.1}]}],CALL,start,end)
        self.assertEqual(len(bars),1);self.assertEqual(bars[0]['volume'],0);self.assertIsNone(bars[0]['vwap'])
        self.assertEqual(info,{'rejected_rows':2,'duplicate_rows':1})
        with self.assertRaises(OptionsDataError):bars_for([{CALL:[row,{**row,'v':10}]}],CALL,start,end)
        self.assertEqual(coverage(bars,req,'2026-09-17')['sessions_without_bars'],['2026-09-15','2026-09-16','2026-09-17'])
        self.assertEqual(coverage(bars,req,'2026-09-17')['after_expiry_sessions'],['2026-09-18'])
    def test_pagination_complete_and_failure_bounds(self):
        provider=Mock();provider._get.side_effect=[{'bars':{CALL:[]},'next_page_token':'next'},{'bars':{PUT:[]}}]
        self.assertEqual(len(pages(provider,'base','path',{},'bars',100)),2)
        self.assertEqual(provider._get.call_args.args[2]['page_token'],'next')
        provider=Mock();provider._get.return_value={'bars':{},'next_page_token':'loop'}
        with self.assertRaises(OptionsDataError):pages(provider,'base','path',{},'bars',100)
        provider=Mock();provider._get.return_value={'bars':{CALL:[{},{}]}}
        with self.assertRaises(OptionsDataError):pages(provider,'base','path',{},'bars',100,maximum=1)



class ProviderTests(unittest.TestCase):
    def test_history_uses_bars_only_cache_and_no_synthetic_greeks(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        import alpaca_history as module
        row={'t':'2026-09-14T14:00:00Z','o':1,'h':2,'l':.5,'c':1.5,'v':20,'vw':1.3,'n':4}
        provider=Mock();provider._get.side_effect=[{'bars':{CALL:[row]}},{'bars':{'SPY':[{**row,'o':760,'h':770,'l':750,'c':765}]}}]
        with tempfile.TemporaryDirectory() as folder, patch.object(module,'DB_PATH',Path(folder)/'history.db'):
            result=module.historical_prices(query(),provider)
            self.assertFalse(result['cache_hit']);self.assertEqual(len(result['series']),2)
            self.assertEqual(result['series'][1]['bars'],[])
            self.assertEqual(result['capabilities']['historical_greeks'],False)
            self.assertNotIn('feed',provider._get.call_args_list[0].args[2])
            self.assertEqual(provider._get.call_args_list[1].args[2]['adjustment'],'raw')
            self.assertEqual(provider._get.call_args_list[1].args[2]['asof'],'-')
            self.assertTrue(module.historical_prices(query(),provider)['cache_hit']);self.assertEqual(provider._get.call_count,2)
            other=query(stock_feed='sip');self.assertIsNone(module.cached(other))
            provider._get.side_effect=OptionsDataError('Unavailable',503)
            with self.assertRaises(OptionsDataError):module.historical_prices(query(refresh=True),provider)
            self.assertTrue(module.cached(query())['cache_hit'])
    def test_underlying_failure_preserves_options_but_never_caches_partial(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        import alpaca_history as module
        provider=Mock();provider._get.side_effect=[{'bars':{}},OptionsDataError('Not entitled',503)]
        with tempfile.TemporaryDirectory() as folder, patch.object(module,'DB_PATH',Path(folder)/'history.db'):
            result=module.historical_prices(query(),provider)
            self.assertTrue(result['warnings']);self.assertIsNone(module.cached(query()))
    def test_routes_and_expired_discovery_do_not_return_current_oi(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        import alpaca_history as module
        app=FastAPI();app.include_router(module.router);client=TestClient(app)
        row=dict(symbol=CALL,root_symbol='SPY',expiration_date='2026-09-18',size=100,strike_price='765',type='call',status='inactive',open_interest=999,open_interest_date='2026-09-22')
        provider=Mock(trading_url='https://paper-api.alpaca.markets');provider._get.side_effect=[{'option_contracts':[]},{'option_contracts':[row,{**row,'symbol':PUT,'size':10}]}]
        with tempfile.TemporaryDirectory() as folder, patch.object(module,'DB_PATH',Path(folder)/'history.db'), patch.object(module,'AlpacaOptionsProvider',return_value=provider):
            r=client.get('/api/greeks/alpaca-history/contracts?ticker=SPY&expiry=2026-09-18')
            self.assertEqual(r.status_code,200);self.assertEqual(r.json()['excluded'],1)
            self.assertEqual(len(r.json()['contracts']),1);self.assertNotIn('open_interest',r.text)
            self.assertEqual([c.args[2]['status'] for c in provider._get.call_args_list],['active','inactive'])
            self.assertEqual(client.post('/api/greeks/alpaca-history/prices',json={**query().model_dump(mode='json'),'symbols':['QQQ260918C00765000']}).status_code,422)
            self.assertEqual(client.get('/api/greeks/alpaca-history/status?ticker=SPY').status_code,200)

class UnderlyingTests(unittest.TestCase):
    def setUp(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        import alpaca_history as module
        self.module=module;self.tmp=tempfile.TemporaryDirectory()
        self.patch=patch.object(module,'DB_PATH',Path(self.tmp.name)/'prices.db');self.patch.start()
    def tearDown(self): self.patch.stop();self.tmp.cleanup()
    def req(self,**kwargs):
        args=dict(ticker='SPY',start='2026-03-06',end='2026-03-09',interval='5Min');args.update(kwargs)
        return self.module.UnderlyingQuery(**args)
    def row(self,t,**kwargs): return dict(t=t,o=100,h=103,l=99,c=102,v=10,**kwargs)
    def test_underlying_pagination_rth_dst_cache_feed_and_failed_refresh(self):
        from unittest.mock import patch
        module=self.module;provider=Mock()
        provider._get.side_effect=[{'bars':{'SPY':[self.row('2026-03-06T14:30:00Z'),self.row('2026-03-06T13:30:00Z')]},'next_page_token':'next'},
            {'bars':{'SPY':[self.row('2026-03-09T13:30:00Z'),self.row('2026-03-09T13:31:00Z'),self.row('2026-03-09T20:00:00Z')]}}]
        result=module.underlying_prices(self.req(),provider)
        self.assertEqual([b['date'] for b in result['bars']],['2026-03-06','2026-03-09'])
        self.assertEqual(result['quality']['outside_regular_session'],2)
        self.assertEqual(result['quality']['rejected_rows'],1)
        self.assertEqual([s['previous_session'] for s in result['session_calendar']],['2026-03-05','2026-03-06'])
        self.assertEqual(result['session_calendar'][1]['open_at']-result['session_calendar'][0]['open_at'],71*3600)
        self.assertEqual(provider._get.call_args_list[1].args[2]['page_token'],'next')
        self.assertTrue(module.underlying_prices(self.req(),provider)['cache_hit'])
        self.assertIsNone(module.cached(self.req(stock_feed='sip')))
        self.assertNotEqual(module.cache_key(self.req()),module.cache_key(HistoryQuery(ticker='SPY',symbols=[CALL],start='2026-03-06',end='2026-03-09',interval='5Min')))
        with patch.object(module,'provider_status',return_value={}):self.assertEqual(module.status('SPY')['cached_queries'],[])
        provider._get.side_effect=OptionsDataError('SIP entitlement unavailable',403)
        with self.assertRaises(OptionsDataError):module.underlying_prices(self.req(refresh=True),provider)
        self.assertEqual(module.cached(self.req())['bars'],result['bars'])
    def test_hourly_open_anchored_early_close_partial_and_empty(self):
        module=self.module;provider=Mock()
        start=int(datetime.fromisoformat('2025-11-28T14:30:00+00:00').timestamp())
        provider._get.return_value={'bars':{'SPY':[self.row(datetime.fromtimestamp(t,timezone.utc).isoformat(),vw=101,n=1) for t in range(start,start+12600,300) if t!=start+300]}}
        req=self.req(start='2025-11-28',end='2025-11-28',interval='1Hour')
        result=module.underlying_prices(req,provider)
        self.assertEqual(provider._get.call_args.args[2]['timeframe'],'5Min')
        self.assertEqual([b['time'] for b in result['bars']],[start+i*3600 for i in range(4)])
        self.assertEqual([b['partial'] for b in result['bars']],[True,False,False,False])
        self.assertEqual(result['bars'][-1]['volume'],60)
        self.assertEqual(result['session_calendar'][0]['close_at'],start+12600)
        provider._get.return_value={'bars':{}}
        result=module.underlying_prices(self.req(stock_feed='sip'),provider)
        self.assertEqual(result['bars'],[]);self.assertEqual(len(result['coverage']['sessions_without_bars']),2)
    def test_endpoint_validates_limits_and_exposes_entitlement_without_downgrade(self):
        from unittest.mock import patch
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        module=self.module;app=FastAPI();app.include_router(module.router);client=TestClient(app)
        for interval,days in [('1Min',8),('5Min',32),('15Min',63),('1Hour',181)]:
            from datetime import timedelta
            with self.assertRaises(ValidationError):self.req(start='2025-01-01',end=str(date(2025,1,1)+timedelta(days=days-1)),interval=interval)
        provider=Mock();provider._get.side_effect=OptionsDataError('SIP entitlement unavailable',403)
        with patch.object(module,'AlpacaOptionsProvider',return_value=provider):
            response=client.post('/api/greeks/alpaca-history/underlying',json=self.req(stock_feed='sip').model_dump(mode='json'))
            self.assertEqual(response.status_code,403);self.assertIn('entitlement',response.text)
            self.assertEqual(provider._get.call_count,1);self.assertEqual(provider._get.call_args.args[2]['feed'],'sip')
        self.assertEqual(client.post('/api/greeks/alpaca-history/underlying',json={'ticker':'../SPY'}).status_code,422)

if __name__=='__main__':unittest.main()

