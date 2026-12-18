import unittest
from net_premium_drift import (
    aggregate_intraday_drift_series,
    select_top_drift_contracts,
)


class NetPremiumDriftTests(unittest.TestCase):
    def test_select_top_drift_contracts_balances_calls_and_puts_and_computes_coverage(self):
        snap = {
            "ticker": "SPY",
            "by_expiry": {
                "1": {
                    "strikes": [
                        {"contract_symbol": "C1", "option_type": "call", "expiry": "2026-12-21", "volume": 100, "oi": 50, "mid_price": 2.0},
                        {"contract_symbol": "C2", "option_type": "call", "expiry": "2026-12-21", "volume": 20, "oi": 10, "mid_price": 1.0},
                        {"contract_symbol": "P1", "option_type": "put", "expiry": "2026-12-21", "volume": 150, "oi": 80, "mid_price": 2.0},
                        {"contract_symbol": "P2", "option_type": "put", "expiry": "2026-12-28", "volume": 30, "oi": 10, "mid_price": 1.0},
                    ]
                }
            },
        }
        selected, cov = select_top_drift_contracts(snap, expiry="all", max_contracts=2)
        syms = [r["contract_symbol"] for r in selected]
        self.assertEqual(syms, ["C1", "P1"])
        # Selected = 100*2*100 + 150*2*100 = 20000 + 30000 = 50000
        # Total = 50000 + 2000 + 3000 = 55000 => 90.91%
        self.assertAlmostEqual(cov, 90.91, places=2)

        exp_filtered, exp_cov = select_top_drift_contracts(snap, expiry="2026-12-28", max_contracts=10)
        self.assertEqual([r["contract_symbol"] for r in exp_filtered], ["P2"])
        self.assertEqual(exp_cov, 100.0)

    def test_aggregate_intraday_drift_series_directional_and_raw_math(self):
        stock_bars = [
            # Premarket excluded
            {"t": "2026-12-18T14:00:00Z", "c": 599.0},
            # 09:30 NY = 14:30 UTC (EST)
            {"t": "2026-12-18T14:30:00Z", "c": 600.0},
            # 09:35 NY = 14:35 UTC
            {"t": "2026-12-18T14:35:00Z", "c": 601.5},
        ]
        option_bars = {
            "SPY_C": [
                # 09:30: c > o (+1), v=10, vw=2.0 => prem = 10 * 2.0 * 100 = +2,000
                {"t": "2026-12-18T14:30:00Z", "o": 1.8, "c": 2.0, "v": 10, "vw": 2.0},
                # 09:35: c == o, c > prev_c (+1), v=5, vw=2.2 => prem = 5 * 2.2 * 100 = +1,100
                {"t": "2026-12-18T14:35:00Z", "o": 2.2, "c": 2.2, "v": 5, "vw": 2.2},
            ],
            "SPY_P": [
                # 09:30: c < o (-1), v=10, vw=1.5 => bar_prem = 1,500, signed = -1,500
                {"t": "2026-12-18T14:30:00Z", "o": 1.7, "c": 1.5, "v": 10, "vw": 1.5},
                # 09:35: c < prev_c (-1), v=4, c=1.0 (no vw) => bar_prem = 400, signed = -400
                {"t": "2026-12-18T14:35:00Z", "o": 1.0, "c": 1.0, "v": 4},
            ],
        }
        series = aggregate_intraday_drift_series(
            stock_bars=stock_bars,
            option_bars=option_bars,
            symbol_side_map={"SPY_C": "call", "SPY_P": "put"},
            multiplier=1.0,
        )
        self.assertEqual(len(series), 2)
        b0, b1 = series[0], series[1]

        self.assertEqual(b0["time_label"], "09:30")
        self.assertEqual(b0["spot"], 600.0)
        self.assertEqual(b0["bar_call_premium"], 2000.0)
        self.assertEqual(b0["bar_put_premium"], 1500.0)
        self.assertEqual(b0["net_call_drift"], 2000.0)
        self.assertEqual(b0["net_put_drift"], -1500.0)
        # Call bought (+2000) minus Put sold (-1500) => +3500 bullish directional drift
        self.assertEqual(b0["net_directional_drift"], 3500.0)
        self.assertEqual(b0["raw_call_put_drift"], 500.0)

        self.assertEqual(b1["time_label"], "09:35")
        self.assertEqual(b1["spot"], 601.5)
        self.assertEqual(b1["net_call_drift"], 3100.0)
        self.assertEqual(b1["net_put_drift"], -1900.0)
        self.assertEqual(b1["net_directional_drift"], 5000.0)
        self.assertEqual(b1["raw_call_put_drift"], 1200.0)


if __name__ == "__main__":
    unittest.main()
