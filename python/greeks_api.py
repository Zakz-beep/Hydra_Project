"""
greeks_api.py — Options Inventory / Greeks API
===============================================
Endpoint FastAPI untuk Options Inventory Engine (Greeks.py).

Semua endpoint di-prefix /api/greeks/ agar TIDAK bentrok
dengan vrp_api3.py yang pakai /api/vrp, /api/config, dll.

Endpoints:
  GET  /                              → health check
  GET  /api/greeks                    → full snapshot (semua bucket)
  GET  /api/greeks/summary            → aggregate only (tanpa per-strike)
  GET  /api/greeks/gex                → GEX-specific (net, gross, regime, flip)
  GET  /api/greeks/expiry/{bucket}    → data satu DTE bucket (0,1,7,14,30)
  GET  /api/greeks/strikes            → per-strike breakdown (paginated)
  GET  /api/greeks/signals            → market structure signals saja
  GET  /api/greeks/maxpain            → max pain per expiry bucket
  GET  /api/greeks/vanna-charm        → vanna & charm exposure detail

Cara run:
 uvicorn greeks_api:app --host 0.0.0.0 --port 8001 --reload
"""

import time
import math
from datetime import datetime, timezone
from typing import Optional
from typing import Literal
from collections import OrderedDict

import yfinance as yf
from fastapi import FastAPI, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
 
from Greeks import OptionsInventoryEngine, bsm_greeks, RISK_FREE_RATE, _find_gamma_flip
from greeks_db import greeks_db, ACTIVE_FEED
from greeks_chart_data import chart_payload
from greeks_levels import scoped_levels, inventory_rows, expiry_pain
from options_map import archive as options_map_archive, model_capture, validate_scope, VERSION as OPTIONS_MAP_VERSION
from alpaca_options import provider_status, OptionsDataError, timestamp as alpaca_timestamp
from vanna_lab import vanna_scenario, iv_watch
from hedge_flow import hedge_flow_scenario, hedge_flow_live
from net_premium_drift import compute_net_premium_drift

# ═══════════════════════════════════════════════
# APP INIT
# ═══════════════════════════════════════════════

