"""Runtime-writable paths and in-memory SQLite helpers for read-only/stateless deploys."""
from __future__ import annotations

import os
from pathlib import Path
import sqlite3
import tempfile
import threading

_MEM_LOCK = threading.Lock()
_MEM_KEEPERS: dict[str, sqlite3.Connection] = {}


def use_in_memory_db() -> bool:
    flag = os.environ.get("HYDRA_NO_DB", "").strip().lower()
    if flag in {"1", "true", "yes"}:
        return True
    if flag in {"0", "false", "no"}:
        return False
    return bool(os.environ.get("VERCEL", "").strip())


def connect_shared_memory(name: str, *, row_factory=None) -> sqlite3.Connection:
    uri = f"file:hydra_{name}?mode=memory&cache=shared"
    with _MEM_LOCK:
        if name not in _MEM_KEEPERS:
            _MEM_KEEPERS[name] = sqlite3.connect(uri, uri=True, check_same_thread=False)
    conn = sqlite3.connect(uri, uri=True, check_same_thread=False, timeout=30)
    if row_factory is not None:
        conn.row_factory = row_factory
    return conn


def writable_data_dir(default_base: Path) -> Path:
    override = os.environ.get("HYDRA_DATA_DIR", "").strip()
    if override:
        target = Path(override)
    elif os.environ.get("VERCEL", "").strip():
        target = Path(tempfile.gettempdir()) / "hydra_data"
    else:
        target = default_base
    try:
        target.mkdir(parents=True, exist_ok=True)
        return target
    except OSError:
        fallback = Path(tempfile.gettempdir()) / "hydra_data"
        fallback.mkdir(parents=True, exist_ok=True)
        return fallback
