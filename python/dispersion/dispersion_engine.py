"""Dispersion v2: partial ETF holdings and native-IV research, never trade signals."""
from concurrent.futures import ThreadPoolExecutor, as_completed, TimeoutError
from datetime import datetime, timedelta, timezone
import copy
import hashlib
import json
import math
import re
import threading
import time

import numpy as np
import pandas as pd
import yfinance as yf
from pydantic import BaseModel, Field, ConfigDict, field_validator
from typing import Literal

from alpaca_options import AlpacaOptionsProvider, OptionsDataError, provider_status, timestamp, finite, NY
from alpaca_history import calendar
from greeks_market_research import close_history
from greeks_research_math import holdings_rows, daily_close, relative_metrics
try:
    from .svi_model import fit_svi, generate_svi_curve
except ImportError:
    from svi_model import fit_svi, generate_svi_curve

SUPPORTED_INDICES = ("SPY", "QQQ", "IWM")
PARTIAL_REASON = "Top holdings are a partial ETF basket. Whole-ETF implied correlation, automatic signals and trade blueprints are unavailable."
# ponytail: process-local cache; persistent source locks suit a local ticker universe, add waiter-aware eviction if that universe grows.
_cache, _locks, _guard = {}, {}, threading.Lock()
TTL = 300


class AnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    etf: Literal["SPY", "QQQ", "IWM"] = "SPY"
    target_dte: int = Field(default=14, ge=1, le=90)
    lookback: int = Field(default=20, ge=10, le=120)
    watchlist: list[str] = Field(default_factory=list, max_length=20)
    min_oi: int = Field(default=100, ge=10, le=1000000)
    max_spread_pct: float = Field(default=20, gt=0, le=100)
    refresh: bool = False

    @field_validator("watchlist")
    @classmethod
    def valid_symbols(cls, values):
        result = []
        for value in values:
            value = value.strip().upper()
            if not re.fullmatch(r"[A-Z][A-Z0-9.\-]{0,14}", value):
                raise ValueError("Watchlist requires US stock/ETF symbols.")
            # Same share-class spelling as the Yahoo holdings helper.
            value = value.replace(".", "-")
            if value not in result:
                result.append(value)
        return result


def cached_source(key, loader, refresh=False, deadline=None):
    with _guard:
        lock = _locks.setdefault(key, threading.Lock())
    remaining = max(0, (deadline or time.monotonic()+120)-time.monotonic())
    if not lock.acquire(timeout=remaining):
        raise OptionsDataError("Source fetch deadline exceeded.")
    try:
        entry = _cache.get(key)
        if entry and not refresh and time.monotonic()-entry[0] < TTL:
            return copy.deepcopy(entry[1]), {"stale": False, "hit": True, "captured_at": entry[2], "error": None}
        try:
            if deadline is not None and time.monotonic() >= deadline:
                raise OptionsDataError('Source fetch deadline exceeded.')
            value = loader()
            if deadline is not None and time.monotonic() >= deadline:
                raise OptionsDataError('Source fetch deadline exceeded.')
        except Exception as exc:
            message = str(exc) if isinstance(exc, (OptionsDataError, ValueError)) else "Source unavailable; retry later."
            if entry:
                return copy.deepcopy(entry[1]), {"stale": True, "hit": True, "captured_at": entry[2], "error": message}
            raise OptionsDataError(message, getattr(exc, "status", 502)) from None
        captured = datetime.now(timezone.utc).isoformat()
        with _guard:
            if len(_cache) >= 128 and key not in _cache:
                oldest = min(_cache, key=lambda k: _cache[k][0])
                _cache.pop(oldest)
            _cache[key] = (time.monotonic(), value, captured)
        return copy.deepcopy(value), {"stale": False, "hit": False, "captured_at": captured, "error": None}
    finally:
        lock.release()


def load_holdings(etf, refresh=False, deadline=None):
    rows, cache = cached_source(("holdings", etf),
        lambda: holdings_rows(yf.Ticker(etf).funds_data.top_holdings), refresh, deadline)
    return {"rows": rows, "coverage": sum(r["weight"] for r in rows),
            "holdings_asof": None, "retrieved_at": cache["captured_at"],
            "source": "Yahoo Finance fund top holdings", "cache": cache,
            "scope_hash": hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()[:16]}


