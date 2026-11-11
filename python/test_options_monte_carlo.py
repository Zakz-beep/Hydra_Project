import json
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import numpy as np
from fastapi import FastAPI
from fastapi.testclient import TestClient

import marketdata_history as history
from marketdata_model import price, reconstruct
from marketdata_provider import chain_rows
from test_marketdata_history import CFG, envelope
from options_monte_carlo import (
    bootstrap_factor_paths,
    calibration_metrics,
    constant_tenor_atm,
    distribution_metrics,
    factor_series,
    paired_factor_observations,
    run_rolling,
    simulate_factor_paths,
)


class MonteCarloPrimitiveTests(unittest.TestCase):
    def test_moving_blocks_are_seeded_and_keep_joint_rows_together(self):
        shocks = np.array([
            [0.01, 1.0],
            [-0.02, -2.0],
            [0.03, 0.5],
            [0.04, 3.0],
        ])

        first = bootstrap_factor_paths(shocks, horizon=4, block_length=2, paths=6, seed=11)
        second = bootstrap_factor_paths(shocks, horizon=4, block_length=2, paths=6, seed=11)

        np.testing.assert_array_equal(first, second)
        self.assertEqual(first.shape, (6, 4, 2))
        source_rows = {tuple(row) for row in shocks}
        for path in first:
            self.assertTrue(all(tuple(row) in source_rows for row in path))
            for offset in (0, 2):
                start = next(i for i, row in enumerate(shocks) if np.array_equal(row, path[offset]))
                self.assertLess(start, len(shocks) - 1)
                np.testing.assert_array_equal(path[offset + 1], shocks[start + 1])

    def test_factor_simulation_rejects_instead_of_clamping_invalid_paths(self):
        valid = simulate_factor_paths(
            origin_spot=100,
            origin_ivs=np.array([0.20, 0.25]),
            shocks=np.array([[0.01, 1.0], [-0.01, -1.0]]),
            horizon=2,
            block_length=1,
            paths=100,
            seed=3,
        )
        self.assertTrue(valid['available'])
        self.assertEqual(valid['valid_paths'], 100)
        self.assertEqual(valid['attempted_paths'], 100)
        self.assertEqual(valid['rejected_paths'], 0)
        self.assertGreater(valid['spots'].min(), 0)
        self.assertGreater((np.array([0.20, 0.25])[None, None, :] + valid['iv_shifts_pp'][:, :, None] / 100).min(), 0.00001)

        invalid = simulate_factor_paths(
            origin_spot=100,
            origin_ivs=np.array([0.20]),
            shocks=np.array([[-1.5, -100.0]]),
            horizon=1,
            block_length=1,
            paths=20,
            seed=3,
        )
        self.assertFalse(invalid['available'])
        self.assertEqual(invalid['valid_paths'], 0)
        self.assertGreater(invalid['attempted_paths'], 20)
        self.assertEqual(invalid['rejected_paths'], invalid['attempted_paths'])
        self.assertEqual(invalid['spots'].size, 0)
        self.assertEqual(invalid['iv_shifts_pp'].size, 0)

    def test_distribution_metrics_match_hand_computable_fixture(self):
        values = np.array([-4.0, -2.0, 0.0, 2.0, 4.0])
        result = distribution_metrics(values, observed=-3.0)

        self.assertAlmostEqual(result['mean'], 0)
        self.assertAlmostEqual(result['median'], 0)
        self.assertAlmostEqual(result['quantiles']['q05'], -3.6)
        self.assertAlmostEqual(result['var_95'], 3.6)
        self.assertAlmostEqual(result['cvar_95'], 4.0)
        self.assertAlmostEqual(result['probability_of_loss'], 0.4)
        self.assertAlmostEqual(result['probability_of_loss_mc_se'], np.sqrt(0.4 * 0.6 / 5))
        self.assertAlmostEqual(result['observed_percentile'], 0.2)
        self.assertFalse(result['q05_breach'])
        self.assertFalse(result['central_50_contains_observed'])
        self.assertTrue(result['central_95_contains_observed'])

    def test_calibration_metrics_use_only_evaluated_origins(self):
        rows = [
            {**distribution_metrics(np.array([-2.0, -1.0, 1.0, 2.0]), observed=-3.0), 'observed_pnl': -3.0, 'forecast_mean': 0.0},
            {**distribution_metrics(np.array([-2.0, -1.0, 1.0, 2.0]), observed=0.0), 'observed_pnl': 0.0, 'forecast_mean': 0.0},
            {'observed_pnl': None, 'unavailable_reason': 'missing target'},
        ]

        result = calibration_metrics(rows, total_origins=4, unavailable_origins=1)

        self.assertEqual(result['evaluated_origins'], 2)
        self.assertEqual(result['missing_realization_origins'], 1)
        self.assertEqual(result['unavailable_origins'], 1)
        self.assertEqual(result['q05_breaches'], 1)
        self.assertAlmostEqual(result['q05_breach_rate'], 0.5)
        self.assertAlmostEqual(result['q05_breach_posterior']['mean'], 0.5)
        self.assertAlmostEqual(result['q05_breach_posterior']['lower_95'], 0.094299324, places=6)
        self.assertAlmostEqual(result['q05_breach_posterior']['upper_95'], 0.905700676, places=6)
        self.assertEqual(sum(result['pit_histogram']), 2)


