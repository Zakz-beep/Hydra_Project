import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

import greeks_api
import vanna_lab
from Greeks import RISK_FREE_RATE, bsm_greeks


def sample_snapshot():
    return {
        'ticker': 'SPY', 'timestamp': '2026-09-25T14:00:00+00:00', 'spot': 100.0,
        'data_source': 'live', 'provenance': {'provider': 'alpaca', 'risk_free_rate': RISK_FREE_RATE,
            'quote_newest': '2026-09-25T13:59:00+00:00', 'oi_dates': ['2026-09-24']},
        'by_expiry': {'7': {'strikes': [
            {'expiry': '2026-10-02', 'dte': 7, 'option_type': 'put', 'strike': 95.0, 'iv': .4, 'oi': 1000},
            {'expiry': '2026-10-02', 'dte': 7, 'option_type': 'call', 'strike': 105.0, 'iv': .4, 'oi': 500},
        ]}},
    }


class VannaScenarioTests(unittest.TestCase):
    def test_short_put_iv_crush_requires_buy_and_long_put_reverses(self):
        snap = sample_snapshot()
        short = vanna_lab.vanna_scenario(snap, '2026-10-02', -2, 'short_puts', .25)
        long = vanna_lab.vanna_scenario(snap, '2026-10-02', -2, 'long_puts', .25)
        self.assertGreater(short['total_hedge_shares'], 0)
        self.assertEqual(long['total_hedge_shares'], -short['total_hedge_shares'])
        self.assertEqual(short['eligible_contracts'], 1)
        self.assertEqual(short['peak_strike']['strike'], 95.0)

    def test_zero_shock_and_iv_bounds_do_not_fabricate_flow(self):
        snap = sample_snapshot()
        self.assertEqual(vanna_lab.vanna_scenario(snap, 'all', 0, 'short_both', 1)['total_hedge_shares'], 0)
        snap['by_expiry']['7']['strikes'][0]['iv'] = .015
        with self.assertRaisesRegex(ValueError, 'No contracts remain'):
            vanna_lab.vanna_scenario(snap, 'all', -2, 'short_puts', 1)

    def test_route_rejects_snapshot_mismatch(self):
        with patch.object(greeks_api, '_get_snapshot', return_value=sample_snapshot()):
            response = TestClient(greeks_api.app).get('/api/greeks/vanna-lab?ticker=SPY&snapshot=old')
            self.assertEqual(response.status_code, 409)
            response = TestClient(greeks_api.app).get('/api/greeks/vanna-lab?ticker=SPY&snapshot=2026-09-25T14%3A00%3A00%2B00%3A00')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()['profile'], 'short_puts')


class IvWatchTests(unittest.TestCase):
    def test_midpoint_iv_watch_requires_recent_aligned_quote(self):
        class FixedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 9, 25, 14, 0, tzinfo=timezone.utc)

        price = bsm_greeks(100, 100, .5 / 365, RISK_FREE_RATE, .5, 'put')['price']

        class Provider:
            feed = 'indicative'
            stock_feed = 'iex'

            def _get(self, _base, path, _params, _deadline):
                if path.startswith('/v1beta1/options'):
                    return {'snapshots': {'SPY260925P00100000': {'latestQuote': {
                        'bp': price * .99, 'ap': price * 1.01, 't': '2026-09-25T13:59:30+00:00'}}}}
                return {'latestTrade': {'p': 100, 't': '2026-09-25T13:59:31+00:00'}}

        with patch.object(vanna_lab, 'AlpacaOptionsProvider', Provider), patch.object(vanna_lab, 'datetime', FixedDateTime):
            result = vanna_lab._watch_cached('SPY260925P00100000', 1, 'indicative', 'iex')
            self.assertAlmostEqual(result['iv'], .5, places=3)
            self.assertIsNone(result['reason'])

        class StaleProvider(Provider):
            def _get(self, base, path, params, deadline):
                result = super()._get(base, path, params, deadline)
                if path.startswith('/v1beta1/options'):
                    result['snapshots']['SPY260925P00100000']['latestQuote']['t'] = '2026-09-25T13:50:00+00:00'
                return result

        with patch.object(vanna_lab, 'AlpacaOptionsProvider', StaleProvider), patch.object(vanna_lab, 'datetime', FixedDateTime):
            result = vanna_lab._watch_cached('SPY260925P00100000', 2, 'indicative', 'iex')
            self.assertIsNone(result['iv'])
            self.assertIn('recent', result['reason'])


if __name__ == '__main__':
    unittest.main()