def session_context(now):
    cal = calendar(now.year)
    today = now.astimezone(NY).date().isoformat()
    session = cal.date_to_session(today, direction="previous")
    opened, closed = cal.session_open(session), cal.session_close(session)
    active = opened <= pd.Timestamp(now) < closed
    completed = cal.previous_session(session) if pd.Timestamp(now) < closed else session
    return {"regular_session": bool(active), "reference_session": str(completed.date()),
            "session_open": opened.isoformat(), "session_close": closed.isoformat()}


def session_prices(series, now):
    prices = daily_close(series)
    if prices.empty:
        return prices
    cal = calendar(now.year)
    context = session_context(now)
    end = pd.Timestamp(context["reference_session"])
    start = max(prices.index.min(), pd.Timestamp(f"{now.year-1}-01-01"))
    if start > end:
        return prices.iloc[:0]
    sessions = pd.DatetimeIndex(cal.sessions_in_range(start, end)).tz_localize(None)
    return prices.reindex(sessions)


def realized_vol(prices, lookback):
    returns = np.log(prices / prices.shift(1)).tail(lookback)
    count = int(returns.notna().sum())
    valid = count == lookback and count >= 20
    return {"rv": finite(returns.std(ddof=1)*math.sqrt(252)*100) if valid else None,
            "rv_samples": count, "price_asof": str(prices.last_valid_index().date()) if prices.last_valid_index() is not None else None}


def freshness(stamp, now, context):
    observed = timestamp(stamp)
    if observed is None or observed > now+timedelta(minutes=1):
        return False
    if context["regular_session"]:
        return now-observed <= timedelta(minutes=30)
    cal = calendar(now.year)
    session = context["reference_session"]
    return cal.session_open(session).to_pydatetime() <= observed <= cal.session_close(session).to_pydatetime()


def option_leg(row, now):
    mid = (row["bid"]+row["ask"])/2
    return {"contract_symbol": row["contract_symbol"], "strike": float(row["strike"]),
            "expiry": row["expiry"], "type": row["option_type"],
            "iv": float(row["impliedvolatility"])*100, "iv_source": row["iv_source"],
            "bid": float(row["bid"]), "ask": float(row["ask"]),
            "spread_pct": (row["ask"]-row["bid"])/mid*100,
            "oi": int(row["openinterest"]), "oi_date": row["oi_date"],
            "volume": finite(row.get("volume")), "quote_timestamp": row["quote_timestamp"],
            "quote_age_minutes": (now-timestamp(row["quote_timestamp"])).total_seconds()/60}


def choose_expiry(bundle, req, now):
    if not bundle:
        return None, None
    listed = [e for e in bundle['provenance']['listed_expiries']
              if 7 <= (datetime.fromisoformat(e).date()-now.astimezone(NY).date()).days <= 35]
    listed.sort(key=lambda e: (abs((datetime.fromisoformat(e).date()-now.astimezone(NY).date()).days-req.target_dte), e))
    context = session_context(now)
    for expiry in listed:
        if atm_pair(bundle, expiry, req, now, context)['atm_iv'] is not None:
            return expiry, listed[0]
    return None, listed[0] if listed else None


