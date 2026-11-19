"""Observed Chart Studio model levels and a separate, source-scoped profile archive."""
import json
import math
import os
import re
import sqlite3
import time
from contextlib import closing
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
from greeks_chart_data import epoch_seconds
from greeks_levels import inventory_rows, scoped_levels
from runtime_paths import connect_shared_memory, use_in_memory_db, writable_data_dir

VERSION = 'bsm-call-positive-put-negative-v1'
DB_PATH = str(writable_data_dir(Path(__file__).resolve().parent / 'data') / 'options_map.db')
_DEFAULT_DB_PATH = DB_PATH


def validate_scope(scope):
    if scope in ('all', '0dte'):
        return scope
    try:
        if datetime.strptime(scope, '%Y-%m-%d').strftime('%Y-%m-%d') == scope:
            return scope
    except ValueError:
        pass
    raise ValueError('Scope must be all, 0dte, or an exact YYYY-MM-DD expiry.')


def model_capture(snapshot, scope='all'):
    validate_scope(scope)
    provenance = snapshot.get('provenance', {})
    if snapshot.get('data_source') != 'live' or provenance.get('provider') != 'alpaca' or provenance.get('feed') not in ('indicative', 'opra'):
        raise ValueError('Options Map requires a provider-backed Alpaca snapshot; synthetic/legacy data is excluded.')
    captured = epoch_seconds(snapshot.get('timestamp'))
    spot = snapshot.get('spot')
    if captured is None or not math.isfinite(captured) or captured > time.time() + 60 or not isinstance(spot, (int, float)) or not math.isfinite(spot) or spot <= 0:
        raise ValueError('Invalid snapshot timestamp or spot.')
    rows = inventory_rows(snapshot)
    available = sorted({r['expiry'] for r in rows})
    today = datetime.fromtimestamp(captured, ZoneInfo('America/New_York')).date().isoformat()
    selected = available if scope == 'all' else ([today] if scope == '0dte' and today in available else [] if scope == '0dte' else [scope])
    levels = scoped_levels(snapshot, selected)
    rows = [r for r in rows if r['expiry'] in selected]
    profile = [{k: p[k] for k in ('strike', 'call', 'put', 'net')} for p in levels['profile']]
    gross = sum(abs(p['call']) + abs(p['put']) for p in profile) if rows else None
    net = sum(p['net'] for p in profile) if rows else None
    strongest = max(profile, key=lambda p: abs(p['call']) + abs(p['put'])) if gross else None
    reference = min(selected) if rows else None
    reference_rows = [r for r in rows if r['expiry'] == reference]
    sides = {side: {r['strike']: r for r in reference_rows if r['option_type'] == side and math.isfinite(r.get('iv', float('nan'))) and r['iv'] > 0} for side in ('call', 'put')}
    common = set(sides['call']) & set(sides['put'])
    atm = min(common, key=lambda k: (abs(k - spot), k)) if common else None
    paired_iv = (sides['call'][atm]['iv'] + sides['put'][atm]['iv']) / 2 * 100 if atm is not None else None
    deltas = {}
    for side in ('call', 'put'):
        candidates = [r for r in sides[side].values() if isinstance(r.get('delta'), (int, float)) and abs(abs(r['delta']) - .25) <= .15]
        deltas[side] = min(candidates, key=lambda r: (abs(abs(r['delta']) - .25), r['strike'])) if candidates else None
    skew = (deltas['put']['iv'] - deltas['call']['iv']) * 100 if all(deltas.values()) else None
    call_oi = sum(r['oi'] for r in rows if r['option_type'] == 'call')
    put_oi = sum(r['oi'] for r in rows if r['option_type'] == 'put')
    gex_0dte = sum(abs(r['gex_spotgamma']) * 1e7 for r in rows if r['expiry'] == today)
    walls = [levels[k] for k in ('call_wall', 'put_wall') if levels[k] is not None]
    result = {**levels, 'profile': profile, 'spot': spot, 'scope': scope, 'capture_time': captured,
              'available_expiries': available, 'key_gamma': strongest['strike'] if strongest else None,
              'source': f"alpaca:{provenance['feed']}:{provenance.get('stock_feed', 'unknown')}:{VERSION}",
              'provenance': provenance, 'cache': snapshot.get('cache', {}),
              'metrics': {'net_gex': net, 'gross_gex': gross, 'net_gross_ratio': net / gross if gross else None,
                          'zero_dte_share_pct': 100 * gex_0dte / gross if gross else None,
                          'pcr_oi': put_oi / call_oi if call_oi else None,
                          'atm_iv_pct': paired_iv, 'atm_strike': atm, 'reference_expiry': reference,
                          'skew_25d_pp': skew, 'nearest_wall_pct': min(abs(k - spot) / spot * 100 for k in walls) if walls else None}}
    json.dumps(result, allow_nan=False)
    return result


class OptionsMapArchive:
    def __init__(self, path=DB_PATH):
        self.path = path

    def connect(self):
        if self.path == _DEFAULT_DB_PATH and use_in_memory_db():
            connection = connect_shared_memory('options_map')
        else:
            os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
            connection = sqlite3.connect(self.path, timeout=15)
            connection.execute('PRAGMA journal_mode=WAL')
        connection.execute('''CREATE TABLE IF NOT EXISTS profiles (
            ticker TEXT NOT NULL, source TEXT NOT NULL, scope TEXT NOT NULL,
            timestamp TEXT NOT NULL, capture_time REAL NOT NULL, recorded_at REAL NOT NULL,
            payload TEXT NOT NULL, PRIMARY KEY(ticker,source,scope,timestamp))''')
        connection.execute('CREATE INDEX IF NOT EXISTS profiles_lookup ON profiles(ticker,source,scope,capture_time)')
        return connection

    def save(self, capture):
        if capture.get('cache', {}).get('stale'):
            return False
        with closing(self.connect()) as connection, connection:
            result = connection.execute('INSERT OR IGNORE INTO profiles VALUES (?,?,?,?,?,?,?)',
                (capture['ticker'], capture['source'], capture['scope'], capture['timestamp'], capture['capture_time'], time.time(), json.dumps(capture, allow_nan=False)))
            connection.execute('DELETE FROM profiles WHERE capture_time < ?', (time.time() - 180 * 86400,))
            return result.rowcount == 1

    def history(self, ticker, source, scope='all', days=5, limit=240, before=None):
        validate_scope(scope)
        if not re.fullmatch(r'[A-Z][A-Z0-9.-]{0,19}', ticker):
            raise ValueError('Invalid US equity symbol.')
        cutoff = min(time.time(), before) if before is not None else time.time()
        with closing(self.connect()) as connection:
            rows = connection.execute('''SELECT payload,recorded_at FROM profiles WHERE ticker=? AND source=? AND scope=?
                AND capture_time BETWEEN ? AND ? AND recorded_at<=? ORDER BY capture_time DESC LIMIT ?''',
                (ticker, source, scope, cutoff - max(1, min(days, 180)) * 86400, cutoff, cutoff, max(1, min(limit, 500)))).fetchall()
        return [{**json.loads(payload), 'recorded_at': recorded} for payload, recorded in reversed(rows)]


archive = OptionsMapArchive()
