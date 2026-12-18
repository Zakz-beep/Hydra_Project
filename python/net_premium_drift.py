"""Intraday Net Premium Drift aggregator powered by Alpaca option & underlying bars.

All directional bar signs use close-vs-open / close-vs-prev-close price progression on
5Min/15Min Alpaca bars; aggregate bars do not contain OPRA bid/ask aggressor flags.
"""
from __future__ import annotations

from datetime import datetime, time as dt_time, timedelta, timezone
import threading
import time
from typing import Literal

from alpaca_options import (
    AlpacaOptionsProvider,
    DATA_URL,
    NY,
    OptionsDataError,
    finite,
    timestamp as parse_ts,
)

Timeframe = Literal["5Min", "15Min"]

_DRIFT_CACHE: dict[tuple[str, str, str], tuple[float, dict]] = {}
_DRIFT_LOCK = threading.Lock()
_DRIFT_TTL_SECONDS = 90.0

_NY_OPEN = dt_time(9, 30)
_NY_CLOSE = dt_time(16, 0)


def _coerce_session_date(snapshot: dict) -> datetime.date:
    prov = snapshot.get("provenance") or {}
    for candidate in (
        prov.get("volume_date"),
        prov.get("quote_newest"),
        snapshot.get("timestamp"),
    ):
        if not candidate or not isinstance(candidate, str):
            continue
        if len(candidate) == 10 and "-" in candidate:
            try:
                return datetime.strptime(candidate, "%Y-%m-%d").date()
            except ValueError:
                pass
        parsed = parse_ts(candidate)
        if parsed is not None:
            return parsed.astimezone(NY).date()
    return datetime.now(NY).date()


