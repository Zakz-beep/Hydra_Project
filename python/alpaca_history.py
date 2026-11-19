"""Alpaca historical contract prices, separate from dated-OI/Greeks archives."""
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Literal
import hashlib
import json
import sqlite3
import time
import exchange_calendars as xcals
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, model_validator
from alpaca_options import AlpacaOptionsProvider, OptionsDataError, DATA_URL, NY, finite, timestamp, provider_status
from options_workspace import contract_symbol
from runtime_paths import connect_shared_memory, use_in_memory_db, writable_data_dir

router = APIRouter(prefix='/api/greeks/alpaca-history', tags=['Alpaca historical prices'])
DB_PATH = writable_data_dir(Path(__file__).resolve().parent / 'data') / 'alpaca_price_history.db'
_DEFAULT_DB_PATH = DB_PATH
VERSION = 'alpaca-trade-bars-v1'
LIMITS = {'1Min': 7, '5Min': 31, '15Min': 62, '1Hour': 180, '1Day': 730}
EARLIEST = date(2024, 2, 1)


def latest_date():
    return (datetime.now(timezone.utc) - timedelta(minutes=16)).astimezone(NY).date() - timedelta(days=1)


def identity(symbol):
    symbol = contract_symbol(symbol)
    return {'symbol': symbol, 'ticker': symbol[:-15], 'expiry': datetime.strptime(symbol[-15:-9], '%y%m%d').date().isoformat(),
            'side': 'call' if symbol[-9] == 'C' else 'put', 'strike': int(symbol[-8:]) / 1000}


class HistoryQuery(BaseModel):
    ticker: str = Field(pattern=r'^[A-Z][A-Z0-9.]{0,5}$')
    symbols: list[str] = Field(min_length=1, max_length=4)
    start: date
    end: date
    interval: Literal['1Min', '5Min', '15Min', '1Hour', '1Day'] = '1Day'
    underlying: bool = True
    stock_feed: Literal['iex', 'sip'] = 'iex'
    refresh: bool = False

    @model_validator(mode='after')
    def validate_query(self):
        validate_window(self)
        try:
            self.symbols = sorted(set(contract_symbol(s) for s in self.symbols))
            if any(identity(s)['ticker'] != self.ticker for s in self.symbols):
                raise ValueError('Every contract must have the selected underlying root.')
        except OptionsDataError as exc:
            raise ValueError(str(exc)) from None
        return self

    def scope(self):
        return {**self.model_dump(mode='json', exclude={'refresh'}), 'version': VERSION}


def validate_window(req):
    if not EARLIEST <= req.start <= req.end <= latest_date():
        raise ValueError('Use completed New York dates from 2024-02-01 through the latest allowed date.')
    if (req.end - req.start).days + 1 > LIMITS[req.interval]:
        raise ValueError(f'{req.interval} supports at most {LIMITS[req.interval]} calendar days per request.')


class UnderlyingQuery(BaseModel):
    ticker: str = Field(pattern=r'^[A-Z][A-Z0-9.\-]{0,9}$')
    start: date
    end: date
    interval: Literal['1Min', '5Min', '15Min', '1Hour'] = '5Min'
    stock_feed: Literal['iex', 'sip'] = 'iex'
    refresh: bool = False

    @model_validator(mode='after')
    def validate_query(self):
        validate_window(self)
        return self

    def scope(self):
        return {**self.model_dump(mode='json', exclude={'refresh'}), 'version': VERSION,
                'kind': 'underlying', 'session': 'regular', 'aggregation_version': 1}


def bounds(req):
    start = datetime.combine(req.start, datetime.min.time(), NY).astimezone(timezone.utc)
    end = datetime.combine(req.end + timedelta(days=1), datetime.min.time(), NY).astimezone(timezone.utc)
    return start, end


def pages(provider, base, path, params, field, deadline, maximum=40000):
    result, seen, count = [], set(), 0
    params = dict(params)
    for _ in range(30):
        body = provider._get(base, path, params, deadline)
        data = body.get(field)
        if field == 'bars':
            if not isinstance(data, dict) or any(not isinstance(v, list) for v in data.values()):
                raise OptionsDataError('Alpaca returned an invalid historical bars envelope.')
            count += sum(len(v) for v in data.values())
        else:
            if not isinstance(data, list): raise OptionsDataError('Alpaca returned invalid contract metadata.')
            count += len(data)
        if count > maximum: raise OptionsDataError('History safety limit exceeded. Narrow the date/strike range.', 422)
        result.append(data)
        token = body.get('next_page_token')
        if not token: return result
        if not isinstance(token, str) or token in seen: raise OptionsDataError('Repeated/invalid pagination token; incomplete history rejected.')
        seen.add(token); params['page_token'] = token
    raise OptionsDataError('Pagination limit reached; incomplete history rejected.')