class MonteCarloFactorHistoryTests(unittest.TestCase):
    @staticmethod
    def archive_quote(day, spot, iv, side, expiry='2026-10-02', strike=None):
        strike = round(spot) if strike is None else strike
        close = history.calendar_for(2026).session_close(day).to_pydatetime()
        expiration = datetime.fromisoformat(expiry+'T20:00:00+00:00')
        years = (expiration-close).total_seconds()/31536000
        mid = float(price(spot, strike, years, CFG['rate'], CFG['dividend_yield'], iv, side == 'call'))
        return {
            'optionSymbol': 'SPY'+expiration.strftime('%y%m%d')+('C' if side == 'call' else 'P')+f'{strike*1000:08d}',
            'underlying': 'SPY', 'expiration': expiration.timestamp(), 'side': side,
            'strike': strike, 'bid': mid*.99, 'ask': mid*1.01, 'openInterest': 100,
            'volume': None, 'underlyingPrice': spot, 'updated': close.timestamp(),
        }

    def test_constant_tenor_requires_actual_expiry_and_paired_near_atm_strike(self):
        day = '2026-09-01'
        close = history.calendar_for(2026).session_close(day).to_pydatetime()
        rows = [
            self.archive_quote(day, 100, .20, 'call', '2026-10-02'),
            self.archive_quote(day, 100, .30, 'put', '2026-10-02'),
            self.archive_quote(day, 100, .50, 'call', '2026-11-20'),
            self.archive_quote(day, 100, .50, 'put', '2026-11-20'),
        ]
        reconstructed = reconstruct(rows, 'SPY', day, close, {**CFG, 'start': day, 'end': day, 'min_dte': 0, 'weekday': None})

        reference = constant_tenor_atm(reconstructed, tenor_days=30, tolerance_days=7)

        self.assertEqual(reference['expiry'], '2026-10-02')
        self.assertEqual(reference['strike'], 100)
        self.assertAlmostEqual(reference['iv'], np.sqrt((.20**2+.30**2)/2), places=7)
        unpaired = {**reconstructed, 'contracts': [c for c in reconstructed['contracts'] if c['side'] == 'call']}
        self.assertIsNone(constant_tenor_atm(unpaired, 30, 7))
        far = {**reconstructed, 'spot': 120}
        self.assertIsNone(constant_tenor_atm(far, 30, 7))

    def test_archive_factor_pairs_are_consecutive_and_cut_off_at_origin(self):
        sessions = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-08']
        with tempfile.TemporaryDirectory() as td, patch.object(history, 'DB_PATH', Path(td)/'history.db'):
            with history.database() as conn:
                for index, day in enumerate(sessions):
                    spot = 100+index
                    bar = {'date': day, 'o': spot-.5, 'h': spot+1, 'l': spot-1, 'c': spot, 'v': 1000}
                    conn.execute('INSERT INTO prices VALUES(?,?,?,?)', ('SPY', day, f'price-{day}', json.dumps(bar)))
                    if day != '2026-09-02':
                        rows = [self.archive_quote(day, spot, .20+index*.01, side) for side in ('call', 'put')]
                        conn.execute('INSERT INTO chains VALUES(?,?,?,?,?)', ('SPY', day, 45, f'chain-{day}', json.dumps(envelope(rows))))
                series = factor_series(conn, 'SPY', sessions[0], sessions[-1], {**CFG, 'min_dte': 0, 'weekday': None}, 30, 7)

            result = paired_factor_observations(series, origin='2026-09-04', lookback=10)

        self.assertEqual([row['date'] for row in series], sessions)
        self.assertEqual(len(result['observations']), 1)
        observation = result['observations'][0]
        self.assertEqual((observation['previous_date'], observation['date']), ('2026-09-03', '2026-09-04'))
        self.assertAlmostEqual(observation['underlying_return'], 103/102-1)
        self.assertAlmostEqual(observation['iv_change_pp'], 1.0, places=6)
        self.assertTrue(all(row['date'] <= '2026-09-04' for row in result['observations']))
        self.assertGreaterEqual(result['missing_by_reason']['missing_iv_reference'], 2)
        self.assertEqual(result['calibration_end'], '2026-09-04')


