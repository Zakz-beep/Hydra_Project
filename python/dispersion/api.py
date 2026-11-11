"""Registered Dispersion API (8009). Explicit research loads; no orders or automatic signals."""
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from datetime import datetime, timezone
import time
from fastapi import FastAPI, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
try:
    from .dispersion_engine import (AnalysisRequest, analysis, load_holdings, load_asset, session_context,
        atm_pair, choose_expiry, smile, SUPPORTED_INDICES, PARTIAL_REASON, provider_status, OptionsDataError, NY)
except ImportError:
    from dispersion_engine import (AnalysisRequest, analysis, load_holdings, load_asset, session_context,
        atm_pair, choose_expiry, smile, SUPPORTED_INDICES, PARTIAL_REASON, provider_status, OptionsDataError, NY)

app = FastAPI(title="Dispersion Research", version="2.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["*"])


@app.get("/health")
def health():
    return {"status": "ok", "version": 2, "provider": provider_status()}


@app.post("/api/dispersion/analysis")
def post_analysis(req: AnalysisRequest):
    return analysis(req)


def request(index, dte, window, force):
    if index not in SUPPORTED_INDICES:
        raise HTTPException(422, "Choose SPY, QQQ or IWM.")
    return AnalysisRequest(etf=index, target_dte=dte, lookback=window, refresh=force)


def legacy(data):
    summary = data["summary"]
    return {"version": 2, "timestamp": data["timestamp"], "index": data["scope"]["etf"],
        "dte": data["scope"]["target_dte"], "expiry": data["expiry"],
        "window_days": data["scope"]["lookback"], "index_atm_iv": data["benchmark"]["atm_iv"],
        "implied_correlation": None, "implied_corr": None,
        "realized_correlation": summary["selected_basket_realized_correlation"],
        "realized_corr": summary["selected_basket_realized_correlation"],
        "spread": None, "spread_pct": None, "signal": "NO_DATA", "signal_strength": None,
        "trade_blueprint": None, "description": PARTIAL_REASON, "quality": data["quality"],
        "weights_method": "actual_top_holdings", "coverage": data["holdings"]["coverage"],
        "stale": data["stale"], "provider": data["provider"], "errors": data["errors"] +
            [r['ticker']+': '+message for r in data['candidates'] for message in r['errors']],
        "constituents": [{"ticker": r["ticker"], "weight": r["weight"], "atm_iv": r["atm_iv"],
            "contribution": r["weight"]*r["atm_iv"] if r["weight"] is not None and r["atm_iv"] is not None else None,
            "eligible": r["eligible"], "reasons": r["reasons"], "provenance": r["provenance"]}
            for r in data["candidates"]]}


@app.get("/api/dispersion/correlation")
@app.get("/api/dispersion/signal")
def get_correlation(index: str = "SPY", dte: int = Query(14, ge=1, le=90),
                    window: int = Query(20, ge=10, le=120), force: bool = False):
    return legacy(analysis(request(index, dte, window, force)))


@app.get("/api/dispersion/weights")
def get_weights(index: str = "SPY", force: bool = False):
    request(index, 14, 20, force)
    try:
        data = load_holdings(index, force, time.monotonic()+120)
    except OptionsDataError as exc:
        raise HTTPException(exc.status, str(exc)) from None
    return {"version": 2, "timestamp": data["retrieved_at"], "index": index,
            "method": "actual_top_holdings", "method_label": "Actual ETF top holdings",
            **data, "n_constituents": len(data["rows"]), "total_market_cap": None,
            "total_market_cap_fmt": None,
            "constituents": [{"ticker": r["symbol"], "weight_pct": r["weight"]*100,
                "market_cap": None, "market_cap_fmt": None, "sector_name": None, **r} for r in data["rows"]]}


@app.get("/api/dispersion/scan")
def get_scan(dte: int = Query(14, ge=1, le=90), window: int = Query(20, ge=10, le=120), force: bool = False):
    deadline = time.monotonic()+120
    shared_assets = {}
    now = datetime.now(timezone.utc)
    rows = []
    for index in SUPPORTED_INDICES:
        if time.monotonic() >= deadline:
            rows.append({"index": index, "error": "Scan deadline exceeded.", "summary": None})
            continue
        try:
            data = analysis(request(index, dte, window, force), deadline=deadline, now=now, shared_assets=shared_assets)
            rows.append({**legacy(data), "summary": data["summary"], "error": None,
                         "benchmark": data["benchmark"]})
        except Exception:
            rows.append({"index": index, "error": "ETF analysis unavailable.", "summary": None})
    return {"version": 2, "timestamp": datetime.now(timezone.utc).isoformat(),
            "dte": dte, "window_days": window, "scan_results": rows, "n_results": len(rows)}


@app.get("/api/dispersion/svi")
def get_svi(ticker: str = "SPY", dte: int = Query(14, ge=1, le=90),
            expiry: str | None = None, capture: str | None = None, force: bool = False):
    from pydantic import ValidationError
    try:
        AnalysisRequest(watchlist=[ticker])
        if expiry:
            datetime.strptime(expiry, "%Y-%m-%d")
    except (ValidationError, ValueError):
        raise HTTPException(422, "Invalid stock symbol or expiry date.") from None
    now = datetime.now(timezone.utc)
    req = AnalysisRequest(target_dte=dte, refresh=force)
    asset = load_asset(ticker.upper().replace(".", "-"), req, time.monotonic()+120, provider_status(), now)
    bundle = asset["bundle"]
    if bundle is None:
        raise HTTPException(502, "; ".join(asset["errors"]))
    if capture and capture != bundle['provenance']['retrieved_at']:
        raise HTTPException(409, 'Option capture changed. Run analysis again before loading this smile.')
    if expiry is None:
        expiry, _ = choose_expiry(bundle, req, now)
    pair = atm_pair(bundle, expiry, req, now, session_context(now))
    row = {**pair, "ticker": ticker.upper(), "spot": bundle["spot"], "expiry": expiry,
           "dte": (datetime.fromisoformat(expiry).date()-now.astimezone(NY).date()).days if expiry else None,
           "provenance": bundle["provenance"]}
    return {**smile(row, now), "cache": asset["cache"], "errors": asset["errors"]}
