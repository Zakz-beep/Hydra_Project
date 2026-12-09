"""Unified FastAPI ASGI entrypoint for Vercel Python Services."""
from __future__ import annotations

from contextlib import asynccontextmanager
import os
from pathlib import Path
import sys

PYTHON_DIR = Path(__file__).resolve().parent
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import insider_sync
from greeks_api import app as greeks_app
from correlaction.api import app as dcc_app
from beta_api import app as beta_app
from insider_api import app as insider_app
from sure_api import app as sure_app

_SKIP_PATHS = {"/", "/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    insider_sync.recover()
    yield


app = FastAPI(
    title="Hydra Quant Backend API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "service": "hydra-backend",
        "modules": ["greeks", "correlation", "beta", "insider", "sure"],
        "vercel": bool(os.environ.get("VERCEL")),
    }


for _sub_app in (greeks_app, dcc_app, beta_app, insider_app, sure_app):
    for _route in _sub_app.router.routes:
        if getattr(_route, "path", None) in _SKIP_PATHS:
            continue
        app.router.routes.append(_route)

