import math
import unittest
from copy import deepcopy
from unittest.mock import patch

from fastapi.testclient import TestClient

import greeks_api
from hedge_flow import hedge_flow_scenario, hedge_flow_live


def snapshot():
    return {
        'ticker': 'SPY', 'timestamp': '2026-09-29T14:00:00+00:00', 'spot': 100.,
        'data_source': 'live', 'provenance': {
            'provider': 'alpaca', 'risk_free_rate': .05, 'stock_feed': 'iex',
            'previous_session_volume': 1000000, 'previous_session_volume_date': '2026-09-28',
            'quote_newest': '2026-09-29T13:59:00+00:00', 'oi_dates': ['2026-09-28'],
            'spot_timestamp': '2026-09-29T13:59:30+00:00', 'feed': 'indicative',
        },
        'by_expiry': {'7': {'strikes': [
            {'contract_symbol': 'SPY261006C00100000', 'expiry': '2026-10-06', 'dte': 7,
             'option_type': 'call', 'strike': 100., 'iv': .3, 'oi': 1000,
             'iv_source': 'alpaca', 'quote_timestamp': '2026-09-29T13:59:00+00:00'},
            {'contract_symbol': 'SPY261006P00100000', 'expiry': '2026-10-06', 'dte': 7,
             'option_type': 'put', 'strike': 100., 'iv': .3, 'oi': 1000,
             'iv_source': 'mid_bsm', 'quote_timestamp': '2026-09-29T13:59:00+00:00'},
        ]}},
    }