def bars_for(pages_data, symbol, start, end, expiry=None):
    result, rejected, duplicates = {}, 0, 0
    for page in pages_data:
        for item in page.get(symbol, []):
            if not isinstance(item, dict): rejected += 1; continue
            stamp = timestamp(item.get('t'))
            nums = [finite(item.get(k)) for k in ('o', 'h', 'l', 'c', 'v')]
            if not stamp or not start <= stamp < end or any(n is None for n in nums): rejected += 1; continue
            if expiry and stamp.astimezone(NY).date().isoformat() > expiry: rejected += 1; continue
            o, h, l, c, v = nums
            if min(o, h, l, c) <= 0 or v < 0 or h < max(o, l, c) or l > min(o, h, c): rejected += 1; continue
            t = int(stamp.timestamp())
            row = dict(time=t, open=o, high=h, low=l, close=c, volume=v, vwap=finite(item.get('vw')), trades=finite(item.get('n')))
            if row['vwap'] is not None and row['vwap'] <= 0: row['vwap'] = None
            if row['trades'] is not None and (row['trades'] < 0 or not row['trades'].is_integer()): row['trades'] = None
            if t in result:
                duplicates += 1
                if result[t] != row: raise OptionsDataError('Conflicting duplicate bars; refresh or narrow the request.')
            result[t] = row
    return sorted(result.values(), key=lambda b: b['time']), {'rejected_rows': rejected, 'duplicate_rows': duplicates}


@lru_cache(maxsize=8)
def calendar(year):
    return xcals.get_calendar('XNYS', start=f'{year-1}-01-01', end=f'{year+3}-12-31')


def coverage(bars, req, expiry=None):
    cal = calendar(req.start.year)
    days = [s.date().isoformat() for s in cal.sessions_in_range(str(req.start), str(req.end))]
    observed = {datetime.fromtimestamp(b['time'], NY).date().isoformat() for b in bars}
    eligible = [d for d in days if expiry is None or d <= expiry]
    return {'reference_sessions': len(eligible), 'sessions_with_bars': sum(d in observed for d in eligible),
            'sessions_without_bars': [d for d in eligible if d not in observed],
            'after_expiry_sessions': [d for d in days if expiry is not None and d > expiry],
            'basis': 'XNYS reference dates through expiry. No bar can mean no eligible trades, not yet listed, or provider coverage; it is not zero volume.'}


def database():
    if DB_PATH == _DEFAULT_DB_PATH and use_in_memory_db():
        conn = connect_shared_memory('alpaca_history')
    else:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(DB_PATH, timeout=20)
    conn.execute('''CREATE TABLE IF NOT EXISTS price_cache (
        cache_key TEXT PRIMARY KEY, ticker TEXT NOT NULL, captured TEXT NOT NULL, parameters TEXT NOT NULL, body TEXT NOT NULL)''')
    return conn


def cache_key(req):
    return hashlib.sha256(json.dumps(req.scope(), sort_keys=True).encode()).hexdigest()


def cached(req):
    with closing(database()) as conn:
        row = conn.execute('SELECT body FROM price_cache WHERE cache_key=?', (cache_key(req),)).fetchone()
    return {**json.loads(row[0]), 'cache_hit': True} if row else None


def save_cache(req, result):
    with closing(database()) as conn, conn:
        conn.execute('INSERT OR REPLACE INTO price_cache VALUES (?,?,?,?,?)', (cache_key(req), req.ticker, result['captured_at'], json.dumps(req.scope()), json.dumps(result, allow_nan=False)))


def stock_bars(provider, req, params, start, end, deadline):
    raw = pages(provider, DATA_URL, '/v2/stocks/bars',
                {**params, 'symbols': req.ticker, 'feed': req.stock_feed, 'adjustment': 'raw', 'asof': '-'}, 'bars', deadline)
    return bars_for(raw, req.ticker, start, end)