app = FastAPI(
    title="Options Inventory Engine API",
    description=(
        "GEX · Vanna · Charm · DAI · VEX — "
        "Options Greeks aggregate per expiry bucket (0DTE–30DTE). "
        "Data: Alpaca options + dated contract OI; indicative feed is not executable OPRA."
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000", "*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ═══════════════════════════════════════════════
# ENGINE CACHE  (satu instance per ticker, TTL 3 mnt)
# ═══════════════════════════════════════════════

import threading
from options_workspace import router as contract_workspace_router
app.include_router(contract_workspace_router)
from alpaca_history import router as alpaca_history_router
app.include_router(alpaca_history_router)
from marketdata_history import router as marketdata_history_router
app.include_router(marketdata_history_router)

_engines:  dict[str, OptionsInventoryEngine] = {}
_cache:    dict[str, dict] = {}          # ticker → last result
_cache_ts: dict[str, float] = {}        # ticker → timestamp
_warming:  set[str] = set()             # tickers being background-warmed
CACHE_TTL  = 180  # detik — 3 menit (options OI tidak berubah per detik)
_locks: dict[str, threading.Lock] = {}
_cache_guard = threading.Lock()
_refresh_errors: dict[str, str] = {}
# ponytail: 16 in-memory monitoring references; reset after eviction/restart.
# Use a persistent capture store only if multi-worker monitoring is needed.
_hedge_references = OrderedDict()
_hedge_reference_lock = threading.Lock()


def _compute_snapshot(ticker: str, requested_at: float) -> dict:
    # Serialize work per ticker, and let simultaneous requests share the result.
    with _cache_guard:
        lock = _locks.setdefault(ticker, threading.Lock())
    with lock:
        if ticker in _cache and _cache_ts[ticker] >= requested_at:
            return _cache[ticker]
        try:
            engine = _engines.setdefault(ticker, OptionsInventoryEngine(ticker=ticker))
            result = engine.compute_dict()
        except OptionsDataError as exc:
            _refresh_errors[ticker] = str(exc)
            if ticker in _cache:
                return _cache[ticker]
            raise HTTPException(status_code=exc.status, detail=str(exc)) from None
        except Exception as exc:
            _refresh_errors[ticker] = "Refresh gagal; snapshot terakhir tetap ditampilkan."
            if ticker in _cache:
                return _cache[ticker]
            raise HTTPException(status_code=502, detail="Sumber data Greeks tidak dapat dimuat. Coba lagi.") from exc
        _refresh_errors.pop(ticker, None)
        # Persist once per computation, never on every cached GET. Synthetic
        # chains must not contaminate historical signals or their backtests.
        if result.get("data_source") == "live" and result.get('provenance', {}).get('feed') == ACTIVE_FEED:
            try:
                greeks_db.insert_snapshot(result)
                greeks_db.detect_and_log_changes(
                    ticker=result["ticker"], spot=result["spot"],
                    gex=result.get("total_net_gex", 0), signals=result.get("signals", {}),
                )
            except Exception:
                result = {**result, "persistence_warning": "Snapshot tersedia, tetapi penyimpanan histori gagal."}
        _cache[ticker] = result
        _cache_ts[ticker] = time.time()
        return result


def _schedule_warm(ticker: str) -> bool:
    with _cache_guard:
        if ticker in _warming:
            return False
        _warming.add(ticker)
    threading.Thread(target=_warm_ticker_bg, args=(ticker,), daemon=True).start()
    return True


def _warm_ticker_bg(ticker: str) -> None:
    """Background thread: compute options engine for ticker, populate cache."""
    try:
        _compute_snapshot(ticker, time.time())
    except Exception:
        pass
    finally:
        with _cache_guard:
            _warming.discard(ticker)


def _get_snapshot(ticker: str, force: bool = False) -> dict:
    """
    Return cached snapshot kalau masih fresh,
    atau compute ulang kalau sudah expired / force=True.

    Stale-while-revalidate: kalau cache ada tapi expired,
    return stale data segera + trigger background refresh.
    """
    ticker = ticker.strip().upper()
    if ticker in ('^GSPC', 'GSPC'):
        ticker = 'SPX'
    elif ticker in ('^NDX', 'NDQ'):
        ticker = 'NDX'
    elif ticker in ('^VIX',):
        ticker = 'VIX'
    if provider_status()['feed'] != ACTIVE_FEED:
        raise HTTPException(503, detail='Alpaca feed setting changed. Restart the Greeks server to select the matching archive; feeds must not be mixed.')
    if not ticker or len(ticker) > 24 or not all(c.isalnum() or c in "^=.-" for c in ticker):
        raise HTTPException(status_code=422, detail="Ticker tidak valid.")
    now = time.time()
    is_fresh = (
        ticker in _cache
        and (now - _cache_ts.get(ticker, 0)) < CACHE_TTL
    )

    if not force and is_fresh:
        result = _cache[ticker]

    # Kalau ada stale cache tapi tidak force → return stale + revalidate bg
    elif not force and ticker in _cache:
        _schedule_warm(ticker)
        result = _cache[ticker]
    else:
        result = _compute_snapshot(ticker, now)
    age = max(0, time.time() - _cache_ts.get(ticker, now))
    return {**result, "cache": {
        "age_seconds": round(age, 1), "ttl_seconds": CACHE_TTL,
        "stale": age >= CACHE_TTL or ticker in _refresh_errors,
        "refreshing": ticker in _warming,
        "refresh_error": _refresh_errors.get(ticker),
    }}


# ═══════════════════════════════════════════════
# HELPER: strip per-strike data (buat summary)
# ═══════════════════════════════════════════════

def _strip_strikes(by_expiry: dict) -> dict:
    """Return by_expiry tapi tanpa array 'strikes' (lebih ringan)."""
    lite = {}
    for bucket_key, inv in by_expiry.items():
        inv_copy = {k: v for k, v in inv.items() if k != "strikes"}
        inv_copy["n_strikes"] = inv.get("n_strikes", 0)
        lite[bucket_key] = inv_copy
    return lite


# ═══════════════════════════════════════════════
# ENDPOINTS
# ═══════════════════════════════════════════════

@app.get("/")
def health():
    return {
        "status":  "ok",
        "options_provider": provider_status(),
        "service": "Options Inventory Engine API",
        "version": "1.0.0",
        "docs":    "/docs",
        "db":      greeks_db.get_db_stats(),
        "endpoints": [
            "/api/greeks",
            "/api/greeks/summary",
            "/api/greeks/gex",
            "/api/greeks/expiry/{bucket}",
            "/api/greeks/strikes",
            "/api/greeks/signals",
            "/api/greeks/maxpain",
            "/api/greeks/vanna-charm",
            "/api/greeks/vanna-lab",
            "/api/greeks/vanna-lab/iv-watch",
            "/api/greeks/hedge-flow",
            "/api/greeks/history",
            "/api/greeks/gex/timeseries",
            "/api/greeks/signals/log",
            "/api/greeks/backtest",
            "/api/greeks/db/stats",
        ],
    }


# ── 0b. CACHE WARM (fire-and-forget) ──────────────────────

@app.post("/api/greeks/warm")
def warm_cache(ticker: str = Query(default="SPY")):
    """
    Trigger background pre-warm untuk ticker tertentu.
    Frontend bisa panggil ini saat user hover ticker pill,
    supaya cache sudah siap sebelum user fetch greeks.
    Returns immediately — compute jalan di background thread.
    """
    t = ticker.upper()
    if t in ('^GSPC', 'GSPC'):
        t = 'SPX'
    elif t in ('^NDX', 'NDQ'):
        t = 'NDX'
    elif t in ('^VIX',):
        t = 'VIX'
    already_cached = (
        t in _cache
        and (time.time() - _cache_ts.get(t, 0)) < CACHE_TTL
    )
    if already_cached:
        return {"status": "already_cached", "ticker": t}
    if t in _warming:
        return {"status": "warming", "ticker": t}
    _schedule_warm(t)
    return {"status": "warming_started", "ticker": t}


# ── 1. FULL SNAPSHOT ─────────────────────────────────────

@app.get("/api/greeks")
def get_greeks(
    ticker: str  = Query(default="SPY", description="Ticker symbol (e.g. SPY, QQQ, IWM)"),
    force:  bool = Query(default=False, description="Force re-compute, bypass cache"),
):
    """
    Full Options Inventory snapshot — semua expiry bucket,
    termasuk per-strike breakdown.

    ⚠️ Response bisa besar (ratusan strikes). Gunakan /summary
    untuk versi lebih ringan.

    [DB] Otomatis persist snapshot + detect signal changes.
    """
    result = _get_snapshot(ticker.upper(), force=force)

    return result


# ── 2. SUMMARY (tanpa per-strike) ────────────────────────

@app.get("/api/greeks/summary")
def get_greeks_summary(
    ticker: str  = Query(default="SPY"),
    force:  bool = Query(default=False),
):
    """
    Aggregate Greeks summary (ringan).
    Sama seperti /api/greeks tapi tanpa array strikes per-expiry.
    Cocok untuk dashboard cards / overview.
    """
    snap = _get_snapshot(ticker.upper(), force=force)
    return {
        "timestamp":        snap["timestamp"],
        "ticker":           snap["ticker"],
        "spot":             snap["spot"],
        "data_source":      snap["data_source"],
        "provenance":       snap.get("provenance", {}),
        "total_net_gex":    snap["total_net_gex"],
        "total_net_vanna":  snap["total_net_vanna"],
        "total_net_charm":  snap["total_net_charm"],
        "total_net_dai":    snap["total_net_dai"],
        "total_net_vex":    snap["total_net_vex"],
        "total_gross_gex":  snap.get("total_gross_gex", 0),
        "gex_regime":       snap["gex_regime"],
        "gamma_flip":       snap["gamma_flip"],
        "signals":          snap["signals"],
        "by_expiry":        _strip_strikes(snap.get("by_expiry", {})),
    }


# ── 3. GEX-SPECIFIC ──────────────────────────────────────

@app.get("/api/greeks/gex")
def get_gex(
    ticker: str = Query(default="SPY"),
    force:  bool = Query(default=False),
):
    """
    GEX (Gamma Exposure) detail:
      - Total net/gross GEX
      - GEX regime (positive / negative / neutral)
      - Gamma flip level
      - Per-bucket GEX breakdown
      - Top strikes by absolute GEX
    """
    snap = _get_snapshot(ticker.upper(), force=force)

    # Top strikes by |GEX| (across all buckets)
    all_strikes = []
    for bucket_data in snap.get("by_expiry", {}).values():
        for s in bucket_data.get("strikes", []):
            all_strikes.append(s)

    top_gex_strikes = sorted(
        all_strikes,
        key=lambda x: abs(x.get("gex_spotgamma", 0)),
        reverse=True,
    )[:20]

    per_bucket_gex = {}
    for bk, inv in snap.get("by_expiry", {}).items():
        per_bucket_gex[bk] = {
            "net_gex_spotgamma":   inv.get("net_gex_spotgamma", 0),
            "gross_gex":           inv.get("gross_gex", 0),
            "largest_gex_strike":  inv.get("largest_gex_strike"),
            "largest_gex_value":   inv.get("largest_gex_value"),
            "gamma_flip":          inv.get("gamma_flip"),
        }

    return {
        "timestamp":     snap["timestamp"],
        "ticker":        snap["ticker"],
        "spot":          snap["spot"],
        "data_source":   snap["data_source"],
        "provenance":    snap.get("provenance", {}),
        "total_net_gex": snap["total_net_gex"],
        "gex_regime":    snap["gex_regime"],
        "gamma_flip":    snap["gamma_flip"],
        "per_bucket":    per_bucket_gex,
        "top_strikes":   top_gex_strikes,
    }


# ── 4. SINGLE EXPIRY BUCKET ──────────────────────────────

@app.get("/api/greeks/expiry/{bucket}")
def get_expiry_bucket(
    bucket: int,
    ticker: str = Query(default="SPY"),
    force:  bool = Query(default=False),
):
    """
    Data untuk satu DTE bucket tertentu.
    Bucket valid: 0 (0DTE), 1 (1DTE), 7 (7DTE), 14 (14DTE), 30 (30DTE).
    Termasuk per-strike breakdown.
    """
    valid_buckets = [0, 1, 7, 14, 30]
    if bucket not in valid_buckets:
        raise HTTPException(
            status_code=400,
            detail=f"Bucket invalid. Valid: {valid_buckets}",
        )

    snap = _get_snapshot(ticker.upper(), force=force)
    bucket_key = str(bucket)
    by_expiry  = snap.get("by_expiry", {})

    if bucket_key not in by_expiry:
        return {
            "ticker":     snap["ticker"],
            "spot":       snap["spot"],
            "dte_bucket": bucket,
            "message":    f"Tidak ada data untuk {bucket}DTE bucket saat ini",
            "data":       None,
        }

    return {
        "ticker":     snap["ticker"],
        "spot":       snap["spot"],
        "dte_bucket": bucket,
        "data":       by_expiry[bucket_key],
    }


# ── 5. PER-STRIKE BREAKDOWN ──────────────────────────────

@app.get("/api/greeks/strikes")
def get_strikes(
    ticker:      str           = Query(default="SPY"),
    bucket:      Optional[int] = Query(default=None, description="Filter DTE bucket (0,1,7,14,30). Omit untuk semua."),
    option_type: Optional[str] = Query(default=None, description="Filter: 'call' atau 'put'"),
    sort_by:     str           = Query(default="gex_spotgamma", description="Sort field"),
    limit:       int           = Query(default=50, ge=1, le=500),
    force:       bool          = Query(default=False),
):
    """
    Per-strike Greeks breakdown. Paginated dan sortable.
    Sortable fields: gex_spotgamma, delta, gamma, vanna, charm, vega, oi, iv.
    """
    snap = _get_snapshot(ticker.upper(), force=force)

    all_strikes = []
    for bk, inv in snap.get("by_expiry", {}).items():
        if bucket is not None and bk != str(bucket):
            continue
        for s in inv.get("strikes", []):
            all_strikes.append(s)

    # Filter option type
    if option_type and option_type.lower() in ("call", "put"):
        all_strikes = [s for s in all_strikes if s.get("option_type") == option_type.lower()]

    # Sort
    valid_sort_fields = [
        "gex_spotgamma", "delta", "gamma", "vanna", "charm",
        "vega", "theta", "oi", "iv", "strike", "vanna_exp",
        "charm_exp", "delta_exp", "vega_exp",
    ]
    if sort_by not in valid_sort_fields:
        sort_by = "gex_spotgamma"

    all_strikes.sort(key=lambda x: abs(x.get(sort_by, 0)), reverse=True)

    return {
        "ticker":     snap["ticker"],
        "spot":       snap["spot"],
        "total":      len(all_strikes),
        "showing":    min(limit, len(all_strikes)),
        "sort_by":    sort_by,
        "filter":     {"bucket": bucket, "option_type": option_type},
        "strikes":    all_strikes[:limit],
    }


# ── 6. MARKET STRUCTURE SIGNALS ───────────────────────────

@app.get("/api/greeks/signals")
def get_signals(
    ticker: str  = Query(default="SPY"),
    force:  bool = Query(default=False),
):
    """
    Market structure signals berdasarkan aggregate Greeks.
    Sinyal mencakup: GEX regime, vanna bias, charm direction,
    DAI (dealer directional), VEX (IV sensitivity), dan 0DTE impact.
    """
    snap = _get_snapshot(ticker.upper(), force=force)
    return {
        "timestamp":  snap["timestamp"],
        "ticker":     snap["ticker"],
        "spot":       snap["spot"],
        "gex_regime": snap["gex_regime"],
        "gamma_flip": snap["gamma_flip"],
        "signals":    snap["signals"],
    }


@app.post("/api/greeks/options-map/capture")
def capture_options_map(ticker: str = Query(default="SPY", pattern=r"^[A-Za-z][A-Za-z0-9.-]{0,19}$"), scope: str = Query(default="all", max_length=10)):
    try:
        validate_scope(scope)
        capture = model_capture(_get_snapshot(ticker.upper()), scope)
        try:
            capture['archived_new'] = options_map_archive.save(capture)
        except Exception:
            capture['archive_warning'] = 'Levels available, but this capture could not be archived.'
        return capture
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.get("/api/greeks/options-map/history")
def options_map_history(ticker: str = Query(default="SPY", pattern=r"^[A-Za-z][A-Za-z0-9.-]{0,19}$"), scope: str = Query(default="all", max_length=10), days: int = Query(default=5, ge=1, le=180), limit: int = Query(default=240, ge=1, le=500), before: Optional[float] = Query(default=None, gt=0)):
    config = provider_status()
    source = f"alpaca:{config['feed']}:{config.get('stock_feed', 'unknown')}:{OPTIONS_MAP_VERSION}"
    try:
        rows = options_map_archive.history(ticker.upper(), source, scope, days, limit, before)
        return {'ticker': ticker.upper(), 'scope': scope, 'source': source, 'captures': rows, 'limit': limit,
                'basis': 'Observed model captures only. Capture and archive receipt must precede replay cutoff. No backfill or interpolation; gaps remain missing.'}
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.get("/api/greeks/levels")
def get_scoped_levels(ticker: str = Query(default="SPY"), expiries: Optional[str] = Query(default=None, max_length=1000), snapshot: Optional[str] = Query(default=None)):
    snap = _get_snapshot(ticker.upper())
    if snapshot and snapshot != snap['timestamp']:
        raise HTTPException(409, 'Snapshot changed. Refresh the dashboard snapshot to align levels.')
    try:
        return scoped_levels(snap, expiries.split(',') if expiries else None)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None

# ── 7. MAX PAIN PER BUCKET ───────────────────────────────

@app.get("/api/greeks/maxpain")
def get_maxpain(
    ticker: str  = Query(default="SPY"),
    force:  bool = Query(default=False),
):
    """
    Minimum fixed-OI intrinsic payout per actual expiry, not a price forecast.
    Legacy buckets with multiple settlement dates have no single max pain.
    """
    snap = _get_snapshot(ticker.upper(), force=force)

    maxpain_data = {}
    for bk, inv in snap.get("by_expiry", {}).items():
        maxpain_data[bk] = {
            "dte_bucket":     inv.get("dte_bucket"),
            "expiry_dates":   inv.get("expiry_dates", []),
            "max_pain":       inv.get("max_pain"),
            "gamma_flip":     inv.get("gamma_flip"),
            "pcr_oi":         inv.get("pcr_oi"),
            "total_oi_calls": inv.get("total_oi_calls"),
            "total_oi_puts":  inv.get("total_oi_puts"),
        }

    return {
        "timestamp": snap["timestamp"],
        "ticker":    snap["ticker"],
        "spot":      snap["spot"],
        "by_expiry": maxpain_data,
        "by_actual_expiry": expiry_pain(inventory_rows(snap), snap['spot']),
    }


# ── 8. VANNA & CHARM DETAIL ──────────────────────────────

@app.get("/api/greeks/vanna-lab")
def get_vanna_lab(
    ticker: str = Query(default="SPY"),
    expiry: str = Query(default="all"),
    shock_pp: float = Query(default=-2, ge=-20, le=20),
    profile: str = Query(default="short_puts"),
    participation: float = Query(default=.25, gt=0, le=1),
    snapshot: Optional[str] = Query(default=None),
):
    snap = _get_snapshot(ticker.upper())
    if snapshot and snap['timestamp'] != snapshot:
        raise HTTPException(409, detail='Greeks snapshot changed. Refresh the vanna analysis.')
    try:
        return vanna_scenario(snap, expiry, shock_pp, profile, participation)
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from None


@app.get("/api/greeks/hedge-flow")
def get_hedge_flow(
    ticker: str = Query(default="SPY"),
    expiry: str = Query(default="all"),
    spot_move_pct: float = Query(default=1, ge=-20, le=20),
    iv_change_pp: float = Query(default=-4, ge=-20, le=20),
    hours: float = Query(default=6, ge=0, le=24),
    profile: str = Query(default="short_both"),
    participation: float = Query(default=.25, gt=0, le=1),
    liquidity_shares: Optional[float] = Query(default=None, gt=0),
    snapshot: Optional[str] = Query(default=None),
):
    snap = _get_snapshot(ticker.upper())
    if snapshot and snap['timestamp'] != snapshot:
        raise HTTPException(409, detail='Greeks snapshot changed. Refresh the hedge-flow scenario.')
    try:
        return hedge_flow_scenario(snap, expiry, spot_move_pct, iv_change_pp, hours,
                                   profile, participation, liquidity_shares)
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from None


class HedgeFlowScenarioRequest(BaseModel):
    ticker: str = 'SPY'
    snapshot: Optional[str] = None
    expiry: str = 'all'
    spot_move_pct: float = Field(default=1, ge=-20, le=20)
    iv_change_pp: float = Field(default=-4, ge=-20, le=20)
    hours: float = Field(default=6, ge=0, le=24)
    profile: str = 'short_both'
    participation: float = Field(default=.25, gt=0, le=1)
    liquidity_shares: Optional[float] = Field(default=None, gt=0)
    iv_overrides: dict[str, float] = Field(default_factory=dict)
    mode: Literal['scenario', 'live'] = 'scenario'
    reference: Optional[str] = Field(default=None, max_length=64)


@app.post("/api/greeks/hedge-flow")
def post_hedge_flow(request: HedgeFlowScenarioRequest):
    snap = _get_snapshot(request.ticker.upper())
    if request.snapshot and snap['timestamp'] != request.snapshot:
        raise HTTPException(409, detail='Greeks snapshot changed. Refresh the hedge-flow scenario.')
    try:
        if request.mode == 'live':
            key = (snap['ticker'], request.reference or snap['timestamp'])
            with _hedge_reference_lock:
                baseline = _hedge_references.get(key) if request.reference else snap
                if baseline is None:
                    raise HTTPException(409, detail='Monitoring reference expired or API restarted. Reset the reference.')
                result = hedge_flow_live(baseline, snap, request.expiry, request.profile,
                                         request.participation, request.liquidity_shares)
                _hedge_references[key] = baseline
                _hedge_references.move_to_end(key)
                while len(_hedge_references) > 16:
                    _hedge_references.popitem(last=False)
            return result
        return hedge_flow_scenario(
            snap, request.expiry, request.spot_move_pct, request.iv_change_pp,
            request.hours, request.profile, request.participation,
            request.liquidity_shares, request.iv_overrides,
        )
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from None


@app.get("/api/greeks/vanna-lab/iv-watch")
def get_vanna_iv_watch(symbol: str = Query(...)):
    try:
        return iv_watch(symbol)
    except OptionsDataError as exc:
        raise HTTPException(exc.status, detail=str(exc)) from None


@app.get("/api/greeks/vanna-charm")
def get_vanna_charm(
    ticker: str  = Query(default="SPY"),
    force:  bool = Query(default=False),
):
    """
    Vanna & Charm exposure detail per expiry bucket.
      - Vanna: dDelta/dIV → prediksi dampak perubahan IV terhadap delta dealer
      - Charm: dDelta/dTime → prediksi delta decay harian (relevan menjelang OPEX)
    """
    snap = _get_snapshot(ticker.upper(), force=force)
    vc_data = {}
    all_strikes = []
    for bk, inv in snap.get("by_expiry", {}).items():
        vc_data[bk] = {
            "dte_bucket":   inv.get("dte_bucket"),
            "expiry_dates": inv.get("expiry_dates", []),
            "net_vanna":    inv.get("net_vanna"),
            "gross_vanna":  inv.get("gross_vanna"),
            "net_charm":    inv.get("net_charm"),
            "gross_charm":  inv.get("gross_charm"),
            "net_dai":      inv.get("net_dai"),
        }
        for s in inv.get("strikes", []):
            all_strikes.append(s)

    # Top vanna strikes
    top_vanna = sorted(all_strikes, key=lambda x: abs(x.get("vanna_exp", 0)), reverse=True)[:15]
    top_charm = sorted(all_strikes, key=lambda x: abs(x.get("charm_exp", 0)), reverse=True)[:15]

    return {
        "timestamp":       snap["timestamp"],
        "ticker":          snap["ticker"],
        "spot":            snap["spot"],
        "total_net_vanna": snap["total_net_vanna"],
        "total_net_charm": snap["total_net_charm"],
        "signals": {
            "vanna": snap["signals"].get("vanna_signal"),
            "vanna_desc": snap["signals"].get("vanna_desc"),
            "charm": snap["signals"].get("charm_signal"),
            "charm_desc": snap["signals"].get("charm_desc"),
        },
        "per_bucket":      vc_data,
        "top_vanna_strikes": top_vanna,
        "top_charm_strikes": top_charm,
    }


# ── 9. SIMULATOR ─────────────────────────────────────────

class SimStrike:
    # helper for gamma flip
    def __init__(self, strike, gex_spotgamma):
        self.strike = strike
        self.gex_spotgamma = gex_spotgamma

@app.get("/api/greeks/simulate")
def simulate_greeks(
    ticker: str = Query(default="SPY"),
    spot_shift_pct: float = Query(default=0.0, description="Shift spot e.g. 0.05 for +5%"),
    iv_shift_pct: float = Query(default=0.0, description="Shift IV e.g. -0.10 for -10%"),
    days_forward: int = Query(default=0, description="Days to shift forward"),
    force: bool = Query(default=False)
):
    """
    Gamma, Vanna, and Charm Profile Scenario Simulator.
    Re-calculates BSM Greeks for all strikes based on shifted Spot, IV, and DTE.
    """
    snap = _get_snapshot(ticker.upper(), force=force)
    orig_spot = snap["spot"]
    new_spot  = orig_spot * (1 + spot_shift_pct / 100.0)

    total_orig_gex   = 0.0
    total_sim_gex    = 0.0
    total_orig_vanna = 0.0
    total_sim_vanna  = 0.0
    total_orig_charm = 0.0
    total_sim_charm  = 0.0

    simulated_strikes = []

    for bk, inv in snap.get("by_expiry", {}).items():
        for s in inv.get("strikes", []):
            strike      = s["strike"]
            option_type = s["option_type"]
            oi          = s["oi"]
            orig_gex    = s["gex_spotgamma"]
            orig_vanna  = s.get("vanna_exp", 0.0)
            orig_charm  = s.get("charm_exp", 0.0)

            orig_dte = s["dte"]
            orig_iv  = s["iv"]

            new_dte = max(orig_dte - days_forward, 0.001)
            new_T   = new_dte / 365.0
            new_iv  = max(orig_iv * (1 + iv_shift_pct / 100.0), 0.01)

            # re-run BSM with shifted params
            g = bsm_greeks(new_spot, strike, new_T, RISK_FREE_RATE, new_iv, option_type)

            sign     = 1.0 if option_type == "call" else -1.0
            notional = oi * 100  # CONTRACT_SIZE

            sim_gex   = sign * g["gamma"] * notional * (new_spot ** 2) / 1e9
            sim_vanna = sign * g["vanna"]  * notional
            sim_charm = sign * g["charm"]  * notional

            simulated_strikes.append({
                "strike":      strike,
                "option_type": option_type,
                "orig_gex":    orig_gex,
                "sim_gex":     round(sim_gex, 6),
                "orig_vanna":  orig_vanna,
                "sim_vanna":   round(sim_vanna, 6),
                "orig_charm":  orig_charm,
                "sim_charm":   round(sim_charm, 6),
            })

            total_orig_gex   += orig_gex
            total_sim_gex    += sim_gex
            total_orig_vanna += orig_vanna
            total_sim_vanna  += sim_vanna
            total_orig_charm += orig_charm
            total_sim_charm  += sim_charm

    # Aggregate by strike for the chart
    agg_strikes = {}
    for s in simulated_strikes:
        k = s["strike"]
        if k not in agg_strikes:
            agg_strikes[k] = {
                "strike":     k,
                "orig_gex":   0.0, "sim_gex":   0.0,
                "orig_vanna": 0.0, "sim_vanna": 0.0,
                "orig_charm": 0.0, "sim_charm": 0.0,
            }
        agg_strikes[k]["orig_gex"]   += s["orig_gex"]
        agg_strikes[k]["sim_gex"]    += s["sim_gex"]
        agg_strikes[k]["orig_vanna"] += s["orig_vanna"]
        agg_strikes[k]["sim_vanna"]  += s["sim_vanna"]
        agg_strikes[k]["orig_charm"] += s["orig_charm"]
        agg_strikes[k]["sim_charm"]  += s["sim_charm"]

    chart_data = sorted(list(agg_strikes.values()), key=lambda x: x["strike"])
    for d in chart_data:
        d["orig_gex"]   = round(d["orig_gex"],   6)
        d["sim_gex"]    = round(d["sim_gex"],    6)
        d["orig_vanna"] = round(d["orig_vanna"], 4)
        d["sim_vanna"]  = round(d["sim_vanna"],  4)
        d["orig_charm"] = round(d["orig_charm"], 4)
        d["sim_charm"]  = round(d["sim_charm"],  4)

    flip_candidates = [SimStrike(d["strike"], d["sim_gex"]) for d in chart_data]
    new_gamma_flip  = _find_gamma_flip(flip_candidates, new_spot)

    return {
        "timestamp":         snap["timestamp"],
        "ticker":            snap["ticker"],
        "orig_spot":         orig_spot,
        "new_spot":          round(new_spot, 2),
        "total_orig_gex":    round(total_orig_gex,   4),
        "total_sim_gex":     round(total_sim_gex,    4),
        "total_orig_vanna":  round(total_orig_vanna, 4),
        "total_sim_vanna":   round(total_sim_vanna,  4),
        "total_orig_charm":  round(total_orig_charm, 4),
        "total_sim_charm":   round(total_sim_charm,  4),
        "orig_gamma_flip":   snap["gamma_flip"],
        "sim_gamma_flip":    new_gamma_flip,
        "chart_data":        chart_data,
    }


@app.get("/api/greeks/bsm")
def simulate_single_bsm(
    spot: float = Query(..., description="Underlying spot price"),
    strike: float = Query(..., description="Option strike price"),
    dte: float = Query(..., description="Days to expiry"),
    iv: float = Query(..., description="Implied Volatility (decimal, e.g. 0.15 for 15%)"),
    option_type: str = Query(default="call", description="call or put"),
):
    """
    Kalkulator BSM Murni untuk Single Option Simulator.
    Mengembalikan nilai First-Order Greeks (Delta, Gamma, Theta, Vega, Rho) + Vanna/Charm.
    """
    T = max(dte, 0.001) / 365.0
    r = RISK_FREE_RATE
    g = bsm_greeks(spot, strike, T, r, iv, option_type.lower())
    
    # We round them for cleaner JSON responses
    return {
        "price": round(g.get("price", 0.0), 4),
        "delta": round(g["delta"], 6),
        "gamma": round(g["gamma"], 8),
        "theta": round(g["theta"], 6),
        "vega": round(g["vega"], 6),
        "rho": round(g["rho"], 6),
        "vanna": round(g["vanna"], 8),
        "charm": round(g["charm"], 8),
    }

@app.get("/api/greeks/bsm/curve")
def simulate_bsm_curve(
    spot: float = Query(..., description="Underlying spot price"),
    strike: float = Query(..., description="Option strike price"),
    dte: float = Query(..., description="Days to expiry"),
    iv: float = Query(..., description="Implied Volatility (decimal, e.g. 0.15 for 15%)"),
    option_type: str = Query(default="call", description="call or put"),
    range_pct: float = Query(default=0.15, description="+/- range for spot price curve (e.g. 0.15 = 15%)"),
    steps: int = Query(default=50, description="Number of data points"),
):
    """
    Menghasilkan data kurva First dan Second Order Greeks untuk rentang harga Spot.
    Berguna untuk memvisualisasikan bagaimana Greeks berubah saat harga saham bergerak.
    """
    T = max(dte, 0.001) / 365.0
    r = RISK_FREE_RATE
    
    min_spot = spot * (1.0 - range_pct)
    max_spot = spot * (1.0 + range_pct)
    step_size = (max_spot - min_spot) / max(steps - 1, 1)
    
    curve = []
    current_spot = min_spot
    for _ in range(steps):
        g = bsm_greeks(current_spot, strike, T, r, iv, option_type.lower())
        curve.append({
            "spot": round(current_spot, 2),
            "price": round(g.get("price", 0.0), 4),
            "delta": round(g["delta"], 4),
            "gamma": round(g["gamma"], 6),
            "theta": round(g["theta"], 4),
            "vega": round(g["vega"], 4),
            "rho": round(g["rho"], 4),
            "vanna": round(g["vanna"], 6),
            "charm": round(g["charm"], 6),
        })
        current_spot += step_size
        
    return {
        "strike": strike,
        "base_spot": spot,
        "dte": dte,
        "iv": iv,
        "curve": curve
    }


# ═══════════════════════════════════════════════
# ENDPOINTS — DB-POWERED (SQLite)
# ═══════════════════════════════════════════════

@app.get("/api/greeks/provider")
def get_options_provider():
    return {**provider_status(), 'history_dataset': 'alpaca feed-specific archive',
            'limitations': ['Indicative trades delayed; quotes modified.', 'No index-option substitution: use a supported US equity/ETF underlying.', 'Yahoo daily index/ETF holdings research remains a separate source.']}


@app.get("/api/greeks/vvix")
def get_vvix_replication():
    raise HTTPException(501, detail='VVIX replication unavailable in the Alpaca equity/ETF options adapter. VIX index options are not replaced with ETF options or fabricated values.')


def legacy_yahoo_history(ticker, n, from_ts=None, to_ts=None):
    """Read existing archive without modifying, relabelling or migrating its prices."""
    import sqlite3
    import json
    from pathlib import Path
    path = Path(__file__).with_name('data') / 'greeks.db'
    if not path.is_file(): return []
    where, params = ['ticker = ?'], [ticker]
    if from_ts: where.append('timestamp >= ?'); params.append(from_ts)
    if to_ts: where.append('timestamp <= ?'); params.append(to_ts)
    params.append(n)
    connection = sqlite3.connect(path.as_uri()+'?mode=ro', uri=True)
    connection.row_factory = sqlite3.Row
    try:
        rows = connection.execute('SELECT * FROM greeks_snapshots WHERE '+' AND '.join(where)+' ORDER BY timestamp DESC LIMIT ?', params).fetchall()
    finally:
        connection.close()
    result=[]
    for row in reversed(rows):
        item=dict(row)
        item['signals']=json.loads(item.pop('signals_json', '{}'))
        item['provenance']={'provider':'yahoo', 'feed':'legacy archive; original quality label retained'}
        result.append(item)
    return result
@app.get("/api/greeks/unusual-activity")
def get_unusual_activity(ticker: str = Query(default="SPY"), min_volume: int = Query(default=100, ge=0),
                         vol_oi_ratio: float = Query(default=1.5, ge=0), force: bool = Query(default=False)):
    """Volume/OI research; aggregate bars cannot identify aggressors, sweeps or blocks."""
    snap = _get_snapshot(ticker.upper(), force=force)
    activities=[]
    for inv in snap.get('by_expiry', {}).values():
        for row in inv.get('strikes', []):
            volume, oi = row.get('volume'), row.get('oi')
            if volume is None or not oi or volume < min_volume: continue
            ratio=volume/oi
            if ratio < vol_oi_ratio: continue
            activities.append({'contract_symbol':row.get('contract_symbol'), 'strike':row['strike'],
                'expiry':row['expiry'], 'dte':row['dte'], 'option_type':row['option_type'].upper(),
                'volume':volume, 'oi':oi, 'oi_date':row.get('oi_date'), 'ratio':round(ratio,2),
                'mid_price':row['mid_price'], 'premium':round(volume*100*row['mid_price'],2),
                'sentiment':'UNKNOWN', 'activity_type':'Unusual volume', 'iv':round(row['iv']*100,2),
                'dist_pct':round((row['strike']/snap['spot']-1)*100,2)})
    activities.sort(key=lambda row:row['ratio'], reverse=True)
    return {'ticker':snap['ticker'], 'spot':snap['spot'], 'timestamp':snap['timestamp'],
            'count':len(activities), 'activities':activities[:100], 'provenance':snap.get('provenance', {}),
            'flow_basis':'Alpaca daily bar volume / dated OI; no aggressor, sweep, block or opening/closing identification.',
            'premium_basis':'Volume × current indicative midpoint × 100 is a notional proxy, not traded premium.',
            'cache':snap.get('cache')}


@app.get("/api/greeks/net-premium-drift")
def get_net_premium_drift(
    ticker: str = Query(default="SPY"),
    timeframe: Literal["5Min", "15Min"] = Query(default="5Min"),
    expiry: str = Query(default="all"),
    refresh: bool = Query(default=False),
):
    """Intraday 5Min/15Min Call vs Put Net Premium Drift across top active Alpaca contracts."""
    snap = _get_snapshot(ticker.upper(), force=False)
    try:
        return compute_net_premium_drift(
            snap,
            timeframe=timeframe,
            expiry=expiry,
            refresh=refresh,
        )
    except OptionsDataError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from None
@app.get("/api/greeks/oi-change")
def get_greeks_oi_change(ticker: str = Query(default="SPY")):
    """
    Mengambil perubahan (delta) OI dari ~24 jam yang lalu.
    Berguna untuk mendeteksi 'Smart Money' entry/exit.
    """
    t = ticker.upper()
    if t in ('^GSPC', 'GSPC'):
        t = 'SPX'
    elif t in ('^NDX', 'NDQ'):
        t = 'NDX'
    elif t in ('^VIX',):
        t = 'VIX'
    try:
        data = greeks_db.get_oi_change(t)
        return {"ticker": t, "oi_changes": data}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch OI change: {e}")

@app.get("/api/greeks/chart-data")
def get_chart_greeks_data(
    ticker: str = Query(default="SPY", min_length=1, max_length=30, pattern=r"^[A-Za-z0-9.^=-]+$"),
    history_limit: int = Query(default=300, ge=1, le=500),
):
    """Snapshot, normalized chain and UTC aggregate history for editable Python indicators."""
    from Greeks import CONTRACT_SIZE
    t = ticker.upper()
    if t in ('^GSPC', 'GSPC'):
        t = 'SPX'
    elif t in ('^NDX', 'NDQ'):
        t = 'NDX'
    elif t in ('^VIX',):
        t = 'VIX'
    snapshot = _get_snapshot(t)
    history = greeks_db.get_snapshot_history(t, n=history_limit)
    warnings = []
    try:
        changes = greeks_db.get_oi_change(t)
    except Exception:
        changes = []
        warnings.append("OI comparison unavailable; current chain and aggregate history remain available.")
    result = chart_payload(snapshot, history, changes, time.time(), CONTRACT_SIZE, RISK_FREE_RATE)
    result["meta"]["warnings"] = snapshot.get('provenance', {}).get('warnings', []) + warnings
    result["meta"]["provenance"] = snapshot.get('provenance', {})
    return result


@app.get("/api/greeks/history")
def get_greeks_history(
    ticker: str = Query(default="SPY"),
    n:      int = Query(default=50, ge=1, le=500),
    from_ts: Optional[str] = Query(default=None, description="ISO8601, e.g. 2024-11-01T00:00:00"),
    to_ts:   Optional[str] = Query(default=None),
    dataset: str = Query(default='current', pattern='^(current|legacy-yahoo)$'),
):
    """[DB] History of Greeks snapshots. Oldest first for charting."""
    if dataset == 'legacy-yahoo':
        history = legacy_yahoo_history(ticker.upper(), n, from_ts, to_ts)
    else:
        history = greeks_db.get_snapshot_history(ticker.upper(), n=n, from_ts=from_ts, to_ts=to_ts)
    return {"ticker": ticker, "n": len(history), "history": history, 'dataset': dataset, 'provider': provider_status() if dataset=='current' else {'provider':'yahoo', 'feed':'legacy archive'}}


@app.get("/api/greeks/gex/timeseries")
def get_gex_timeseries(
    ticker: str = Query(default="SPY"),
    n:      int = Query(default=100, ge=1, le=1000),
):
    """[DB] GEX time series — total_net_gex, regime, gamma_flip over time."""
    series = greeks_db.get_gex_timeseries(ticker.upper(), n=n)
    return {"ticker": ticker, "n": len(series), "series": series}


@app.get("/api/greeks/expiry/history/{bucket}")
def get_expiry_history(
    bucket: int,
    ticker: str = Query(default="SPY"),
    n:      int = Query(default=50, ge=1, le=200),
):
    """[DB] Historical per-expiry inventory for one DTE bucket."""
    valid = [0, 1, 7, 14, 30]
    if bucket not in valid:
        raise HTTPException(status_code=400, detail=f"Bucket invalid. Valid: {valid}")
    history = greeks_db.get_expiry_history(ticker.upper(), dte_bucket=bucket, n=n)
    return {"ticker": ticker, "dte_bucket": bucket, "n": len(history), "history": history}


@app.get("/api/greeks/signals/log")
def get_signal_log(
    ticker:      str           = Query(default="SPY"),
    n:           int           = Query(default=50, ge=1, le=500),
    signal_type: Optional[str] = Query(default=None, description="Filter: gex_regime, vanna_signal, charm_signal, dai_bias, vex_signal"),
):
    """[DB] Log of all signal change events for ticker."""
    logs = greeks_db.get_signal_log(ticker.upper(), n=n, signal_type=signal_type)
    return {"ticker": ticker, "n": len(logs), "signals": logs}


@app.get("/api/greeks/backtest")
def get_backtest(
    ticker: str = Query(default="SPY"),
):
    """
    [DB] GEX regime signal accuracy backtest.
    Evaluates whether positive gamma → low vol, negative gamma → high vol.
    """
    evaluated = greeks_db.evaluate_signal_outcomes(ticker.upper())
    summary   = greeks_db.get_backtest_summary(ticker.upper())
    return {**summary, "newly_evaluated": evaluated}


@app.get("/api/greeks/db/stats")
def get_db_stats():
    """[DB] Greeks DB health check — row counts, file size, tickers."""
    return greeks_db.get_db_stats()


@app.delete("/api/greeks/db/cleanup")
def cleanup_db(
    ticker:    str = Query(default="SPY"),
    keep_days: int = Query(default=90, ge=7),
):
    """[DB] Hapus snapshots lama. Default: simpan 90 hari terakhir."""
    greeks_db.cleanup_old_snapshots(ticker.upper(), keep_days=keep_days)
    return {"status": "ok", "ticker": ticker, "kept_days": keep_days}



# ═══════════════════════════════════════════════
# ENDPOINT — EXPECTED MOVE VISUALIZER
# ═══════════════════════════════════════════════

@app.get("/api/greeks/expected-move")
def get_expected_move(
    ticker: str  = Query(default="SPY"),
    force:  bool = Query(default=False),
):
    """
    Expected Move — menghitung range pergerakan harga yang "diizinkan"
    oleh options market berdasarkan implied volatility.

    Formula:  EM = Spot × IV × √(calendar days / 365)

    Returns:
      - Standard period EMs (1D, 1W, 2W, 1M, 1Q)
      - Per-expiry EMs (dari ATM IV di setiap DTE bucket)
      - Overextension score (actual move vs 1D EM)
      - Upper/lower bounds (1σ = 68%, 2σ = 95%)
    """
    snap = _get_snapshot(ticker.upper(), force=force)
    spot = snap["spot"]

    # Use the dated previous close from the same Alpaca stock feed. A missing
    # comparison must remain unavailable rather than a fabricated zero move.
    provenance = snap.get('provenance') or {}
    prev_close = provenance.get('previous_close')
    prev_close = float(prev_close) if isinstance(prev_close, (int, float)) and math.isfinite(prev_close) and prev_close > 0 else None
    day_high, day_low = provenance.get('session_high'), provenance.get('session_low')
    if not all(isinstance(v, (int, float)) and math.isfinite(v) and v > 0 for v in (day_high, day_low)) or day_high < day_low:
        day_high = day_low = None
    actual_move = spot - prev_close if prev_close is not None else None
    actual_move_pct = actual_move / prev_close * 100 if actual_move is not None else None
    actual_range = day_high - day_low if day_high is not None else None
    actual_range_pct = actual_range / prev_close * 100 if actual_range is not None and prev_close is not None else None

    # ── 2. Extract ATM IV per expiry bucket ───────────────
    # We need annualized IV. Strike IV in the snapshot is already annualized (decimal).
    by_expiry_em = []
    atm_ivs = []  # collect for weighted average

    DTE_LABELS = {
        "0": "0DTE", "1": "1DTE", "7": "1W", "14": "2W", "30": "1M"
    }

    newest_quote = alpaca_timestamp(provenance.get('quote_newest'))
    spot_observed = alpaca_timestamp(provenance.get('spot_timestamp'))
    quote_spot_gap_minutes = round(abs((spot_observed - newest_quote).total_seconds()) / 60, 1) if spot_observed and newest_quote else None
    quote_age_minutes = round(max(0, (datetime.now(timezone.utc) - newest_quote).total_seconds()) / 60, 1) if newest_quote else None
    for bucket_key, inv in snap.get("by_expiry", {}).items():
        strikes = inv.get("strikes", [])
        if not strikes:
            continue

        dte_bucket = inv.get("dte_bucket", int(bucket_key))

        # Keep only near-ATM quotes with usable bid/ask and matching option
        # capture time. The IV surface has its own optional Raw comparison.
        def usable_quote(s):
            iv, bid, ask, strike = (s.get(k) for k in ('iv', 'quote_bid', 'quote_ask', 'strike'))
            if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (iv, bid, ask, strike)):
                return False
            if not (.01 <= iv <= 5 and bid > 0 and ask >= bid and abs(strike / spot - 1) <= .02):
                return False
            quote_at = alpaca_timestamp(s.get('quote_timestamp'))
            return newest_quote is not None and quote_at is not None and 0 <= (newest_quote - quote_at).total_seconds() <= 1800 and (ask - bid) / ((ask + bid) / 2) <= .30
        atm_candidates = [
            s for s in strikes
            if usable_quote(s) and s.get("option_type") == "call"
        ]
        if not atm_candidates:
            atm_candidates = [s for s in strikes if usable_quote(s)]
        if not atm_candidates:
            continue

        atm = min(atm_candidates, key=lambda s: (abs(s["strike"] - spot), s.get('dte', 999)))
        iv_ann = atm["iv"]  # annualized IV (decimal, e.g. 0.18 = 18%)
        actual_dte = atm.get("dte", dte_bucket)
        actual_dte = max(float(actual_dte), .5) if isinstance(actual_dte, (int, float)) else max(float(dte_bucket), .5)

        if iv_ann <= 0.01:
            continue

        em_1s = spot * iv_ann * (actual_dte / 365) ** 0.5
        em_2s = em_1s * 2

        label = DTE_LABELS.get(bucket_key, f"{dte_bucket}DTE")
        by_expiry_em.append({
            "bucket":       bucket_key,
            "label":        label,
            "dte":          actual_dte,
            "atm_strike":   atm["strike"],
            "atm_iv":       round(iv_ann * 100, 2),  # percentage
            "em_1sigma":    round(em_1s, 2),
            "em_2sigma":    round(em_2s, 2),
            "em_1sigma_pct": round((em_1s / spot) * 100, 3),
            "em_2sigma_pct": round((em_2s / spot) * 100, 3),
            "upper_1s":     round(spot + em_1s, 2),
            "lower_1s":     round(spot - em_1s, 2),
            "upper_2s":     round(spot + em_2s, 2),
            "lower_2s":     round(spot - em_2s, 2),
        })
        atm_ivs.append((actual_dte, iv_ann))

    by_expiry_em.sort(key=lambda x: x["dte"])

    # ── 3. Determine best annualized IV ───────────────────
    # Use shortest-term expiry IV as best proxy, or weighted blend
    annualized_iv = None
    if atm_ivs:
        # Weight by inverse DTE (short-term IV gets more weight)
        weights = [1.0 / max(d, 0.5) for d, _ in atm_ivs]
        total_w = sum(weights)
        annualized_iv = sum(iv * w for (_, iv), w in zip(atm_ivs, weights)) / total_w

    # ── 4. Standard period expected moves ─────────────────
    standard_periods = []
    for label, calendar_days in [
        ("1 Day", 1), ("1 Week", 7), ("2 Weeks", 14),
        ("1 Month", 30), ("1 Quarter", 90),
    ]:
        if annualized_iv is not None:
            em = spot * annualized_iv * (calendar_days / 365) ** 0.5
            standard_periods.append({
                "label":        label,
                "calendar_days": calendar_days,
                "iv_used":      round(annualized_iv * 100, 2),
                "em_1sigma":    round(em, 2),
                "em_2sigma":    round(em * 2, 2),
                "em_1sigma_pct": round((em / spot) * 100, 3),
                "em_2sigma_pct": round((em * 2 / spot) * 100, 3),
                "upper_1s":     round(spot + em, 2),
                "lower_1s":     round(spot - em, 2),
                "upper_2s":     round(spot + em * 2, 2),
                "lower_2s":     round(spot - em * 2, 2),
            })

    # ── 5. Overextension analysis ─────────────────────────
    # Compare actual move vs 1D expected move
    overextension = None
    overextension_regime = None
    em_1d = None
    if standard_periods:
        em_1d = standard_periods[0]["em_1sigma"]
        if em_1d > 0 and actual_move is not None:
            overextension = abs(actual_move) / em_1d
            if overextension >= 2.0:
                overextension_regime = "EXTREME"
            elif overextension >= 1.5:
                overextension_regime = "EXTENDED"
            elif overextension >= 1.0:
                overextension_regime = "AT_BOUNDARY"
            else:
                overextension_regime = "WITHIN_RANGE"

    # Range analysis (high-low vs EM)
    range_utilization = None
    if em_1d is not None and em_1d > 0 and actual_range is not None:
        range_utilization = actual_range / (em_1d * 2)  # vs full 2σ range

    return {
        "timestamp":            snap["timestamp"],
        "ticker":               snap["ticker"],
        "spot":                 spot,
        "prev_close":           round(prev_close, 2) if prev_close is not None else None,
        "previous_close_date": provenance.get('previous_close_date'),
        "day_high":             round(day_high, 3) if day_high is not None else None,
        "day_low":              round(day_low, 3) if day_low is not None else None,
        "actual_move":          round(actual_move, 2) if actual_move is not None else None,
        "actual_move_pct":      round(actual_move_pct, 3) if actual_move_pct is not None else None,
        "actual_range":         round(actual_range, 3) if actual_range is not None else None,
        "actual_range_pct":     round(actual_range_pct, 3) if actual_range_pct is not None else None,
        "price_basis":          'Alpaca '+str(provenance.get('stock_feed','unknown'))+' spot and dated previous daily close; daily range only when current session bar exists.',
        "iv_basis":             'Near-ATM Alpaca IV with spread <=30% of mid and option quote lag <=30m; calendar-day sqrt(T/365), 0DTE uses 0.5-day floor.',
        "quote_newest":         provenance.get('quote_newest'),
        "spot_timestamp":       provenance.get('spot_timestamp'),
        "quote_spot_gap_minutes": quote_spot_gap_minutes,
        "quote_age_minutes":    quote_age_minutes,
        "cache_stale":         bool((snap.get('cache') or {}).get('stale')),
        "annualized_iv":        round(annualized_iv * 100, 2) if annualized_iv is not None else None,
        "em_1d":                round(em_1d, 2) if em_1d is not None else None,
        "overextension":        round(overextension, 3) if overextension is not None else None,
        "overextension_regime": overextension_regime,
        "range_utilization":    round(range_utilization, 3) if range_utilization is not None else None,
        "standard_periods":     standard_periods,
        "by_expiry":            by_expiry_em,
    }


# ═══════════════════════════════════════════════
# ENDPOINT — GAMMA BOUNCE SCORE (GBS)
# ═══════════════════════════════════════════════

@app.get("/api/greeks/gbs")
def get_gamma_bounce_score(
    ticker: str  = Query(default="SPY"),
    force:  bool = Query(default=False),
):
    """
    Gamma Bounce Score (GBS) — mengukur seberapa kuat Market Maker
    akan melakukan hedging sehingga harga memantul dari suatu level.

    Komponen score (total 100 + penalty):
      - GEX Magnitude  (40 pts): semakin besar |GEX| di level = dinding lebih kuat
      - OI Density     (20 pts): semakin tebal OI = semakin banyak kontrak yang perlu di-hedge
      - Proximity      (25 pts): semakin dekat spot ke wall = hedging pressure lebih imminent
      - Vanna Boost    (15 pts): kalau GEX positif + VIX turun → vanna unwind = bullish tailwind
      - RVOL Penalty   (0–20 pts penalty): RVOL tinggi = momentum kuat, bisa tembus wall

    Score:
      80–100 → EXTREME — bounce hampir pasti, MM hedging sangat agresif
      60–79  → STRONG  — high probability bounce, dinding solid
      40–59  → MODERATE — ada resistensi tapi bisa ditembus dengan high RVOL
      20–39  → WEAK    — dinding tipis, momentum bisa breakout
      0–19   → MINIMAL — hampir tidak ada GEX support/resistance
    """
    snap = _get_snapshot(ticker.upper(), force=force)
    spot = snap["spot"]

    # ── 1a. Fetch VIX untuk Vanna Bonus ──────────────────
    vix_change = 0.0
    try:
        vix_hist = yf.download("^VIX", period="2d", interval="1d",
                               progress=False, auto_adjust=True)
        # yfinance bisa return MultiIndex columns, flatten dulu
        if hasattr(vix_hist.columns, 'levels'):
            vix_hist.columns = vix_hist.columns.get_level_values(0)
        if len(vix_hist) >= 2 and "Close" in vix_hist.columns:
            vix_today = float(vix_hist["Close"].iloc[-1])
            vix_prev  = float(vix_hist["Close"].iloc[-2])
            vix_change = vix_today - vix_prev
    except Exception:
        pass

    # ── 1b. Fetch RVOL (Relative Volume) ─────────────────
    # RVOL = volume hari ini / rata-rata volume 20 hari
    # RVOL > 1.5 = above-average activity = bisa tembus wall
    rvol = 1.0  # default netral
    rvol_regime = "NORMAL"
    today_volume = 0
    avg_volume_20 = 0
    try:
        _ticker_sym = ticker.upper()
        vol_hist = yf.download(_ticker_sym, period="25d", interval="1d",
                               progress=False, auto_adjust=True)
        # yfinance bisa return MultiIndex columns, flatten dulu
        if hasattr(vol_hist.columns, 'levels'):
            vol_hist.columns = vol_hist.columns.get_level_values(0)
        if len(vol_hist) >= 5 and "Volume" in vol_hist.columns:
            volumes = vol_hist["Volume"].dropna()
            today_volume = int(volumes.iloc[-1])
            avg_volume_20 = int(volumes.iloc[:-1].tail(20).mean()) if len(volumes) > 1 else 1
            if avg_volume_20 > 0:
                rvol = today_volume / avg_volume_20
                if rvol >= 2.0:
                    rvol_regime = "EXTREME_VOL"
                elif rvol >= 1.5:
                    rvol_regime = "HIGH"
                elif rvol >= 0.8:
                    rvol_regime = "NORMAL"
                else:
                    rvol_regime = "LOW"
    except Exception:
        pass

    # ── 2. Aggregate GEX + OI per strike (semua bucket) ──
    strike_map: dict[float, dict] = {}
    for bk, inv in snap.get("by_expiry", {}).items():
        for s in inv.get("strikes", []):
            k = s["strike"]
            if k not in strike_map:
                strike_map[k] = {
                    "strike": k,
                    "total_gex": 0.0,
                    "total_oi":  0,
                    "net_vanna": 0.0,
                    "net_charm": 0.0,
                    "option_type": s["option_type"],  # dominant
                }
            strike_map[k]["total_gex"] += s.get("gex_spotgamma", 0)
            strike_map[k]["total_oi"]  += s.get("oi", 0)
            strike_map[k]["net_vanna"] += s.get("vanna_exp", 0)
            strike_map[k]["net_charm"] += s.get("charm_exp", 0)

    # ── 3. Filter strikes ±15% dari spot ─────────────────
    nearby = [
        v for v in strike_map.values()
        if spot * 0.85 <= v["strike"] <= spot * 1.15
        and abs(v["total_gex"]) > 0.01  # filter noise
    ]

    if not nearby:
        return {
            "ticker": snap["ticker"], "spot": spot,
            "overall_score": 0, "regime": "MINIMAL",
            "vix_change": round(vix_change, 3),
            "walls": [], "message": "Tidak ada GEX levels signifikan di sekitar spot"
        }

    # Normalize: max |GEX| dan max OI untuk scoring
    max_abs_gex = max(abs(v["total_gex"]) for v in nearby) or 1
    max_oi      = max(v["total_oi"] for v in nearby) or 1

    walls = []
    for w in nearby:
        dist_pct = abs(spot - w["strike"]) / spot * 100  # % distance

        # Component 1: GEX Magnitude (0–40)
        gex_score = (abs(w["total_gex"]) / max_abs_gex) * 40

        # Component 2: OI Density (0–20)
        oi_score = min(w["total_oi"] / max_oi, 1.0) * 20

        # Component 3: Proximity (0–25) — full at <0.5%, zero at >5%
        prox_score = max(0.0, (5.0 - dist_pct) / 5.0) * 25

        # Component 4: Vanna Boost (0–15)
        # Positif GEX + VIX turun → dealer unwind call hedge → beli spot → support
        # Negatif GEX + VIX naik  → dealer beli put hedge → jual spot → wall lebih kuat
        vanna_bonus = 0.0
        if w["total_gex"] > 0 and vix_change < -0.3:
            vanna_bonus = 15.0  # bullish vanna tailwind
        elif w["total_gex"] < 0 and vix_change > 0.3:
            vanna_bonus = 10.0  # bearish vanna amplifier

        # Component 5: RVOL Penalty (0–20) — KONTRA-INDIKATOR
        # RVOL tinggi = momentum kuat = bisa tembus GEX wall
        rvol_penalty = 0.0
        if rvol >= 2.0:
            rvol_penalty = 20.0  # extreme volume, wall sangat rentan ditembus
        elif rvol >= 1.5:
            rvol_penalty = 12.0  # above-average, wall bisa ditembus
        elif rvol >= 1.2:
            rvol_penalty = 5.0   # sedikit di atas normal

        raw_score = gex_score + oi_score + prox_score + vanna_bonus - rvol_penalty
        score = round(max(0.0, min(100.0, raw_score)), 1)

        # Hedging behavior
        is_positive_gex = w["total_gex"] > 0
        if is_positive_gex:
            wall_type      = "CALL_WALL"
            behavior       = "MM JUAL saat harga naik → Resistance / Mean-Reversion"
            price_action   = "BOUNCE_DOWN"
        else:
            wall_type      = "PUT_WALL"
            behavior       = "MM BELI saat harga turun → Support / Floor"
            price_action   = "BOUNCE_UP"

        walls.append({
            "strike":        w["strike"],
            "dist_pct":      round(dist_pct, 2),
            "total_gex":     round(w["total_gex"], 4),
            "total_oi":      w["total_oi"],
            "net_vanna":     round(w["net_vanna"], 4),
            "wall_type":     wall_type,
            "behavior":      behavior,
            "price_action":  price_action,
            "score":         score,
            "components": {
                "gex_score":    round(gex_score, 1),
                "oi_score":     round(oi_score, 1),
                "prox_score":   round(prox_score, 1),
                "vanna_bonus":  round(vanna_bonus, 1),
                "rvol_penalty": round(rvol_penalty, 1),
            }
        })

    # Sort: nearest walls first, then by score
    walls.sort(key=lambda x: (x["dist_pct"], -x["score"]))

    # ── 4. Overall Hedging Pressure Score ─────────────────
    # Weighted average: closest 3 walls dengan bobot proximity
    top3 = walls[:3]
    if top3:
        weights = [max(0, 5 - w["dist_pct"]) + 0.1 for w in top3]
        total_w = sum(weights)
        overall = sum(w["score"] * wt for w, wt in zip(top3, weights)) / total_w
    else:
        overall = 0.0
    overall = round(min(100.0, overall), 1)

    if overall >= 80:
        regime = "EXTREME"
    elif overall >= 60:
        regime = "STRONG"
    elif overall >= 40:
        regime = "MODERATE"
    elif overall >= 20:
        regime = "WEAK"
    else:
        regime = "MINIMAL"

    # Nearest support + resistance
    above_walls = [w for w in walls if w["strike"] >= spot]
    below_walls = [w for w in walls if w["strike"] < spot]
    nearest_resistance = above_walls[0] if above_walls else None
    nearest_support    = below_walls[-1] if below_walls else None

    return {
        "timestamp":           snap["timestamp"],
        "ticker":              snap["ticker"],
        "spot":                spot,
        "total_net_gex":       snap["total_net_gex"],
        "gex_regime":          snap["gex_regime"],
        "overall_score":       overall,
        "regime":              regime,
        "vix_change":          round(vix_change, 3),
        "rvol":                round(rvol, 3),
        "rvol_regime":         rvol_regime,
        "today_volume":        today_volume,
        "avg_volume_20":       avg_volume_20,
        "total_net_vanna":     snap["total_net_vanna"],
        "total_net_charm":     snap["total_net_charm"],
        "nearest_resistance":  nearest_resistance,
        "nearest_support":     nearest_support,
        "walls":               walls[:25],  # top 25 nearest walls
    }


# ═══════════════════════════════════════════════
# UNUSUAL OPTIONS FLOW SCANNER
# ═══════════════════════════════════════════════

@app.get("/api/greeks/unusual-flow")
def get_unusual_flow(
    ticker: str = Query(default="SPY", description="Ticker to scan"),
    min_vol_oi_ratio: float = Query(default=1.5, description="Min Vol/OI ratio to flag"),
    min_volume: int = Query(default=100, description="Min option volume"),
    top_n: int = Query(default=30, description="Max number of unusual contracts to return"),
):
    """
    Unusual Options Flow Scanner.

    Scans all options strikes for a ticker and flags contracts where:
    - Volume/OI ratio is high (institutions opening new positions)
    - Deep OTM with unexpected volume (directional bets)
    - IV Rank spike (volatility expansion expected)

    Returns top_n most anomalous contracts sorted by Vol/OI ratio.
    """
    import math

    t = ticker.upper()
    if t in ('^GSPC', 'GSPC'):
        t = 'SPX'
    elif t in ('^NDX', 'NDQ'):
        t = 'NDX'
    elif t in ('^VIX',):
        t = 'VIX'
    snap = _get_snapshot(t)
    spot = snap.get("spot", 0)
    by_expiry = snap.get("by_expiry", {})

    flows = []

    for bucket_key, bucket in by_expiry.items():
        dte = bucket.get("dte_bucket", 0)
        strikes = bucket.get("strikes", [])
        for s in strikes:
            vol = s.get("volume") or 0
            oi  = s.get("oi", 0) or 0
            iv  = s.get("iv", 0) or 0
            strike = s.get("strike", 0)
            otype  = s.get("option_type", "").lower()

            if vol < min_volume or oi <= 0:
                continue

            ratio = vol / oi

            if ratio < min_vol_oi_ratio:
                continue

            # Moneyness: how far OTM is this?
            if spot > 0:
                if otype == "call":
                    moneyness_pct = round((strike - spot) / spot * 100, 2)
                else:
                    moneyness_pct = round((spot - strike) / spot * 100, 2)
            else:
                moneyness_pct = 0.0

            # OTM flag: more than 3% from spot
            is_otm = moneyness_pct > 3.0

            # Sentiment: call = bullish, put = bearish
            sentiment = "UNKNOWN"  # Aggregate volume does not reveal trade direction.

            # Signal score (higher = more unusual)
            score = ratio * math.log1p(vol)
            if is_otm:
                score *= 1.4  # boost OTM anomalies

            flows.append({
                "ticker":         t,
                "type":           otype.upper(),
                "strike":         strike,
                "expiry_dte":     int(s.get("dte", dte)),
                "volume":         int(vol),
                "open_interest":  int(oi),
                "vol_oi_ratio":   round(ratio, 2),
                "iv_pct":         round(iv * 100, 2),
                "moneyness_pct":  moneyness_pct,
                "is_otm":         is_otm,
                "sentiment":      sentiment,
                "score":          round(score, 2),
            })

    # Sort by score descending, return top_n
    flows.sort(key=lambda x: x["score"], reverse=True)

    return {
        "ticker":    t,
        "spot":      spot,
        "timestamp": snap.get("timestamp", ""),
        "count":     len(flows[:top_n]),
        "flows":     flows[:top_n],
        "provenance": snap.get("provenance", {}),
        "flow_basis": "Daily aggregate volume / dated OI; aggressor and opening/closing status unknown.",
    }


# ═══════════════════════════════════════════════
# RUN
# ═══════════════════════════════════════════════

from greeks_market_research import create_research_router
app.include_router(create_research_router(_get_snapshot))

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("greeks_api:app", host="0.0.0.0", port=8001, reload=True)