class HedgeFlowTests(unittest.TestCase):
    def test_joint_shock_shapley_and_inventory_reversal(self):
        snap = snapshot()
        short = hedge_flow_scenario(snap, profile='short_both')
        long = hedge_flow_scenario(snap, profile='long_both')
        self.assertEqual(short['eligible_contracts'], 2)
        self.assertAlmostEqual(short['hedge_shares'], -long['hedge_shares'], places=2)
        self.assertAlmostEqual(short['hedge_shares'], -(
            short['dealer_delta_after_shares'] - short['dealer_delta_before_shares']), places=2)
        self.assertAlmostEqual(short['hedge_shares'], sum(short['attribution_hedge_shares'].values()), places=2)
        self.assertAlmostEqual(short['liquidity']['pressure_pct_of_reference'],
                               short['hedge_shares'] / 1000000 * 100, places=3)
        self.assertEqual(short['liquidity']['stock_feed'], 'iex')
        self.assertEqual(short['expiry_calendar'][0]['top_walls'][0]['expiry'], '2026-10-06')
        self.assertEqual(short['expiry_calendar'][0]['strike_count'], 1)
        self.assertIn('volga_option_dollars_per_iv_pp_squared', short['exposure'])
        self.assertTrue(all(math.isfinite(value) for value in short['exposure'].values()))

    def test_contract_iv_override_and_before_after_greeks(self):
        symbol = 'SPY261006C00100000'
        result = hedge_flow_scenario(snapshot(), spot_move_pct=0, iv_change_pp=2, hours=0,
                                     iv_overrides={symbol: 45})
        call, put = result['contracts']
        self.assertEqual((call['original_iv_pct'], call['scenario_iv_pct'], call['iv_source']), (30, 45, 'alpaca'))
        self.assertTrue(call['iv_override'])
        self.assertEqual((put['original_iv_pct'], put['scenario_iv_pct'], put['iv_source']), (30, 32, 'mid_bsm'))
        self.assertFalse(put['iv_override'])
        self.assertAlmostEqual(call['hedge_shares'], call['dealer_delta_before_shares'] - call['dealer_delta_after_shares'], places=2)
        self.assertAlmostEqual(result['hedge_shares'], sum(row['hedge_shares'] for row in result['contracts']), places=2)
        self.assertNotEqual(call['before']['delta'], call['after']['delta'])
        self.assertIn('theta_day', call['after'])
        self.assertIn('rho_per_rate_pp', call['after'])
        with self.assertRaisesRegex(ValueError, 'does not match'):
            hedge_flow_scenario(snapshot(), iv_overrides={'UNKNOWN': 35})
        with self.assertRaisesRegex(ValueError, 'between 1 and 500'):
            hedge_flow_scenario(snapshot(), iv_overrides={symbol: 501})

    def test_zero_shock_duplicate_buckets_and_missing_liquidity(self):
        snap = snapshot()
        snap['by_expiry']['14'] = snap['by_expiry']['7']
        snap['provenance']['previous_session_volume'] = None
        result = hedge_flow_scenario(snap, spot_move_pct=0, iv_change_pp=0, hours=0)
        self.assertEqual(result['eligible_contracts'], 2)
        self.assertAlmostEqual(result['hedge_shares'], 0)
        self.assertIsNone(result['liquidity']['pressure_pct_of_reference'])
        self.assertEqual(len(result['walls']), 1)

    def test_expiry_and_invalid_iv_excluded(self):
        snap = snapshot()
        snap['by_expiry']['7']['strikes'][1]['iv'] = .02
        result = hedge_flow_scenario(snap, iv_change_pp=-4, hours=0)
        self.assertEqual(result['eligible_contracts'], 1)
        self.assertEqual(result['excluded']['iv_bounds'], 1)
        with self.assertRaisesRegex(ValueError, 'No eligible contracts'):
            hedge_flow_scenario(snap, expiry='2099-01-01')
        snap['data_source'] = 'synthetic'
        with self.assertRaisesRegex(ValueError, 'provider-backed'):
            hedge_flow_scenario(snap)

    def test_upper_iv_bound_keeps_finite_derivatives(self):
        snap = snapshot()
        for row in snap['by_expiry']['7']['strikes']:
            row['iv'] = 5.
        result = hedge_flow_scenario(snap, iv_change_pp=0, hours=0)
        self.assertEqual(result['eligible_contracts'], 2)
        self.assertTrue(all(math.isfinite(value) for value in result['exposure'].values()))

    def test_api_snapshot_capture_mismatch(self):
        with patch.object(greeks_api, '_get_snapshot', return_value=snapshot()):
            client = TestClient(greeks_api.app)
            self.assertEqual(client.get('/api/greeks/hedge-flow?ticker=SPY&snapshot=old').status_code, 409)
            response = client.get('/api/greeks/hedge-flow?ticker=SPY&spot_move_pct=1&iv_change_pp=-4&hours=6')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()['profile'], 'short_both')
            post = client.post('/api/greeks/hedge-flow', json={
                'ticker': 'SPY', 'snapshot': snapshot()['timestamp'],
                'iv_overrides': {'SPY261006C00100000': 45},
            })
            self.assertEqual(post.status_code, 200)
            self.assertEqual(post.json()['contracts'][0]['scenario_iv_pct'], 45)
            self.assertEqual(client.post('/api/greeks/hedge-flow', json={
                'ticker': 'SPY', 'snapshot': 'old',
            }).status_code, 409)

    def test_live_native_iv_fixed_oi_exact_repricing_and_current_exposure(self):
        base = snapshot()
        base['by_expiry']['7']['strikes'][1]['iv_source'] = 'alpaca'
        latest = deepcopy(base)
        latest['timestamp'] = '2026-09-29T14:00:15+00:00'
        latest['spot'] = 101.
        latest['provenance']['spot_timestamp'] = latest['timestamp']
        for row in latest['by_expiry']['7']['strikes']:
            row.update(iv=.35, oi=9000, quote_timestamp=latest['timestamp'])
        result = hedge_flow_live(base, latest)
        expected = hedge_flow_scenario(base, spot_move_pct=1, iv_change_pp=5, hours=15/3600)
        self.assertAlmostEqual(result['hedge_shares'], expected['hedge_shares'], places=3)
        self.assertAlmostEqual(result['hedge_shares'], sum(result['attribution_hedge_shares'].values()), places=2)
        self.assertAlmostEqual(result['exposure']['dex_shares'], result['dealer_delta_after_shares'], places=2)
        self.assertEqual([r['oi'] for r in result['contracts']], [1000, 1000])
        self.assertEqual(result['reference_timestamp'], base['timestamp'])
        self.assertEqual(result['snapshot_timestamp'], latest['timestamp'])
        self.assertAlmostEqual(result['iv_change_pp'], 5)
        self.assertEqual(result['contracts'][0]['quote_timestamp'], latest['timestamp'])
        self.assertEqual(base['by_expiry']['7']['strikes'][0]['iv'], .3)
        self.assertAlmostEqual(hedge_flow_live(base, base)['hedge_shares'], 0)

    def test_live_missing_new_regressed_and_non_native_contracts(self):
        base = snapshot()
        latest = deepcopy(base)
        result = hedge_flow_live(base, latest)
        self.assertEqual(result['eligible_contracts'], 1)
        self.assertEqual(result['excluded']['non_native_iv'], 1)
        latest['by_expiry']['7']['strikes'].pop(1)
        extra = {**latest['by_expiry']['7']['strikes'][0], 'contract_symbol': 'NEW', 'strike': 110}
        latest['by_expiry']['7']['strikes'].append(extra)
        result = hedge_flow_live(base, latest)
        self.assertEqual(result['added_contracts'], 1)
        self.assertEqual(result['excluded']['missing_current_contract'], 1)
        latest['by_expiry']['7']['strikes'][0]['quote_timestamp'] = '2026-09-29T13:58:00Z'
        with self.assertRaisesRegex(ValueError, 'No matching contracts'):
            hedge_flow_live(base, latest)

    def test_live_stale_time_feed_and_source_failures(self):
        for change, message in [
            (lambda s: s.update(cache={'stale': True}), 'non-stale'),
            (lambda s: s.update(timestamp='2026-09-28T14:00:00Z'), 'Reference'),
            (lambda s: s['provenance'].update(feed='opra'), 'feed'),
            (lambda s: s['provenance'].update(spot_timestamp='2026-09-29T13:00:00Z'), 'older than'),
            (lambda s: s['provenance'].update(spot_timestamp='2026-09-29T13:59:00Z'), 'regressed'),
        ]:
            latest = deepcopy(snapshot()); change(latest)
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                hedge_flow_live(snapshot(), latest)

    def test_live_api_reference_lifecycle_and_scope(self):
        greeks_api._hedge_references.clear()
        base = snapshot()
        latest = deepcopy(base); latest['timestamp'] = '2026-09-29T14:00:15Z'; latest['spot'] = 101
        client = TestClient(greeks_api.app)
        with patch.object(greeks_api, '_get_snapshot', return_value=base):
            started = client.post('/api/greeks/hedge-flow', json={'mode': 'live', 'snapshot': base['timestamp']})
            self.assertEqual(started.status_code, 200)
        with patch.object(greeks_api, '_get_snapshot', return_value=latest):
            response = client.post('/api/greeks/hedge-flow', json={
                'mode': 'live', 'snapshot': latest['timestamp'], 'reference': base['timestamp']})
            self.assertEqual(response.status_code, 200)
            self.assertNotEqual(response.json()['hedge_shares'], 0)
            self.assertEqual(client.post('/api/greeks/hedge-flow', json={'mode': 'live', 'reference': 'unknown'}).status_code, 409)
            self.assertEqual(client.post('/api/greeks/hedge-flow', json={'mode': 'live', 'snapshot': base['timestamp']}).status_code, 409)
        greeks_api._hedge_references.clear()


if __name__ == '__main__':
    unittest.main()
