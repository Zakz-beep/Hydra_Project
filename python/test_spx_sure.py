"""Unit & FastAPI integration tests for spx_sure_engine and sure_api."""
from __future__ import annotations

import math
import unittest

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

import spx_sure_engine as eng
import sure_api


def make_synthetic_panel(n_days: int = 240) -> tuple[pd.DataFrame, dict]:
    rng = np.random.default_rng(123)
    dates = pd.bdate_range("2024-01-02", periods=n_days).strftime("%Y-%m-%d").tolist()

    ret = rng.normal(0.0004, 0.009, size=n_days)
    # Inject a high-vol mini-crisis cluster in the middle
    ret[120:145] = rng.normal(-0.003, 0.025, size=25)
    spx = 5000.0 * np.exp(np.cumsum(ret))
    rv_ann = np.clip(np.abs(ret) * math.sqrt(252.0) + 0.08, 0.06, 0.60)
    vix_close = rv_ann * 100.0 + 4.0 + rng.normal(0.0, 0.8, size=n_days)
    us10y_close = 4.2 + 0.3 * np.sin(np.linspace(0, 3 * math.pi, n_days))
    us10y_chg_20d = pd.Series(us10y_close).diff(20).fillna(0.0).values

    df = pd.DataFrame(
        {
            "date_ny": dates,
            "spx_close": spx,
            "vix_close": vix_close,
            "us10y_close": us10y_close,
            "us10y_chg_20d": us10y_chg_20d,
            "rv_ann": rv_ann,
            "rs_skew": rng.uniform(-0.8, 0.8, size=n_days),
            "volume": rng.uniform(2e9, 5e9, size=n_days),
        }
    )
    df = eng._finalize_panel_features(df, df["volume"])
    req = ["ret_spx", "rv_ann", "log_rv", "rs_skew", "trend_20d", "har_1d", "har_5d", "har_22d", "us10y_close", "us10y_chg_20d"]
    df = df.dropna(subset=req).reset_index(drop=True)
    prov = {"source": "synthetic_test", "rv_method": "unit_test", "vix_non_null_bars": len(df), "total_bars": len(df)}
    return df, prov


class SureEngineTests(unittest.TestCase):
    def test_payload_schema_and_invariants(self):
        df, prov = make_synthetic_panel(260)
        out = eng.build_sure_dashboard_payload(df_override=(df, prov), warmup=60, step=45, blend=0.70, tc_bps=2.0)

        for key in ("asof_date", "last_refit_date", "provenance", "config", "market", "module1_regime_label", "module2_risk_gauge", "module3_allocation", "guardrails", "recent_tail", "backtest", "policy", "timeseries"):
            self.assertIn(key, out)

        m1 = out["module1_regime_label"]
        self.assertIn(m1["regime_id"], (0, 1, 2, 3, 4))
        self.assertAlmostEqual(sum(m1["hmm_causal_probs"]), 1.0, places=2)

        m3 = out["module3_allocation"]
        self.assertEqual(len(m3["rl_seed_votes_pct"]), 5)
        self.assertGreaterEqual(m3["sure_coresat_pct"], 0.0)
        self.assertLessEqual(m3["sure_coresat_pct"], 130.0)

        self.assertEqual(len(out["policy"]["policy_table"]), 12)
        self.assertEqual(sum(1 for r in out["policy"]["policy_table"] if r["is_active_today"]), 1)

        self.assertEqual(len(out["backtest"]["summary_metrics"]), 6)
        self.assertEqual(len(out["backtest"]["regime_profiles"]), 5)

        ts = out["timeseries"]
        self.assertEqual(ts[0]["eq_sure"], 100.0)
        self.assertEqual(ts[0]["eq_spx"], 100.0)
        for row in ts:
            self.assertLessEqual(row["dd_sure"], 0.0)
            self.assertLessEqual(row["dd_spx"], 0.0)

    def test_fastapi_endpoints_and_validation(self):
        client = TestClient(sure_api.app)
        h = client.get("/api/sure/health")
        self.assertEqual(h.status_code, 200)
        self.assertEqual(h.json()["module"], "sure")

        bad = client.get("/api/sure/dashboard?range=invalid")
        self.assertEqual(bad.status_code, 422)


if __name__ == "__main__":
    unittest.main()