def atm_pair(bundle, expiry, req, now, context):
    result = {"atm_iv": None, "call": None, "put": None, "spread_pct": None,
              "min_oi": None, "reasons": [], "smile_points": []}
    if not bundle or not expiry or expiry not in bundle["chains"]:
        result["reasons"].append("Exact ETF expiry has no eligible native-IV chain.")
        return result
    calls, puts = bundle["chains"][expiry]
    calls = calls.loc[calls.iv_source == "alpaca"] if not calls.empty else calls
    puts = puts.loc[puts.iv_source == "alpaca"] if not puts.empty else puts
    common = sorted(set(calls.get("strike", [])) & set(puts.get("strike", [])),
                    key=lambda strike: (abs(strike/bundle["spot"]-1), strike))
    for frame, kind in ((calls, "call"), (puts, "put")):
        for row in frame.to_dict("records"):
            if abs(row["strike"]/bundle["spot"]-1) <= .30:
                result["smile_points"].append({"strike": float(row["strike"]),
                    "market_iv": float(row["impliedvolatility"])*100, "type": kind,
                    "oi": int(row["openinterest"]), "quote_timestamp": row["quote_timestamp"]})
    if not common or abs(common[0]/bundle["spot"]-1) > .05:
        result["reasons"].append("No same-strike ATM call/put pair within 5% of spot.")
        return result
    strike = common[0]
    result["call"] = option_leg(calls.loc[calls.strike == strike].iloc[0].to_dict(), now)
    result["put"] = option_leg(puts.loc[puts.strike == strike].iloc[0].to_dict(), now)
    result["atm_iv"] = (result["call"]["iv"]+result["put"]["iv"])/2
    result["spread_pct"] = max(result["call"]["spread_pct"], result["put"]["spread_pct"])
    result["min_oi"] = min(result["call"]["oi"], result["put"]["oi"])
    if result["min_oi"] < req.min_oi:
        result["reasons"].append(f"OI below {req.min_oi} on at least one leg.")
    if result["spread_pct"] > req.max_spread_pct:
        result["reasons"].append(f"Bid/ask spread exceeds {req.max_spread_pct:g}% of midpoint.")
    if not freshness(bundle["provenance"]["spot_timestamp"], now, context):
        result["reasons"].append("Spot observation fails session/freshness filter.")
    if any(not freshness(result[k]["quote_timestamp"], now, context) for k in ("call", "put")):
        result["reasons"].append("Option quote fails session/freshness filter.")
    return result


def load_asset(symbol, req, deadline, provider, now):
    asset = {"ticker": symbol, "bundle": None, "prices": None, "errors": [], "cache": {}}
    for kind in ("prices", "options"):
        try:
            if time.monotonic() >= deadline:
                raise OptionsDataError("Analysis deadline exceeded.")
            if kind == "prices":
                key = ("prices", symbol, str(now.astimezone(NY).date()))
                loader = lambda: close_history(symbol, adjusted=True, period="1y")
            else:
                key = ("options", symbol, provider["feed"], provider["stock_feed"], provider["account_environment"],
                       str(now.astimezone(NY).date()), 7, 35, 'regular_session')
                loader = lambda: AlpacaOptionsProvider().load(symbol.replace("-", "."), min_dte=7, max_dte=35,
                                                              include_volume=False, refresh=req.refresh, deadline=deadline, regular_session_only=True)
            value, cache = cached_source(key, loader, req.refresh, deadline)
            asset["cache"][kind] = cache
            if cache["error"]:
                asset["errors"].append(f"{kind}: {cache['error']} (previous cache retained)")
            if kind == "prices":
                asset["prices"] = session_prices(value, now)
            else:
                asset["bundle"] = value
        except Exception as exc:
            asset["errors"].append(f"{kind}: "+(str(exc) if isinstance(exc, OptionsDataError) else "Source unavailable."))
    return asset


def rankings(rows):
    eligible = [r for r in rows if r["eligible"]]
    tie = lambda r: (r["spread_pct"], -r["min_oi"], r["ticker"])
    low = sorted((r for r in eligible if r["iv_rv_gap"] < 0), key=lambda r: (r["iv_rv_gap"], *tie(r)))
    high = sorted((r for r in eligible if r["iv_rv_gap"] > 0), key=lambda r: (-r["iv_rv_gap"], *tie(r)))
    return {"iv_below_rv": [r["ticker"] for r in low], "iv_above_rv": [r["ticker"] for r in high]}


def correlation_matrix(assets, lookback):
    symbols = list(assets)
    matrix, counts = [], []
    for a in symbols:
        values, samples = [], []
        for b in symbols:
            x, y = assets[a].get("prices"), assets[b].get("prices")
            if x is None or y is None:
                values.append(None); samples.append(0); continue
            metric = relative_metrics(x, y, lookback)
            values.append(metric["correlation"]); samples.append(metric["samples"])
        matrix.append(values); counts.append(samples)
    return {"tickers": symbols, "values": matrix, "samples": counts}


