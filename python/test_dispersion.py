"""Dispersion regressions: mocked providers only; no paid requests or production archives."""
import copy
from datetime import datetime, timedelta, timezone
import time
import unittest
from unittest.mock import patch, Mock
from types import SimpleNamespace
import numpy as np
import pandas as pd
from fastapi.testclient import TestClient
from alpaca_options import AlpacaOptionsProvider, OptionsDataError, NY, DATA_URL
from dispersion import dispersion_engine as e
from dispersion import svi_model as svi
from dispersion.api import app

NOW = datetime(2026, 9, 14, 15, 0, tzinfo=timezone.utc)
EXPIRY = "2026-09-28"
CONFIG = {"APCA_API_KEY_ID": "fixture", "APCA_API_SECRET_KEY": "fixture", "ALPACA_OPTIONS_FEED": "indicative"}


def bundle(symbol="SPY", iv=.25, expiry=EXPIRY, quote=NOW):
    legs = []
    for kind in ("call", "put"):
        legs.append(pd.DataFrame([{"contract_symbol": symbol+kind, "strike": 100., "openinterest": 200,
            "volume": None, "bid": 2., "ask": 2.2, "impliedvolatility": iv, "iv_source": "alpaca",
            "expiry": expiry, "option_type": kind, "oi_date": "2026-09-11", "quote_timestamp": quote.isoformat()}]))
    return {"spot": 100., "chains": {expiry: tuple(legs)},
            "provenance": {"feed": "indicative", "stock_feed": "iex", "provider": "alpaca",
              "retrieved_at": NOW.isoformat(), "spot_timestamp": quote.isoformat(), "spot_basis": "latestTrade",
              "listed_expiries": [expiry]}}


def prices(reverse=False):
    sessions = e.calendar(2026).sessions_in_range("2026-07-01", "2026-09-11")
    changes = np.sin(np.arange(len(sessions)))*.012
    if reverse: changes = -changes
    return pd.Series(100*np.exp(np.cumsum(changes)), index=sessions)


def asset(symbol, req, deadline, provider, now):
    return {"ticker": symbol, "bundle": bundle(symbol), "prices": e.session_prices(prices(), now),
            "errors": [], "cache": {"options": {"stale": False}, "prices": {"stale": False}}}


def holdings(*args):
    return {"rows": [{"symbol": "AAPL", "name": "Apple", "weight": .2},
                     {"symbol": "MSFT", "name": "Microsoft", "weight": .1}],
            "coverage": .3, "holdings_asof": None, "retrieved_at": NOW.isoformat(),
            "source": "fixture", "scope_hash": "fixture", "cache": {"stale": False, "error": None}}


