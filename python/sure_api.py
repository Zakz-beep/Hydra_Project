"""SPX Unified Regime Engine (SURE) FastAPI router, mounted in vercel_app.py."""
from __future__ import annotations

import threading
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from spx_sure_engine import build_sure_dashboard_payload

app = FastAPI(title="SPX SURE Regime API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_RUN_LOCK = threading.Lock()


@app.get("/api/sure/health")
def sure_health():
    return {"status": "ok", "module": "sure"}


@app.get("/api/sure/dashboard")
def sure_dashboard(
    range_str: Literal["2y", "3y", "5y", "10y"] = Query("5y", alias="range"),
    source: Literal["live", "local"] = Query("live"),
    warmup: int = Query(60, ge=30, le=120),
    step: int = Query(63, ge=21, le=126),
    blend: float = Query(0.70, ge=0.0, le=1.0),
    tc_bps: float = Query(2.0, ge=0.0, le=25.0),
    purge: bool = Query(False),
    lag_us10y: bool = Query(False),
    exec_delay: bool = Query(False),
    force_refresh: bool = Query(False),
):
    with _RUN_LOCK:
        try:
            return build_sure_dashboard_payload(
                source=source,
                range_str=range_str,
                warmup=warmup,
                step=step,
                blend=blend,
                tc_bps=tc_bps,
                purge=purge,
                lag_us10y=lag_us10y,
                exec_delay=exec_delay,
                force_refresh=force_refresh,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"SURE engine error: {exc}") from exc