def selected_basket_correlation(holdings, assets, lookback):
    valid = [r for r in holdings if assets.get(r["symbol"], {}).get("prices") is not None]
    if len(valid) < 2:
        return None
    # Common exact sessions keep the covariance matrix and pair weights aligned.
    returns = pd.concat({r["symbol"]: assets[r["symbol"]]["prices"].pct_change(fill_method=None)
                         for r in valid}, axis=1).tail(lookback).dropna()
    if len(returns) < 20:
        return None
    vols, corr = returns.std(ddof=1), returns.corr()
    numerator = denominator = 0.0
    for i, a in enumerate(valid):
        for b in valid[i+1:]:
            weight = a["weight"]*b["weight"]*vols[a["symbol"]]*vols[b["symbol"]]
            if weight > 0 and np.isfinite(corr.loc[a["symbol"], b["symbol"]]):
                denominator += weight
                numerator += weight*corr.loc[a["symbol"], b["symbol"]]
    return finite(numerator/denominator) if denominator > 0 else None


def analysis(req, deadline=None, now=None, shared_assets=None):
    now = now or datetime.now(timezone.utc)
    deadline = deadline or time.monotonic()+120
    provider = provider_status()
    scope = req.model_dump(exclude={"refresh"})
    context = session_context(now)
    errors = []
    pool = ThreadPoolExecutor(max_workers=3)
    holdings_future = pool.submit(load_holdings, req.etf, req.refresh, deadline)
    try:
        holdings = holdings_future.result(timeout=max(0, deadline-time.monotonic()))
    except (OptionsDataError, TimeoutError) as exc:
        holdings = {"rows": [], "coverage": 0, "holdings_asof": None, "retrieved_at": None,
                    "source": "Yahoo Finance fund top holdings", "scope_hash": None,
                    "cache": {"stale": False, "error": str(exc) or 'Holdings deadline exceeded.'}}
        errors.append("Holdings: "+(str(exc) or 'Holdings deadline exceeded.'))
    symbols = list(dict.fromkeys([req.etf]+[r["symbol"] for r in holdings["rows"]]+req.watchlist))
    assets = {s: shared_assets[s] for s in symbols if shared_assets is not None and s in shared_assets}
    futures = {pool.submit(load_asset, symbol, req, deadline, provider, now): symbol for symbol in symbols if symbol not in assets}
    try:
        for future in as_completed(futures, timeout=max(0, deadline-time.monotonic())):
            symbol = futures[future]
            try:
                assets[symbol] = future.result()
            except Exception:
                assets[symbol] = {"ticker": symbol, "bundle": None, "prices": None, "errors": ["Source unavailable."], "cache": {}}
            if shared_assets is not None:
                shared_assets[symbol] = assets[symbol]
    except TimeoutError:
        errors.append("Analysis reached 120-second deadline; incomplete tickers remain visible.")
    finally:
        for future in futures:
            future.cancel()
        pool.shutdown(wait=False, cancel_futures=True)
    for symbol in symbols:
        assets.setdefault(symbol, {"ticker": symbol, "bundle": None, "prices": None, "errors": ["Analysis deadline exceeded."], "cache": {}})
    benchmark = assets[req.etf]
    expiry, listed_nearest = choose_expiry(benchmark['bundle'], req, now)
    weights = {r["symbol"]: r for r in holdings["rows"]}
    rows = []
    for symbol in symbols:
        asset = assets[symbol]
        pair = atm_pair(asset["bundle"], expiry, req, now, context)
        rv = realized_vol(asset["prices"], req.lookback) if asset["prices"] is not None else {"rv": None, "rv_samples": 0, "price_asof": None}
        metrics = relative_metrics(benchmark["prices"], asset["prices"], req.lookback) if benchmark["prices"] is not None and asset["prices"] is not None else {"beta": None, "correlation": None, "samples": 0}
        reasons = pair.pop("reasons")+asset["errors"]
        if rv["rv"] is None:
            reasons.append("RV requires a complete lookback of consecutive session returns.")
        stale = any(c["stale"] for c in asset["cache"].values())
        if stale:
            reasons.append("Source cache is stale; refresh failed.")
        if symbol in weights and holdings['cache']['stale']:
            reasons.append('Holdings cache is stale; refresh failed.')
        row = {"ticker": symbol, "name": weights.get(symbol, {}).get("name", symbol),
               "weight": weights.get(symbol, {}).get("weight"), "is_holding": symbol in weights,
               "spot": asset["bundle"]["spot"] if asset["bundle"] else None,
               "expiry": expiry, "dte": (datetime.fromisoformat(expiry).date()-now.astimezone(NY).date()).days if expiry else None,
               **pair, **rv, "beta": metrics["beta"], "correlation": metrics["correlation"], "paired_samples": metrics["samples"],
               "iv_rv_gap": pair["atm_iv"]-rv["rv"] if pair["atm_iv"] is not None and rv["rv"] is not None else None,
               "eligible": not reasons, "reasons": list(dict.fromkeys(reasons)), "errors": asset["errors"],
               "cache": asset["cache"], "provenance": asset["bundle"]["provenance"] if asset["bundle"] else None}
        rows.append(row)
    candidates = [r for r in rows if r["ticker"] != req.etf]
    basket = [r for r in candidates if r["is_holding"] and r["eligible"]]
    basket_weight = sum(r["weight"] for r in basket)
    basket_iv = sum(r["weight"]*r["atm_iv"] for r in basket)/basket_weight if basket_weight else None
    result = {"version": 2, "timestamp": now.isoformat(), "scope": {**scope, "holdings_hash": holdings["scope_hash"]},
              "session": context, "expiry": expiry, "expiry_selection": {'listed_nearest': listed_nearest,
                  'reason': 'Nearest listed ETF expiry with a native-IV ATM call/put pair; missing pairs are skipped, never substituted.'}, "holdings": holdings,
              "benchmark": rows[0], "candidates": candidates, "rankings": rankings(candidates),
              "summary": {"selected_basket_iv": basket_iv, "iv_weight_coverage": basket_weight,
                  "eligible_candidates": sum(r["eligible"] for r in candidates), "candidate_count": len(candidates),
                  "selected_basket_realized_correlation": selected_basket_correlation(holdings["rows"], assets, req.lookback),
                  "implied_correlation": None, "signal": None, "trade_blueprint": None, "unavailable_reason": PARTIAL_REASON},
              "correlation_matrix": correlation_matrix(assets, req.lookback),
              "provider": provider, "errors": errors, "quality": "partial_basket",
              "stale": bool(holdings["cache"]["stale"] or any(any(c["stale"] for c in a["cache"].values()) for a in assets.values()))}
    return result