class DispersionTests(unittest.TestCase):
    def setUp(self):
        e._cache.clear()
        self.req = e.AnalysisRequest()

    def test_native_same_strike_mean_and_quality_filters(self):
        data = bundle()
        data["chains"][EXPIRY][1].loc[0, "impliedvolatility"] = .35
        pair = e.atm_pair(data, EXPIRY, self.req, NOW, e.session_context(NOW))
        self.assertAlmostEqual(pair["atm_iv"], 30)
        self.assertEqual(pair["reasons"], [])
        data["chains"][EXPIRY][0].loc[0, "openinterest"] = 10
        data["chains"][EXPIRY][1].loc[0, "ask"] = 4
        pair = e.atm_pair(data, EXPIRY, self.req, NOW, e.session_context(NOW))
        self.assertTrue(any("OI below" in x for x in pair["reasons"]))
        self.assertTrue(any("spread exceeds" in x for x in pair["reasons"]))

    def test_missing_expiry_pair_and_provider_iv_are_not_filled(self):
        self.assertIsNone(e.atm_pair(bundle(), "2026-09-29", self.req, NOW, e.session_context(NOW))["atm_iv"])
        data = bundle()
        data["chains"][EXPIRY][1].loc[0, "strike"] = 102
        self.assertIsNone(e.atm_pair(data, EXPIRY, self.req, NOW, e.session_context(NOW))["atm_iv"])
        data = bundle()
        data["chains"][EXPIRY][0].loc[0, "iv_source"] = "mid_bsm"
        self.assertIsNone(e.atm_pair(data, EXPIRY, self.req, NOW, e.session_context(NOW))["atm_iv"])

    def test_atm_distance_no_liquidity_cherry_picking(self):
        data = bundle()
        for frame in data["chains"][EXPIRY]: frame.loc[0, "strike"] = 106
        self.assertIsNone(e.atm_pair(data, EXPIRY, self.req, NOW, e.session_context(NOW))["atm_iv"])

    def test_listed_expiry_without_native_pair_is_skipped_and_disclosed(self):
        data = bundle(expiry='2026-09-29')
        data['provenance']['listed_expiries'] = [EXPIRY, '2026-09-29']
        selected, nearest = e.choose_expiry(data, self.req, NOW)
        self.assertEqual(nearest, EXPIRY)
        self.assertEqual(selected, '2026-09-29')

    def test_realized_vol_exact_sessions_and_gap(self):
        p = e.session_prices(prices(), NOW)
        result = e.realized_vol(p, 20)
        expected = np.log(p/p.shift(1)).tail(20).std(ddof=1)*np.sqrt(252)*100
        self.assertAlmostEqual(result["rv"], expected)
        p.iloc[-5] = np.nan
        self.assertIsNone(e.realized_vol(p, 20)["rv"])
        self.assertEqual(e.realized_vol(p, 20)["rv_samples"], 18)
        future = p.copy(); future.loc[pd.Timestamp("2026-09-14")] = 900
        self.assertNotIn(pd.Timestamp("2026-09-14"), e.session_prices(future, NOW).index)

    def test_negative_correlation_and_missing_matrix_cells(self):
        a = e.session_prices(prices(), NOW)
        b = e.session_prices(prices(True), NOW)
        matrix = e.correlation_matrix({"A": {"prices": a}, "B": {"prices": b}, "C": {"prices": None}},20)
        self.assertLess(matrix["values"][0][1], -.99)
        self.assertIsNone(matrix["values"][0][2])
        result = e.selected_basket_correlation([{"symbol":"A","weight":.2},{"symbol":"B","weight":.1}],
                                               {"A":{"prices":a},"B":{"prices":b}},20)
        self.assertLess(result, -.99)

    def test_dst_early_close_and_completed_session_freshness(self):
        summer = e.session_context(datetime(2026,7,1,14,tzinfo=timezone.utc))
        winter = e.session_context(datetime(2026,1,7,14,tzinfo=timezone.utc))
        self.assertTrue(summer["regular_session"])
        self.assertFalse(winter["regular_session"])
        after = datetime(2026,11,27,19,tzinfo=timezone.utc)
        context = e.session_context(after)
        self.assertEqual(context["session_close"], "2026-11-27T18:00:00+00:00")
        self.assertTrue(e.freshness("2026-11-27T17:50:00Z", after, context))
        self.assertFalse(e.freshness("2026-11-27T18:30:00Z", after, context))
        self.assertFalse(e.freshness((NOW-timedelta(minutes=31)).isoformat(),NOW,e.session_context(NOW)))

    def test_rank_direction_and_deterministic_ties(self):
        def row(symbol,gap,spread,oi,eligible=True):
            return {"ticker":symbol,"iv_rv_gap":gap,"spread_pct":spread,"min_oi":oi,"eligible":eligible}
        ranked = e.rankings([row("A",-2,10,100),row("B",-2,5,100),row("C",-2,5,200),
                            row("D",3,5,100),row("E",8,5,100),row("F",-100,1,1000,False)])
        self.assertEqual(ranked["iv_below_rv"],["C","B","A"])
        self.assertEqual(ranked["iv_above_rv"],["E","D"])

    def test_analysis_keeps_weights_and_excludes_watchlist_from_basket(self):
        with patch.object(e,"load_holdings",holdings), patch.object(e,"load_asset",asset):
            result=e.analysis(e.AnalysisRequest(watchlist=["NVDA","aapl","NVDA"]),now=NOW)
        self.assertEqual(result["holdings"]["coverage"],.3)
        self.assertIsNone(result["summary"]["implied_correlation"])
        self.assertIsNone(result["summary"]["signal"])
        self.assertAlmostEqual(result["summary"]["iv_weight_coverage"],.3)
        self.assertAlmostEqual(result["summary"]["selected_basket_iv"],25)
        self.assertEqual(len(result["candidates"]),3)
        self.assertIsNone(next(r for r in result["candidates"] if r["ticker"]=="NVDA")["weight"])

    def test_expiry_missing_and_failed_ticker_remain_visible(self):
        def bad(symbol,*args):
            value=asset(symbol,*args)
            if symbol=="MSFT": value["bundle"]=bundle(symbol,expiry="2026-09-25")
            if symbol=="NVDA": value["bundle"]=None;value["errors"]=["Alpaca 403 feed entitlement"]
            return value
        with patch.object(e,"load_holdings",holdings), patch.object(e,"load_asset",bad):
            result=e.analysis(e.AnalysisRequest(watchlist=["NVDA"]),now=NOW)
        self.assertEqual(len(result["candidates"]),3)
        self.assertFalse(next(r for r in result["candidates"] if r["ticker"]=="MSFT")["eligible"])
        self.assertIsNone(next(r for r in result["candidates"] if r["ticker"]=="NVDA")["atm_iv"])

    def test_cache_feed_scope_refresh_failure_preserves_capture(self):
        calls=[]
        def load(): calls.append(1);return {"value":25}
        first,meta=e.cached_source(("option","SPY","iex"),load)
        _,hit=e.cached_source(("option","SPY","iex"),load)
        self.assertTrue(hit["hit"]);self.assertEqual(len(calls),1)
        e.cached_source(("option","SPY","sip"),load)
        self.assertEqual(len(calls),2)
        def fail(): raise OptionsDataError("Alpaca 403",503)
        old,stale=e.cached_source(("option","SPY","iex"),fail,True)
        self.assertEqual(old,first);self.assertEqual(stale["captured_at"],meta["captured_at"]);self.assertTrue(stale["stale"])

    def test_deadline_returns_visible_partial_rows(self):
        def slow(*args):
            time.sleep(.15);return holdings()
        start=time.monotonic()
        with patch.object(e,"load_holdings",slow):
            result=e.analysis(e.AnalysisRequest(watchlist=["NVDA"]),deadline=start+.03,now=NOW)
        self.assertLess(time.monotonic()-start,.14)
        self.assertEqual(result["candidates"][0]["ticker"],"NVDA")
        self.assertFalse(result["candidates"][0]["eligible"])

    def test_api_validation_and_legacy_share_analysis(self):
        client=TestClient(app)
        self.assertEqual(client.post("/api/dispersion/analysis",json={"watchlist":["AAPL;bad"]}).status_code,422)
        self.assertEqual(client.post("/api/dispersion/analysis",json={"min_oi":-1}).status_code,422)
        with patch.object(e,"load_holdings",holdings), patch.object(e,"load_asset",asset):
            with patch("dispersion.api.analysis",lambda req: e.analysis(req,now=NOW)):
                response=client.post("/api/dispersion/analysis",json={})
                old=client.get("/api/dispersion/signal?index=IWM&window=10")
        self.assertEqual(response.status_code,200)
        self.assertEqual(old.status_code,200)
        self.assertIsNone(old.json()["signal_strength"])
        self.assertIsNone(old.json()["trade_blueprint"])

    def test_svi_failures_and_negative_variance_never_generate_curves(self):
        failed=svi.fit_svi(np.array([1,2]),np.array([.2,.3]),100,14/365)
        self.assertIsNone(failed["params"]);self.assertEqual(svi.generate_svi_curve(failed["params"],100,14/365),[])
        self.assertTrue(np.isnan(svi.svi_iv(np.array([0.]),.1,-1,0,0,0,.1)).all())
        self.assertFalse(svi.check_butterfly_free(np.linspace(-1,1,10),-1,0,0,0,.1))
        failure=SimpleNamespace(success=False,fun=1,x=np.array([1,1,0,0,1]))
        with patch.object(svi,"minimize",return_value=failure),patch.object(svi,"differential_evolution",return_value=failure):
            result=svi.fit_svi(np.arange(80,121,5),np.ones(9)*.25,100,.1)
        self.assertEqual(result["fit_quality"],"FAILED");self.assertIsNone(result["params"])