def underlying_prices(req, provider=None):
    if not req.refresh:
        record = cached(req)
        if record: return record
    provider = provider or AlpacaOptionsProvider()
    start, end = bounds(req)
    native = '5Min' if req.interval == '1Hour' else req.interval
    bars, quality = stock_bars(provider, req, {'timeframe': native, 'start': start.isoformat(),
        'end': (end-timedelta(microseconds=1)).isoformat(), 'limit': 10000, 'sort': 'asc'}, start, end, time.monotonic()+75)
    cal = calendar(req.start.year)
    sessions = [{'date': str(s.date()), 'previous_session': str(cal.previous_session(s).date()),
                 'open_at': int(cal.session_open(s).timestamp()), 'close_at': int(cal.session_close(s).timestamp())}
                for s in cal.sessions_in_range(str(req.start), str(req.end))]
    session_map = {s['date']: s for s in sessions}
    regular = []
    seconds = {'1Min': 60, '5Min': 300, '15Min': 900}[native]
    outside = 0
    for bar in bars:
        day = datetime.fromtimestamp(bar['time'], NY).date().isoformat()
        session = session_map.get(day)
        if session and session['open_at'] <= bar['time'] < session['close_at']:
            if (bar['time']-session['open_at']) % seconds:
                quality['rejected_rows'] += 1
            else:
                regular.append({**bar, 'date': day})
        else: outside += 1
    quality['outside_regular_session'] = outside
    if req.interval == '1Hour':
        groups = {}
        for bar in regular:
            session = session_map[bar['date']]
            bucket = session['open_at'] + (bar['time']-session['open_at'])//3600*3600
            groups.setdefault(bucket, []).append(bar)
        hourly = []
        for stamp, rows in groups.items():
            session = session_map[rows[0]['date']]
            expected = set(range(stamp, min(stamp+3600, session['close_at']), 300))
            volume = sum(b['volume'] for b in rows)
            hourly.append({'time': stamp, 'date': rows[0]['date'], 'open': rows[0]['open'],
                'high': max(b['high'] for b in rows), 'low': min(b['low'] for b in rows),
                'close': rows[-1]['close'], 'volume': volume,
                'vwap': sum(b['vwap']*b['volume'] for b in rows)/volume if volume and all(b['vwap'] is not None for b in rows) else None,
                'trades': sum(b['trades'] for b in rows) if all(b['trades'] is not None for b in rows) else None,
                'partial': {b['time'] for b in rows} != expected})
        regular = hourly
    result = {'provider': 'alpaca', 'version': VERSION, 'parameters': req.scope(), 'symbol': req.ticker,
        'feed': req.stock_feed, 'bars': regular, 'quality': quality, 'coverage': coverage(regular, req),
        'session_calendar': sessions, 'native_interval': native,
        'captured_at': datetime.now(timezone.utc).isoformat(), 'cache_hit': False, 'warnings': [],
        'basis': 'Alpaca raw underlying trade bars; regular XNYS sessions only. IEX is one exchange. Missing bars are not filled; hourly bars aggregate observed 5-minute bars from session open. This replaceable cache is not a vintage archive.'}
    try: save_cache(req, result)
    except sqlite3.Error: result['warnings'].append('Prices loaded, but the local cache could not be saved.')
    return result


def historical_prices(req, provider=None):
    if not req.refresh:
        record = cached(req)
        if record: return record
    provider = provider or AlpacaOptionsProvider()
    start, end = bounds(req)
    deadline = time.monotonic() + 75
    params = {'symbols': ','.join(req.symbols), 'timeframe': req.interval, 'start': start.isoformat(),
              'end': (end - timedelta(microseconds=1)).isoformat(), 'limit': 10000, 'sort': 'asc'}
    raw = pages(provider, DATA_URL, '/v1beta1/options/bars', params, 'bars', deadline)
    series, warnings = [], []
    for symbol in req.symbols:
        contract = identity(symbol)
        bars, quality = bars_for(raw, symbol, start, end, contract['expiry'])
        series.append({**contract, 'bars': bars, 'quality': quality, 'coverage': coverage(bars, req, contract['expiry'])})
    underlying = None
    if req.underlying:
        try:
            bars, quality = stock_bars(provider, req, params, start, end, deadline)
            underlying = {'symbol': req.ticker, 'feed': req.stock_feed, 'bars': bars, 'quality': quality, 'coverage': coverage(bars, req)}
        except OptionsDataError as exc:
            warnings.append('Underlying history unavailable: ' + str(exc))
    result = {'provider': 'alpaca', 'version': VERSION, 'parameters': req.scope(), 'series': series, 'underlying': underlying,
              'captured_at': datetime.now(timezone.utc).isoformat(), 'cache_hit': False, 'warnings': warnings,
              'capabilities': {'historical_option_bars': True, 'historical_oi': False, 'historical_greeks': False, 'historical_gex': False},
              'basis': ['Alpaca historical option trade aggregates. This endpoint has no indicative/OPRA feed selector. No current snapshot data is joined.',
                        'Completed New York dates only, through a delayed cutoff; absent bars are not filled. Volume is reported contracts, not quote size or aggressor direction.',
                        'Underlying uses the selected stock feed with raw prices and no symbol remapping. IEX covers one exchange; bars may have different trading timestamps/sessions.',
                        'Contract symbols are selected retrospectively; discovery metadata is current. Listing dates and historical chain completeness are not inferred.',
                        'Prices may contain later provider revisions. Local retrieval cache is not a certified vintage archive. Refresh explicitly replaces this query cache.',
                        'No historical IV/OI/Greeks, GEX reconstruction, fill prices or options strategy backtest is implied.']}
    if not warnings:
        try: save_cache(req, result)
        except sqlite3.Error: result['warnings'].append('History loaded, but the local cache could not be saved.')
    return result