class MonteCarloRollingTests(unittest.TestCase):
    @staticmethod
    def quote_for(day, spot, iv, side, expiry, strike):
        close = history.calendar_for(2026).session_close(day).to_pydatetime()
        expiration = datetime.fromisoformat(expiry+'T20:00:00+00:00')
        years = (expiration-close).total_seconds()/31536000
        mid = float(price(spot, strike, years, .04, 0, iv, side == 'call'))
        return {
            'optionSymbol': 'SPY'+expiration.strftime('%y%m%d')+('C' if side == 'call' else 'P')+f'{strike*1000:08d}',
            'underlying': 'SPY', 'expiration': expiration.timestamp(), 'side': side,
            'strike': strike, 'bid': mid-.05, 'ask': mid+.05, 'openInterest': 100,
            'volume': 10, 'underlyingPrice': spot, 'updated': close.timestamp(),
        }

    def build_archive(self, conn):
        calendar = history.calendar_for(2026)
        sessions = [stamp.date().isoformat() for stamp in calendar.sessions_in_range('2026-07-15', '2026-09-18')]
        entry_index = len(sessions)-6
        entry = sessions[entry_index]
        backtest_end = sessions[-1]
        exact_expiry = '2026-10-16'
        exact_symbols = None
        for index, day in enumerate(sessions):
            spot = 100+index*.15
            iv = .20+(index % 5)*.002
            ref_expiry = (date.fromisoformat(day)+timedelta(days=30)).isoformat()
            strike = round(spot)
            rows = [self.quote_for(day, spot, iv, side, ref_expiry, strike) for side in ('call', 'put')]
            if day >= entry:
                exact = [self.quote_for(day, spot, .25, side, exact_expiry, 105) for side in ('call', 'put')]
                rows.extend(exact)
                if day == entry:
                    exact_symbols = [row['optionSymbol'] for row in exact]
            bar = {'date': day, 'o': spot-.1, 'h': spot+.3, 'l': spot-.3, 'c': spot, 'v': 1000+index}
            conn.execute('INSERT INTO prices VALUES(?,?,?,?)', ('SPY', day, f'price-{day}', json.dumps(bar)))
            conn.execute('INSERT INTO chains VALUES(?,?,?,?,?)', ('SPY', day, 90, f'chain-{day}', json.dumps(envelope(rows))))
        return sessions, entry, backtest_end, exact_expiry, exact_symbols

    def test_rolling_engine_uses_shared_paths_and_exact_contract_realizations(self):
        with tempfile.TemporaryDirectory() as td, patch.object(history, 'DB_PATH', Path(td)/'history.db'):
            with history.database() as conn:
                sessions, entry, backtest_end, expiry, symbols = self.build_archive(conn)
                record = history.cached_chain(conn, 'SPY', entry, 90)
                cfg = history.Analysis(ticker='SPY', start=entry, end=entry, max_dte=90, min_contracts=1).model_dump(mode='json')
                day = reconstruct(chain_rows(json.loads(record['body'])), 'SPY', entry,
                                  history.calendar_for(2026).session_close(entry).to_pydatetime(), cfg)
                day.update(captured_at=record['captured'], import_max_dte=record['scope'])
            specs = [
                {'name': 'Long call', 'legs': [{'symbol': symbols[0], 'quantity': 1}]},
                {'name': 'Short call', 'legs': [{'symbol': symbols[0], 'quantity': -1}]},
            ]
            request = {
                **cfg, 'captured_at': day['captured_at'], 'backtest_end': backtest_end,
                'pricing': 'bid_ask', 'fee_per_contract': .65, 'horizon_sessions': 1,
                'lookback_observations': 20, 'minimum_observations': 20,
                'iv_tenor_days': 30, 'iv_tenor_tolerance': 7, 'block_length': 1,
                'paths': 1000, 'seed': 17, 'strategies': specs,
            }

            result = run_rolling(day, request, specs)

        long, short = result['strategies']
        self.assertEqual(result['expiry'], expiry)
        self.assertEqual(len(long['origins']), 5)
        self.assertEqual(long['aggregate']['evaluated_origins'], 5)
        self.assertEqual(short['aggregate']['evaluated_origins'], 5)
        for left, right in zip(long['origins'], short['origins']):
            self.assertLessEqual(left['calibration']['calibration_end'], left['origin_date'])
            self.assertEqual(left['path_diagnostics'], right['path_diagnostics'])
            self.assertEqual(left['target_date'], right['target_date'])
            self.assertIsNotNone(left['observed_pnl'])
            self.assertIsNotNone(left['observed_percentile'])
            self.assertNotIn('paths', left)
        first = long['origins'][0]
        self.assertEqual(first['origin_provenance']['captured_at'], f'chain-{entry}')
        self.assertEqual(first['target_provenance']['captured_at'], f"chain-{first['target_date']}")
        self.assertAlmostEqual(first['observed_pnl'], first['observed_gross_pnl']-1.30)
        self.assertTrue(any('overlap' in warning.lower() for warning in result['warnings']))

    def test_api_is_seeded_validated_and_read_only(self):
        app = FastAPI()
        app.include_router(history.router)
        client = TestClient(app)
        with tempfile.TemporaryDirectory() as td, patch.object(history, 'DB_PATH', Path(td)/'history.db'):
            with history.database() as conn:
                _, entry, backtest_end, _, symbols = self.build_archive(conn)
                capture = history.cached_chain(conn, 'SPY', entry, 90)['captured']
                before = [conn.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0] for table in ('chains', 'prices')]
            body = {
                'ticker': 'SPY', 'start': entry, 'end': entry, 'max_dte': 90,
                'min_dte': 1, 'weekday': None, 'rate': .04, 'dividend_yield': 0,
                'min_oi': 10, 'max_spread_pct': 50, 'min_coverage': .5,
                'min_contracts': 1, 'rule': 'positive_gex', 'cost_bps': 5,
                'captured_at': capture, 'backtest_end': backtest_end,
                'pricing': 'bid_ask', 'fee_per_contract': .65,
                'horizon_sessions': 1, 'lookback_observations': 20,
                'minimum_observations': 20, 'iv_tenor_days': 30,
                'iv_tenor_tolerance': 7, 'block_length': 1,
                'paths': 1000, 'seed': 17,
                'strategies': [{'name': 'Long call', 'legs': [{'symbol': symbols[0], 'quantity': 1}]}],
            }
            with patch.object(history, 'MarketDataProvider', side_effect=AssertionError('provider must not be called')):
                first = client.post('/api/greeks/marketdata/strategy-monte-carlo', json=body)
                second = client.post('/api/greeks/marketdata/strategy-monte-carlo', json=body)
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(first.json(), second.json())
            self.assertEqual(first.json()['version'], 'historical-options-monte-carlo-v1')
            self.assertEqual(client.post('/api/greeks/marketdata/strategy-monte-carlo', json={**body, 'captured_at': 'stale'}).status_code, 409)
            self.assertEqual(client.post('/api/greeks/marketdata/strategy-monte-carlo', json={**body, 'horizon_sessions': 2}).status_code, 422)
            self.assertEqual(client.post('/api/greeks/marketdata/strategy-monte-carlo', json={**body, 'block_length': 2}).status_code, 422)
            bad_strategy = [{'name': 'Bad', 'legs': [{'symbol': symbols[0], 'quantity': 0}]}]
            self.assertEqual(client.post('/api/greeks/marketdata/strategy-monte-carlo', json={**body, 'strategies': bad_strategy}).status_code, 422)
            with history.database() as conn:
                after = [conn.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0] for table in ('chains', 'prices')]
            self.assertEqual(before, after)


if __name__ == '__main__':
    unittest.main()
