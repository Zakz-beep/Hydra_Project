import copy
import tempfile
import time
import unittest
from datetime import datetime, timezone, timedelta
from options_map import model_capture, OptionsMapArchive


def snapshot():
    now = datetime.now(timezone.utc)
    expiry = (now + timedelta(days=5)).date().isoformat()
    a = dict(strike=100, expiry=expiry, option_type='call', oi=10, dte=5, iv=.20, delta=.30, gex_spotgamma=2.)
    b = dict(a, option_type='put', iv=.30, delta=-.25, gex_spotgamma=-1.)
    return dict(ticker='SPY', timestamp=now.isoformat(), spot=101., data_source='live',
                provenance=dict(provider='alpaca', feed='indicative', stock_feed='iex'), cache={'stale': False},
                by_expiry={'7': {'strikes': [a, b]}, '30': {'strikes': [a, b]}})


class OptionsMapTests(unittest.TestCase):
    def test_units_dedup_and_paired_iv(self):
        data = model_capture(snapshot())
        self.assertEqual(data['contracts'], 2)
        self.assertEqual(data['metrics']['net_gex'], 1e7)
        self.assertEqual(data['metrics']['gross_gex'], 3e7)
        self.assertEqual(data['metrics']['atm_iv_pct'], 25)
        self.assertAlmostEqual(data['metrics']['skew_25d_pp'], 10)
        self.assertEqual(data['key_gamma'], 100)
        self.assertEqual(data['call_wall'], 100)
        self.assertEqual(data['put_wall'], 100)

    def test_missing_0dte_null_and_exact_scope(self):
        snap = snapshot()
        data = model_capture(snap, '0dte')
        self.assertEqual(data['contracts'], 0)
        self.assertIsNone(data['metrics']['net_gex'])
        self.assertIsNone(data['call_wall'])
        self.assertIsNone(data['key_gamma'])
        with self.assertRaises(ValueError): model_capture(snap, '2099-01-01')
        with self.assertRaises(ValueError): model_capture(snap, '2026-02-31')

    def test_no_synthetic_or_future_capture(self):
        snap = snapshot(); snap['data_source'] = 'synthetic'
        with self.assertRaises(ValueError): model_capture(snap)
        snap = snapshot(); snap['timestamp'] = '2099-01-01T00:00:00Z'
        with self.assertRaises(ValueError): model_capture(snap)

    def test_missing_call_pair_does_not_invent_iv_or_ratio(self):
        snap = snapshot()
        for bucket in snap['by_expiry'].values(): bucket['strikes'] = [bucket['strikes'][1]]
        data = model_capture(snap)
        self.assertIsNone(data['metrics']['atm_iv_pct'])
        self.assertIsNone(data['metrics']['pcr_oi'])
        self.assertIsNone(data['gamma_flip'])

    def test_archive_dedup_source_scope_stale_and_replay_receipt(self):
        with tempfile.TemporaryDirectory() as folder:
            archive = OptionsMapArchive(folder + '/profiles.db')
            capture = model_capture(snapshot())
            self.assertTrue(archive.save(capture)); self.assertFalse(archive.save(capture))
            rows = archive.history('SPY', capture['source'])
            self.assertEqual(len(rows), 1)
            self.assertEqual(archive.history('SPY', 'alpaca:opra:iex'), [])
            self.assertEqual(archive.history('SPY', capture['source'], scope='0dte'), [])
            self.assertEqual(archive.history('SPY', capture['source'], before=capture['capture_time']), [])
            stale = copy.deepcopy(capture); stale['cache']['stale'] = True; stale['timestamp'] += '-stale'
            self.assertFalse(archive.save(stale))
            self.assertEqual(len(archive.history('SPY', capture['source'])), 1)




class OptionsMapRouteTests(unittest.TestCase):
    def test_capture_validation_and_replay_archive_routes(self):
        from unittest.mock import patch
        from fastapi.testclient import TestClient
        import greeks_api
        with tempfile.TemporaryDirectory() as folder:
            store = OptionsMapArchive(folder + '/routes.db')
            snap = snapshot()
            with patch.object(greeks_api, '_get_snapshot', return_value=snap) as get_snapshot, patch.object(greeks_api, 'options_map_archive', store), patch.object(greeks_api, 'provider_status', return_value={'feed': 'indicative', 'stock_feed': 'iex'}):
                client = TestClient(greeks_api.app)
                result = client.post('/api/greeks/options-map/capture?ticker=spy')
                self.assertEqual(result.status_code, 200)
                self.assertTrue(result.json()['archived_new'])
                self.assertEqual(client.post('/api/greeks/options-map/capture?ticker=SPY').json()['archived_new'], False)
                self.assertEqual(len(client.get('/api/greeks/options-map/history?ticker=SPY').json()['captures']), 1)
                self.assertEqual(client.get('/api/greeks/options-map/history', params={'ticker':'SPY','before':result.json()['capture_time']}).json()['captures'], [])
                calls = get_snapshot.call_count
                self.assertEqual(client.post('/api/greeks/options-map/capture?ticker=SPY&scope=invalid').status_code, 422)
                self.assertEqual(get_snapshot.call_count, calls)
                self.assertEqual(client.post('/api/greeks/options-map/capture?ticker=SPY%2Ftest').status_code, 422)
                self.assertEqual(client.get('/api/greeks/options-map/history?ticker=SPY&limit=501').status_code, 422)

if __name__ == '__main__': unittest.main()