def select_top_drift_contracts(
    snapshot: dict,
    expiry: str = "all",
    max_contracts: int = 100,
) -> tuple[list[dict], float]:
    """Select up to `max_contracts` balanced top Call & Put symbols by dollar volume.

    Falls back to OI notional ranking when daily volume is missing on snapshot capture.
    Returns `(selected_contracts, volume_coverage_pct)`.
    """
    dedup: dict[str, dict] = {}
    for bucket in (snapshot.get("by_expiry") or {}).values():
        for row in bucket.get("strikes") or []:
            sym = row.get("contract_symbol")
            side = str(row.get("option_type") or "").lower()
            if not sym or side not in ("call", "put"):
                continue
            if expiry != "all" and row.get("expiry") != expiry:
                continue
            prev = dedup.get(sym)
            row_vol = finite(row.get("volume")) or 0.0
            prev_vol = finite(prev.get("volume")) or 0.0 if prev else -1.0
            if prev is None or row_vol > prev_vol:
                dedup[sym] = row

    calls: list[tuple[float, dict]] = []
    puts: list[tuple[float, dict]] = []
    total_vol_notional = 0.0

    for row in dedup.values():
        mid = finite(row.get("mid_price")) or 0.0
        vol = finite(row.get("volume"))
        oi = finite(row.get("oi")) or 0.0
        vol_notional = (vol * mid * 100.0) if (vol is not None and vol > 0 and mid > 0) else 0.0
        total_vol_notional += vol_notional
        score = vol_notional if vol_notional > 0 else (oi * max(mid, 0.01) * 100.0)
        if str(row.get("option_type")).lower() == "call":
            calls.append((score, row))
        else:
            puts.append((score, row))

    calls.sort(key=lambda item: item[0], reverse=True)
    puts.sort(key=lambda item: item[0], reverse=True)

    half = max(1, max_contracts // 2)
    picked_calls = calls[:half]
    picked_puts = puts[:half]

    # Top up remaining budget from whichever side still has contracts if one side is sparse
    remaining = max_contracts - (len(picked_calls) + len(picked_puts))
    if remaining > 0:
        extra_calls = calls[half : half + remaining]
        picked_calls.extend(extra_calls)
        remaining -= len(extra_calls)
        if remaining > 0:
            picked_puts.extend(puts[half : half + remaining])

    selected_items = picked_calls + picked_puts
    selected_vol_notional = 0.0
    selected_rows: list[dict] = []
    for _, row in selected_items:
        mid = finite(row.get("mid_price")) or 0.0
        vol = finite(row.get("volume"))
        if vol is not None and vol > 0 and mid > 0:
            selected_vol_notional += vol * mid * 100.0
        selected_rows.append(row)

    coverage_pct = (
        round((selected_vol_notional / total_vol_notional) * 100.0, 2)
        if total_vol_notional > 0
        else 0.0
    )
    return selected_rows, coverage_pct


def aggregate_intraday_drift_series(
    stock_bars: list[dict],
    option_bars: dict[str, list[dict]],
    symbol_side_map: dict[str, str],
    multiplier: float = 1.0,
) -> list[dict]:
    """Build chronological NY regular-session Net Premium Drift bars.

    Each bar carries both unsigned raw Call vs Put dollar flow and cumulative
    bar-direction classified drift (close > open, or close > prev_close fallback).
    """
    stock_by_ts: dict[int, float] = {}
    for item in stock_bars or []:
        stamp = parse_ts(item.get("t"))
        close_px = finite(item.get("c"))
        if stamp is None or close_px is None or close_px <= 0:
            continue
        ny_dt = stamp.astimezone(NY)
        if not (_NY_OPEN <= ny_dt.time() < _NY_CLOSE):
            continue
        stock_by_ts[int(stamp.timestamp())] = round(close_px * multiplier, 4)

    bucket_flows: dict[int, dict[str, float]] = {}
    for sym, bars in (option_bars or {}).items():
        side = symbol_side_map.get(sym)
        if side not in ("call", "put"):
            continue
        # Sort chronologically per contract to evaluate prev_c cleanly
        valid_bars: list[tuple[int, float, float, float, float]] = []
        for b in bars or []:
            stamp = parse_ts(b.get("t"))
            o = finite(b.get("o"))
            c = finite(b.get("c"))
            v = finite(b.get("v"))
            vw = finite(b.get("vw"))
            if stamp is None or o is None or c is None or v is None or c <= 0 or v <= 0:
                continue
            ny_dt = stamp.astimezone(NY)
            if not (_NY_OPEN <= ny_dt.time() < _NY_CLOSE):
                continue
            px = vw if (vw is not None and vw > 0) else c
            valid_bars.append((int(stamp.timestamp()), o, c, px, v))

        valid_bars.sort(key=lambda row: row[0])
        prev_c: float | None = None

        for ts_sec, o, c, px, v in valid_bars:
            bar_prem = v * px * 100.0 * multiplier
            if c > o:
                dir_sign = 1.0
            elif c < o:
                dir_sign = -1.0
            elif prev_c is not None and c > prev_c:
                dir_sign = 1.0
            elif prev_c is not None and c < prev_c:
                dir_sign = -1.0
            else:
                dir_sign = 0.0
            prev_c = c

            bucket = bucket_flows.setdefault(
                ts_sec,
                {
                    "bar_call_premium": 0.0,
                    "bar_put_premium": 0.0,
                    "signed_call_flow": 0.0,
                    "signed_put_flow": 0.0,
                    "bar_volume": 0.0,
                },
            )
            bucket["bar_volume"] += v
            if side == "call":
                bucket["bar_call_premium"] += bar_prem
                bucket["signed_call_flow"] += dir_sign * bar_prem
            else:
                bucket["bar_put_premium"] += bar_prem
                bucket["signed_put_flow"] += dir_sign * bar_prem

    all_ts = sorted(set(bucket_flows.keys()) | set(stock_by_ts.keys()))
    if not all_ts:
        return []

    net_call_drift = 0.0
    net_put_drift = 0.0
    raw_call_put_drift = 0.0
    last_spot: float | None = None
    series: list[dict] = []

    for ts_sec in all_ts:
        if ts_sec in stock_by_ts:
            last_spot = stock_by_ts[ts_sec]
        flow = bucket_flows.get(ts_sec)
        bar_call = flow["bar_call_premium"] if flow else 0.0
        bar_put = flow["bar_put_premium"] if flow else 0.0
        signed_call = flow["signed_call_flow"] if flow else 0.0
        signed_put = flow["signed_put_flow"] if flow else 0.0
        bar_vol = flow["bar_volume"] if flow else 0.0

        net_call_drift += signed_call
        net_put_drift += signed_put
        raw_call_put_drift += bar_call - bar_put

        ny_dt = datetime.fromtimestamp(ts_sec, tz=NY)
        series.append(
            {
                "timestamp": datetime.fromtimestamp(ts_sec, tz=timezone.utc).isoformat(),
                "time_label": ny_dt.strftime("%H:%M"),
                "spot": last_spot,
                "bar_call_premium": round(bar_call, 2),
                "bar_put_premium": round(bar_put, 2),
                "bar_volume": int(round(bar_vol)),
                "net_call_drift": round(net_call_drift, 2),
                "net_put_drift": round(net_put_drift, 2),
                "net_directional_drift": round(net_call_drift - net_put_drift, 2),
                "raw_call_put_drift": round(raw_call_put_drift, 2),
            }
        )

    return series


def compute_net_premium_drift(
    snapshot: dict,
    provider: AlpacaOptionsProvider | None = None,
    timeframe: Timeframe = "5Min",
    expiry: str = "all",
    max_contracts: int = 100,
    refresh: bool = False,
) -> dict:
    """Fetch 5Min/15Min Alpaca intraday bars for top active option contracts & underlying."""
    if timeframe not in ("5Min", "15Min"):
        raise OptionsDataError("Unsupported timeframe. Use 5Min or 15Min.", 422)

    ticker = str(snapshot.get("ticker") or "SPY").upper().strip()
    prov = snapshot.get("provenance") or {}
    if snapshot.get("data_source") != "live" or prov.get("provider") != "alpaca":
        return {
            "ticker": ticker,
            "available": False,
            "timeframe": timeframe,
            "expiry": expiry,
            "session_date": None,
            "tracked_calls": 0,
            "tracked_puts": 0,
            "coverage_pct": 0.0,
            "series": [],
            "reason": "Intraday Net Premium Drift requires a live Alpaca snapshot.",
            "basis_note": "No synthetic intraday bars are substituted.",
        }

    cache_key = (ticker, timeframe, expiry)
    now_mono = time.monotonic()
    if not refresh:
        with _DRIFT_LOCK:
            cached = _DRIFT_CACHE.get(cache_key)
            if cached and (now_mono - cached[0]) < _DRIFT_TTL_SECONDS:
                return cached[1]

    selected_rows, coverage_pct = select_top_drift_contracts(
        snapshot, expiry=expiry, max_contracts=max_contracts
    )
    if not selected_rows:
        return {
            "ticker": ticker,
            "available": False,
            "timeframe": timeframe,
            "expiry": expiry,
            "session_date": None,
            "tracked_calls": 0,
            "tracked_puts": 0,
            "coverage_pct": 0.0,
            "series": [],
            "reason": "No eligible contracts found for the selected expiry filter.",
            "basis_note": "Widen expiry filter to all contracts.",
        }

    session_date = _coerce_session_date(snapshot)
    now_utc = datetime.now(timezone.utc)
    start_dt = datetime.combine(session_date, _NY_OPEN, tzinfo=NY).astimezone(timezone.utc)
    close_dt = datetime.combine(session_date, _NY_CLOSE, tzinfo=NY).astimezone(timezone.utc)
    cutoff_dt = now_utc - timedelta(minutes=16)
    end_dt = min(close_dt, cutoff_dt)

    if end_dt <= start_dt:
        return {
            "ticker": ticker,
            "available": False,
            "timeframe": timeframe,
            "expiry": expiry,
            "session_date": session_date.isoformat(),
            "tracked_calls": sum(1 for r in selected_rows if str(r.get("option_type")).lower() == "call"),
            "tracked_puts": sum(1 for r in selected_rows if str(r.get("option_type")).lower() == "put"),
            "coverage_pct": coverage_pct,
            "series": [],
            "reason": "Intraday bars will populate once the session is >= 16 minutes past NY open (Alpaca indicative cutoff).",
            "basis_note": "Respects Alpaca 15-minute historical bar cutoff.",
        }

    provider = provider or AlpacaOptionsProvider()
    deadline = time.monotonic() + 30.0
    fetch_symbol = str(prov.get("proxy_symbol") or ticker).upper()
    multiplier = float(prov.get("proxy_multiplier") or 1.0)

    symbol_side_map = {
        r["contract_symbol"]: str(r["option_type"]).lower()
        for r in selected_rows
        if r.get("contract_symbol")
    }
    symbols = list(symbol_side_map.keys())

    # 1. Fetch underlying bars
    stock_pages = provider._pages(
        DATA_URL,
        "/v2/stocks/bars",
        {
            "symbols": fetch_symbol,
            "timeframe": timeframe,
            "start": start_dt.isoformat(),
            "end": end_dt.isoformat(),
            "feed": provider.stock_feed,
            "limit": 10000,
        },
        "bars",
        deadline,
    )
    stock_bars: list[dict] = []
    for page in stock_pages:
        if isinstance(page, dict):
            stock_bars.extend(page.get(fetch_symbol) or [])

    # 2. Fetch option bars (up to 100 symbols in one batched call)
    option_bars: dict[str, list[dict]] = {}
    for start_idx in range(0, len(symbols), 100):
        chunk = symbols[start_idx : start_idx + 100]
        opt_pages = provider._pages(
            DATA_URL,
            "/v1beta1/options/bars",
            {
                "symbols": ",".join(chunk),
                "timeframe": timeframe,
                "start": start_dt.isoformat(),
                "end": end_dt.isoformat(),
                "limit": 10000,
            },
            "bars",
            deadline,
        )
        for page in opt_pages:
            if isinstance(page, dict):
                for sym, sym_bars in page.items():
                    if isinstance(sym_bars, list):
                        option_bars.setdefault(sym, []).extend(sym_bars)

    series = aggregate_intraday_drift_series(
        stock_bars=stock_bars,
        option_bars=option_bars,
        symbol_side_map=symbol_side_map,
        multiplier=multiplier,
    )

    tracked_calls = sum(1 for side in symbol_side_map.values() if side == "call")
    tracked_puts = sum(1 for side in symbol_side_map.values() if side == "put")
    payload = {
        "ticker": ticker,
        "available": len(series) > 0,
        "timeframe": timeframe,
        "expiry": expiry,
        "session_date": session_date.isoformat(),
        "tracked_calls": tracked_calls,
        "tracked_puts": tracked_puts,
        "coverage_pct": coverage_pct,
        "series": series,
        "reason": None if series else "No eligible regular-session intraday bars returned by Alpaca.",
        "basis_note": (
            f"Top {len(symbols)} active contracts ({coverage_pct:.1f}% of chain notional, {timeframe} Alpaca bars). "
            "Directional drift uses bar close-vs-open/prev-close price heuristic (not tick-level OPRA bid/ask aggressor)."
        ),
    }

    with _DRIFT_LOCK:
        _DRIFT_CACHE[cache_key] = (time.monotonic(), payload)
    return payload
