"""Isolated SQLite archive, staging, and filtered insider queries."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime, timezone
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sqlite3
from runtime_paths import connect_shared_memory, use_in_memory_db, writable_data_dir

DB_PATH = writable_data_dir(Path(__file__).resolve().parent / 'data') / 'insider' / 'insider.db'
_DEFAULT_DB_PATH = DB_PATH
COLUMNS = ('id', 'row_hash', 'payload', 'accession', 'form_type', 'ticker', 'issuer_cik', 'issuer_name',
           'insider_cik', 'insider_name', 'director', 'officer', 'ten_pct', 'filed_at', 'transacted_at',
           'code', 'direction', 'ownership', 'derivative', 'shares', 'price', 'notional',
           'retrieved_at', 'source_url', 'eligible', 'exclusions')


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def connect(path: Path | None = None):
    location = path or DB_PATH
    in_memory = path is None and DB_PATH == _DEFAULT_DB_PATH and use_in_memory_db()
    if in_memory:
        db = connect_shared_memory('insider', row_factory=sqlite3.Row)
    else:
        location.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(location, timeout=30)
        db.row_factory = sqlite3.Row
    db.execute('PRAGMA busy_timeout=30000')
    if not in_memory:
        db.execute('PRAGMA journal_mode=WAL')
    try:
        setup(db)
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def setup(db: sqlite3.Connection):
    db.executescript('''
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY, row_hash TEXT NOT NULL, payload TEXT NOT NULL,
      accession TEXT NOT NULL, form_type TEXT NOT NULL, ticker TEXT, issuer_cik TEXT NOT NULL,
      issuer_name TEXT NOT NULL, insider_cik TEXT NOT NULL, insider_name TEXT NOT NULL,
      director INTEGER NOT NULL, officer INTEGER NOT NULL, ten_pct INTEGER NOT NULL,
      filed_at TEXT NOT NULL, transacted_at TEXT, code TEXT, direction TEXT,
      ownership TEXT NOT NULL, derivative INTEGER NOT NULL, shares TEXT, price TEXT, notional TEXT,
      retrieved_at TEXT NOT NULL, source_url TEXT NOT NULL, eligible INTEGER NOT NULL, exclusions TEXT NOT NULL,
      first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS insider_ticker_date ON transactions(ticker, filed_at DESC, id);
    CREATE INDEX IF NOT EXISTS insider_issuer_date ON transactions(issuer_cik, transacted_at DESC, id);
    CREATE INDEX IF NOT EXISTS insider_person_date ON transactions(insider_cik, filed_at DESC, id);
    CREATE INDEX IF NOT EXISTS insider_accession ON transactions(accession);
    CREATE TABLE IF NOT EXISTS revisions (id TEXT NOT NULL, row_hash TEXT NOT NULL, payload TEXT NOT NULL,
      retrieved_at TEXT NOT NULL, observed_at TEXT NOT NULL, source_url TEXT NOT NULL,
      PRIMARY KEY (id, row_hash));
    CREATE TABLE IF NOT EXISTS captures (id INTEGER PRIMARY KEY, job_id TEXT NOT NULL, name TEXT NOT NULL,
      url TEXT NOT NULL, body_hash TEXT NOT NULL, bytes INTEGER NOT NULL, captured_at TEXT NOT NULL,
      rows INTEGER NOT NULL, invalid_rows INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, mode TEXT NOT NULL, status TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, revision TEXT,
      manifest_at TEXT, last_ingested_at TEXT, expected_files INTEGER NOT NULL DEFAULT 0,
      completed_files INTEGER NOT NULL DEFAULT 0, rows INTEGER NOT NULL DEFAULT 0,
      invalid_rows INTEGER NOT NULL DEFAULT 0, detail TEXT, cancel_requested INTEGER NOT NULL DEFAULT 0,
      request_json TEXT);
    CREATE TABLE IF NOT EXISTS stage (job_id TEXT NOT NULL, id TEXT NOT NULL, row_hash TEXT NOT NULL,
      payload TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(job_id,id));
    CREATE TABLE IF NOT EXISTS quarantine (job_id TEXT NOT NULL, file TEXT NOT NULL,
      row_index INTEGER NOT NULL, reason TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    ''')
    if 'request_json' not in {row[1] for row in db.execute('PRAGMA table_info(jobs)')}:
        db.execute('ALTER TABLE jobs ADD COLUMN request_json TEXT')


def metadata(db):
    return {r['key']: r['value'] for r in db.execute('SELECT key,value FROM meta')}


def stage_row(db, job_id: str, record: dict):
    old = db.execute('SELECT record FROM stage WHERE job_id=? AND id=?', (job_id, record['id'])).fetchone()
    if old:
        previous = json.loads(old['record'])
        if previous['row_hash'] == record['row_hash']:
            return
        if previous['retrieved_at'] >= record['retrieved_at']:
            if previous['retrieved_at'] == record['retrieved_at']:
                db.execute('INSERT INTO quarantine VALUES (?,?,?,?,?)', (job_id, 'revision', 0, 'same_timestamp_conflict', record['payload']))
            return
    db.execute('INSERT OR REPLACE INTO stage VALUES (?,?,?,?,?)',
               (job_id, record['id'], record['row_hash'], record['payload'], json.dumps(record)))


def activate(db, job_id: str, revision: str, manifest_at: str, last_ingested_at: str | None):
    timestamp = now()
    for staged in db.execute('SELECT record FROM stage WHERE job_id=?', (job_id,)):
        record = json.loads(staged['record'])
        old = db.execute('SELECT row_hash,retrieved_at,first_seen_at,payload FROM transactions WHERE id=?', (record['id'],)).fetchone()
        db.execute('INSERT OR IGNORE INTO revisions VALUES (?,?,?,?,?,?)',
                   (record['id'], record['row_hash'], record['payload'], record['retrieved_at'], timestamp, record['source_url']))
        if old and old['row_hash'] == record['row_hash']:
            continue
        if old:
            db.execute('INSERT OR IGNORE INTO revisions VALUES (?,?,?,?,?,?)',
                       (record['id'], old['row_hash'], old['payload'], old['retrieved_at'], timestamp, json.loads(old['payload'])['provenance']['sourceUrl']))
            if old['retrieved_at'] >= record['retrieved_at']:
                if old['retrieved_at'] == record['retrieved_at']:
                    db.execute('INSERT INTO quarantine VALUES (?,?,?,?,?)', (job_id, 'revision', 0, 'same_timestamp_conflict', record['payload']))
                continue
        values = [record[key] for key in COLUMNS] + [old['first_seen_at'] if old else timestamp, timestamp]
        db.execute(f"INSERT OR REPLACE INTO transactions ({','.join(COLUMNS)},first_seen_at,last_seen_at) VALUES ({','.join('?' for _ in values)})", values)
    captures = {}
    for row in db.execute("SELECT c.name,c.body_hash FROM captures c JOIN jobs j ON j.id=c.job_id WHERE j.status='succeeded' OR j.id=? ORDER BY c.id", (job_id,)):
        captures[row['name']] = row['body_hash']
    active_hash = hashlib.sha256()
    for row in db.execute('SELECT id,row_hash FROM transactions ORDER BY id'):
        active_hash.update(json.dumps([row['id'], row['row_hash']], separators=(',', ':')).encode())
    for name, body_hash in sorted(captures.items()):
        active_hash.update(json.dumps([name, body_hash], separators=(',', ':')).encode())
    for key, value in {'revision': active_hash.hexdigest(), 'source_revision': revision, 'manifest_at': manifest_at, 'last_ingested_at': last_ingested_at or '', 'activated_at': timestamp}.items():
        db.execute('INSERT OR REPLACE INTO meta VALUES (?,?)', (key, value))
    db.execute('DELETE FROM stage WHERE job_id=?', (job_id,))
    db.execute('UPDATE jobs SET status=?,updated_at=? WHERE id=?', ('succeeded', timestamp, job_id))


def filters_sql(params: dict) -> tuple[str, list]:
    clauses, values = [], []
    if params.get('scope', 'ticker') == 'ticker':
        clauses.append('ticker=?'); values.append(params['ticker'].upper())
    basis = 'filed_at' if params.get('dateBasis', 'filed') == 'filed' else 'transacted_at'
    for key, op in (('from', '>='), ('to', '<=')):
        if params.get(key):
            clauses.append(f'{basis}{op}?'); values.append(params[key])
    if params.get('codes'):
        codes = params['codes'].split(',')
        clauses.append(f"code IN ({','.join('?' for _ in codes)})"); values.extend(codes)
    if params.get('role') in ('director', 'officer', 'ten_pct'):
        clauses.append(f"{params['role']}=1")
    if params.get('ownership') in ('direct', 'indirect'):
        clauses.append('ownership=?'); values.append(params['ownership'])
    if params.get('derivative') in ('true', 'false'):
        clauses.append('derivative=?'); values.append(int(params['derivative'] == 'true'))
    if params.get('quality') == 'eligible':
        clauses.append('eligible=1')
    if params.get('minValue'):
        clauses.append('CAST(notional AS REAL)>=?'); values.append(float(params['minValue']))
    return (' WHERE ' + ' AND '.join(clauses)) if clauses else '', values


def filtered(db, params: dict, limit: int | None = None, offset: int = 0):
    where, values = filters_sql(params)
    date_col = 'filed_at' if params.get('dateBasis', 'filed') == 'filed' else 'transacted_at'
    sort = params.get('sort', 'date_desc')
    order = {'date_desc': f'{date_col} DESC,id DESC', 'date_asc': f'{date_col} ASC,id ASC',
             'value_desc': 'CAST(notional AS REAL) DESC,id DESC'}[sort]
    sql = f'SELECT * FROM transactions{where} ORDER BY {order}'
    if limit is not None:
        sql += ' LIMIT ? OFFSET ?'; values.extend((limit, offset))
    return db.execute(sql, values)


def summary(rows: list[dict], basis: str = 'filed') -> dict:
    purchases, sales, buyers, sellers = [], [], set(), set()
    dates, lags = {}, []
    for row in rows:
        if not row['eligible']:
            continue
        if row['code'] == 'P':
            purchases.append(row)
            if row['insider_cik']:
                buyers.add(row['insider_cik'])
        elif row['code'] == 'S':
            sales.append(row)
            if row['insider_cik']:
                sellers.add(row['insider_cik'])
        key = row['filed_at'] if basis == 'filed' else row['transacted_at']
        if key:
            bucket = dates.setdefault(key, {'date': key, 'purchases': 0, 'sales': 0})
            bucket['purchases' if row['code'] == 'P' else 'sales'] += 1
        if row['transacted_at']:
            lags.append((date.fromisoformat(row['filed_at']) - date.fromisoformat(row['transacted_at'])).days)
    valued = [row for row in purchases + sales if row['notional'] is not None]
    buy_value = sum((Decimal(row['notional']) for row in purchases if row['notional'] is not None), Decimal(0))
    sell_value = sum((Decimal(row['notional']) for row in sales if row['notional'] is not None), Decimal(0))
    return {'purchases': len(purchases), 'sales': len(sales), 'uniqueBuyers': len(buyers),
            'uniqueSellers': len(sellers), 'purchaseValue': str(buy_value) if any(row['notional'] is not None for row in purchases) else None,
            'saleValue': str(sell_value) if any(row['notional'] is not None for row in sales) else None,
            'netValue': str(buy_value - sell_value) if valued else None,
            'valueCoverage': {'valued': len(valued), 'total': len(purchases) + len(sales)},
            'filingLag': {'count': len(lags), 'averageDays': round(sum(lags) / len(lags), 1) if lags else None},
            'timeline': sorted(dates.values(), key=lambda item: item['date'])}


def public_row(row) -> dict:
    record = dict(row)
    record.pop('payload', None)
    record['exclusions'] = json.loads(record['exclusions'])
    record['eligible'] = bool(record['eligible'])
    return record