@router.get('/status')
def status(ticker: str = Query('SPY', pattern=r'^[A-Z][A-Z0-9.\-]{0,9}$')):
    with closing(database()) as conn:
        records = conn.execute("SELECT captured,parameters FROM price_cache WHERE ticker=? AND json_extract(parameters,'$.kind') IS NULL ORDER BY captured DESC LIMIT 20", (ticker,)).fetchall()
    return {**provider_status(), 'earliest_date': str(EARLIEST), 'latest_date': str(latest_date()), 'limits': LIMITS,
            'cached_queries': [{'captured_at': t, 'parameters': json.loads(p)} for t, p in records]}


@router.post('/prices')
def get_prices(req: HistoryQuery):
    try: return historical_prices(req)
    except OptionsDataError as exc: raise HTTPException(exc.status, str(exc)) from None


@router.post('/underlying')
def get_underlying(req: UnderlyingQuery):
    try: return underlying_prices(req)
    except OptionsDataError as exc: raise HTTPException(exc.status, str(exc)) from None


@router.get('/contracts')
def discover(ticker: str = Query('SPY', pattern=r'^[A-Z][A-Z0-9.]{0,5}$'), expiry: date = Query(...), side: Literal['all', 'call', 'put'] = 'all',
             strike_min: float | None = Query(None, gt=0, allow_inf_nan=False), strike_max: float | None = Query(None, gt=0, allow_inf_nan=False)):
    if expiry < EARLIEST or strike_min is not None and strike_max is not None and strike_min > strike_max:
        raise HTTPException(422, 'Use an expiry from February 2024 and an ordered positive strike range.')
    provider = None
    try:
        provider = AlpacaOptionsProvider()
        params = {'underlying_symbols': ticker, 'root_symbol': ticker, 'expiration_date': str(expiry), 'limit': 10000}
        if side != 'all': params['type'] = side
        if strike_min is not None: params['strike_price_gte'] = strike_min
        if strike_max is not None: params['strike_price_lte'] = strike_max
        contracts, excluded = {}, 0
        deadline = time.monotonic() + 60
        for state in ('active', 'inactive'):
            for page in pages(provider, provider.trading_url, '/v2/options/contracts', {**params, 'status': state}, 'option_contracts', deadline, maximum=20000):
                for row in page:
                    try: contract = identity(row['symbol'])
                    except (OptionsDataError, KeyError, TypeError): excluded += 1; continue
                    if (contract['ticker'] != ticker or contract['expiry'] != str(expiry) or row.get('root_symbol') != ticker
                        or finite(row.get('size')) != 100 or finite(row.get('strike_price')) != contract['strike']
                        or row.get('expiration_date') != str(expiry) or row.get('type') != contract['side']
                        or side != 'all' and contract['side'] != side
                        or strike_min is not None and contract['strike'] < strike_min
                        or strike_max is not None and contract['strike'] > strike_max):
                        excluded += 1; continue
                    contracts[contract['symbol']] = {**contract, 'status': str(row.get('status', state))[:20]}
        return {'ticker': ticker, 'expiry': str(expiry), 'contracts': sorted(contracts.values(), key=lambda c: (c['strike'], c['side'])), 'excluded': excluded,
                'captured_at': datetime.now(timezone.utc).isoformat(), 'basis': 'Current catalog queried for active and inactive contracts; standard 100-share roots only. This is retrospective discovery, not a historical OI/chain snapshot.'}
    except OptionsDataError as exc: raise HTTPException(exc.status, str(exc)) from None