class ProviderExtensionTests(unittest.TestCase):
    def provider(self):
        now=datetime.now(timezone.utc);today=now.astimezone(NY).date();expiry=str(today+timedelta(days=14))
        contracts=[];snapshots={}
        for kind in ("call","put"):
            symbol="SPY"+kind
            contracts.append({"symbol":symbol,"root_symbol":"SPY","size":"100","type":kind,"strike_price":"100",
                "expiration_date":expiry,"open_interest":"200","open_interest_date":str(today)})
            snapshots[symbol]={"latestQuote":{"bp":2,"ap":2.2,"t":now.isoformat()},"impliedVolatility":.25}
        provider=AlpacaOptionsProvider(config=CONFIG);calls=[]
        def get(base,path,params,deadline):
            calls.append((path,dict(params)))
            if path.endswith("/snapshot"):return {"latestTrade":{"p":100,"t":now.isoformat()}}
            if path.endswith("/contracts"):return {"option_contracts":contracts}
            if "/snapshots/" in path:return {"snapshots":snapshots}
            raise AssertionError("Volume request not expected")
        provider._get=get
        return provider,calls

    def test_bounds_no_volume_metadata_refresh_and_default_compatibility(self):
        provider,calls=self.provider()
        result=provider.load("SPY",min_dte=7,max_dte=35,include_volume=False)
        self.assertFalse(result["provenance"]["volume_requested"])
        params=next(p for path,p in calls if path.endswith("/contracts"))
        self.assertEqual((datetime.fromisoformat(params["expiration_date_lte"])-datetime.fromisoformat(params["expiration_date_gte"])).days,28)
        provider.load("SPY",min_dte=7,max_dte=35,include_volume=False)
        self.assertEqual(sum(path.endswith("/contracts") for path,_ in calls),1)
        provider.load("SPY",min_dte=7,max_dte=35,include_volume=False,refresh=True)
        self.assertEqual(sum(path.endswith("/contracts") for path,_ in calls),2)
        with self.assertRaises(OptionsDataError): provider.load("SPY",min_dte=35,max_dte=7)

    def test_pagination_and_entitlement_no_feed_change(self):
        provider,_=self.provider()
        provider._get=Mock(side_effect=[{"snapshots":{"a":{}},"next_page_token":"p"},{"snapshots":{"b":{}}}])
        self.assertEqual(len(provider._pages(DATA_URL,"/x",{},"snapshots",float("inf"))),2)
        self.assertEqual(provider._get.call_args_list[1].args[2]["page_token"],"p")
        provider,_=self.provider()
        provider.session.get=Mock(return_value=SimpleNamespace(status_code=403))
        with self.assertRaisesRegex(OptionsDataError,"entitlement feed indicative"):
            AlpacaOptionsProvider._get(provider,DATA_URL,"/x",{},time.monotonic()+3)
        self.assertEqual(provider.feed,"indicative")

    def test_empty_chain_is_an_error(self):
        provider,_=self.provider()
        provider._get=lambda base,path,params,deadline: {"latestTrade":{"p":100,"t":datetime.now(timezone.utc).isoformat()}} if path.endswith("/snapshot") else {"option_contracts":[]}
        with self.assertRaisesRegex(OptionsDataError,"No Alpaca contracts"):
            provider.load("SPY",min_dte=7,max_dte=35,include_volume=False)

    def test_offhours_uses_completed_daily_close_with_original_timestamp(self):
        provider,_=self.provider()
        after=datetime(2026,11,27,19,tzinfo=timezone.utc)
        original=provider._get
        def get(base,path,params,deadline):
            if path.endswith("/snapshot"):
                return {"latestTrade":{"p":130,"t":after.isoformat()},
                        "dailyBar":{"c":100,"t":"2026-11-27T05:00:00Z"}}
            return original(base,path,params,deadline)
        provider._get=get
        class FixedDatetime(datetime):
            @classmethod
            def now(cls,tz=None): return after
        with patch("alpaca_options.datetime",FixedDatetime):
            try:
                result=provider.load("SPY",min_dte=7,max_dte=35,include_volume=False,regular_session_only=True)
            except OptionsDataError:
                # Metadata fixture uses actual date; inspect the stock selection
                # independently through provenance only with matching fixture dates.
                expiry="2026-12-11"
                original_pages=provider._pages
                def pages(base,path,params,field,deadline):
                    data=original_pages(base,path,params,field,deadline)
                    if field=="option_contracts":
                        for page in data:
                            for c in page:c["expiration_date"]=expiry;c["open_interest_date"]="2026-11-27"
                    if field=="snapshots":
                        for page in data:
                            for snap in page.values():snap["latestQuote"]["t"]="2026-11-27T17:50:00Z"
                    return data
                provider._pages=pages
                result=provider.load("SPY",min_dte=7,max_dte=35,include_volume=False,regular_session_only=True,refresh=True)
        self.assertEqual(result["spot"],100)
        self.assertEqual(result["provenance"]["spot_timestamp"],"2026-11-27T18:00:00+00:00")
        self.assertEqual(result["provenance"]["spot_source_timestamp"],"2026-11-27T05:00:00+00:00")


if __name__=="__main__":
    unittest.main()