def smile(row, now=None):
    points = row["smile_points"]
    dte = row["dte"]
    if not dte or not row["spot"]:
        fit = {"params": None, "rmse": None, "fit_quality": "INSUFFICIENT_DATA", "is_arbitrage_free": None, "n_points": 0}
        curve = []
    else:
        by_strike = {}
        for p in points:
            # Keep both native call/put observations visible; fit the OTM side.
            otm = (p["type"] == "put" and p["strike"] <= row["spot"]) or (p["type"] == "call" and p["strike"] >= row["spot"])
            if otm:
                by_strike[p["strike"]] = p["market_iv"]/100
        strikes = np.array(sorted(by_strike), dtype=float)
        fit = fit_svi(strikes, np.array([by_strike[k] for k in strikes]), row["spot"], dte/365)
        curve = generate_svi_curve(fit["params"], row["spot"], dte/365,
            strike_bounds=(float(strikes.min()), float(strikes.max()))) if fit["params"] else []
    return {"version": 2, "timestamp": (now or datetime.now(timezone.utc)).isoformat(), "ticker": row["ticker"],
            "spot": row["spot"], "expiry": row["expiry"], "dte": dte, "T": dte/365 if dte else None,
            **fit, "butterfly_check": fit["is_arbitrage_free"], "market_points": points,
            "n_market_points": len(points), "curve_points": curve, "provenance": row["provenance"],
            "assumptions": "Raw SVI, forward approximated by spot (zero carry); calendar DTE/365. Grid butterfly check only; no calendar-arbitrage guarantee."}
