"""Local, explicit-sync insider research API on port 8017."""
from __future__ import annotations

import csv
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from decimal import Decimal
import io
import json
import re

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import insider_db as data
import insider_sync as sync

@asynccontextmanager
async def lifespan(_app: FastAPI):
    sync.recover()
    yield


app = FastAPI(title='VRP Insider Activity', version='1.0', lifespan=lifespan)


class SyncRequest(BaseModel):
    mode: str = 'bootstrap'
    years: list[int] = Field(default_factory=list, max_length=15)
    archiveYears: list[int] = Field(default_factory=list, max_length=15)
    resumeJobId: str | None = None


def validated(request: Request) -> dict:
    p = dict(request.query_params)
    if p.get('scope', 'ticker') not in ('ticker', 'all'):
        raise HTTPException(422, 'Invalid scope')
    if p.get('scope', 'ticker') == 'ticker' and not re.fullmatch(r'[A-Za-z0-9.^=-]{1,40}', p.get('ticker', '')):
        raise HTTPException(422, 'Valid ticker required')
    if p.get('dateBasis', 'filed') not in ('filed', 'transacted') or p.get('sort', 'date_desc') not in ('date_desc', 'date_asc', 'value_desc'):
        raise HTTPException(422, 'Invalid date basis or sort')
    for key in ('from', 'to'):
        if key in p:
            try:
                p[key] = date.fromisoformat(p[key]).isoformat()
            except ValueError as exc:
                raise HTTPException(422, f'Invalid {key} date') from exc
    if p.get('from') and p.get('to') and p['from'] > p['to']:
        raise HTTPException(422, 'from must not exceed to')
    if p.get('codes') and not re.fullmatch(r'[A-Z](,[A-Z])*', p['codes']):
        raise HTTPException(422, 'Invalid codes')
    if p.get('role', 'all') not in ('all', 'director', 'officer', 'ten_pct') or p.get('ownership', 'all') not in ('all', 'direct', 'indirect'):
        raise HTTPException(422, 'Invalid role or ownership')
    if p.get('derivative', 'all') not in ('all', 'true', 'false') or p.get('quality', 'all') not in ('all', 'eligible'):
        raise HTTPException(422, 'Invalid derivative or quality')
    if p.get('minValue'):
        try:
            value = Decimal(p['minValue'])
            if not value.is_finite() or value < 0:
                raise ValueError()
        except Exception as exc:
            raise HTTPException(422, 'Invalid minimum value') from exc
    if 'revision' in p:
        with data.connect() as db:
            current = data.metadata(db).get('revision')
        if p['revision'] != current:
            raise HTTPException(409, 'Data revision changed; reload the results')
    return p


def context(db, p):
    meta = data.metadata(db)
    ingest = meta.get('last_ingested_at') or None
    age = None
    if ingest:
        try:
            age = round((datetime.now(timezone.utc) - datetime.fromisoformat(ingest.replace('Z', '+00:00'))).total_seconds() / 3600, 1)
        except ValueError:
            pass
    return {'dataRevision': meta.get('revision'), 'filters': p, 'freshness': {
        'manifestAt': meta.get('manifest_at'), 'lastIngestedAt': ingest, 'activatedAt': meta.get('activated_at'),
        'ingestAgeHours': age, 'stale': age is None or age > 72}}


@app.get('/api/insider/status')
def status():
    with data.connect() as db:
        job = db.execute('SELECT * FROM jobs ORDER BY created_at DESC LIMIT 1').fetchone()
        total = db.execute('SELECT count(*) AS n FROM transactions').fetchone()['n']
        invalid = db.execute('SELECT count(*) AS n FROM quarantine').fetchone()['n']
        captures = db.execute('SELECT count(*) AS n FROM captures').fetchone()['n']
        dates = db.execute('SELECT min(filed_at) AS first_file, max(filed_at) AS last_file, min(transacted_at) AS first_trade, max(transacted_at) AS last_trade FROM transactions').fetchone()
        files = [row['name'] for row in db.execute("SELECT DISTINCT c.name FROM captures c JOIN jobs j ON j.id=c.job_id WHERE j.status='succeeded' ORDER BY c.name")]
        return {**context(db, {}), 'rows': total, 'quarantined': invalid, 'captures': captures,
                'latestJob': dict(job) if job else None, 'hasData': bool(total),
                'coverage': {'firstFiledAt': dates['first_file'], 'lastFiledAt': dates['last_file'],
                             'firstTransactedAt': dates['first_trade'], 'lastTransactedAt': dates['last_trade'],
                             'files': files, 'archiveYears': [name.removeprefix('archive-') for name in files if name.startswith('archive-')]}}


@app.post('/api/insider/sync', status_code=202)
def start_sync(body: SyncRequest):
    try:
        return {'jobId': sync.start(body.mode, body.years, body.archiveYears, body.resumeJobId)}
    except RuntimeError as exc:
        raise HTTPException(409, {'activeJobId': str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get('/api/insider/sync/{job_id}')
def get_sync(job_id: str):
    result = sync.job(job_id)
    if not result:
        raise HTTPException(404, 'Job not found')
    return result


@app.post('/api/insider/sync/{job_id}/cancel')
def cancel_sync(job_id: str):
    if not sync.job(job_id):
        raise HTTPException(404, 'Job not found')
    return {'cancelRequested': sync.cancel(job_id)}


@app.get('/api/insider/transactions')
def transactions(request: Request, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0, le=2_000_000)):
    p = validated(request)
    with data.connect() as db:
        where, values = data.filters_sql(p)
        total = db.execute(f'SELECT count(*) AS n FROM transactions{where}', values).fetchone()['n']
        rows = [data.public_row(row) for row in data.filtered(db, p, limit, offset)]
        return {**context(db, p), 'rows': rows, 'total': total, 'limit': limit, 'offset': offset}


@app.get('/api/insider/transactions/{record_id}')
def transaction(record_id: str):
    with data.connect() as db:
        row = db.execute('SELECT * FROM transactions WHERE id=?', (record_id,)).fetchone()
        if not row:
            raise HTTPException(404, 'Transaction not found')
        revisions = db.execute('SELECT row_hash,retrieved_at,observed_at,source_url FROM revisions WHERE id=? ORDER BY retrieved_at DESC', (record_id,)).fetchall()
        return {**context(db, {}), 'record': data.public_row(row), 'payload': json.loads(row['payload']),
                'revisions': [dict(item) for item in revisions]}


@app.get('/api/insider/summary')
def summary(request: Request):
    p = validated(request)
    with data.connect() as db:
        rows = [dict(row) for row in data.filtered(db, p)]
        return {**context(db, p), 'total': len(rows), **data.summary(rows, p.get('dateBasis', 'filed'))}


@app.get('/api/insider/timeline')
def timeline(request: Request):
    result = summary(request)
    return {key: result[key] for key in ('dataRevision', 'filters', 'freshness', 'timeline')}


@app.get('/api/insider/issuers')
def issuers(request: Request):
    p = validated(request)
    with data.connect() as db:
        rows = [dict(row) for row in data.filtered(db, p)]
        groups = {}
        for row in rows:
            key = row['issuer_cik']
            group = groups.setdefault(key, {'issuerCik': key, 'ticker': row['ticker'], 'issuerName': row['issuer_name'], 'purchases': 0,
                                            'purchaseValue': Decimal(0), 'valued': 0, 'buyers': set()})
            if row['eligible'] and row['code'] == 'P':
                group['purchases'] += 1
                group['buyers'].add(row['insider_cik'])
                if row['notional'] is not None:
                    group['purchaseValue'] += Decimal(row['notional']); group['valued'] += 1
        result = [{**{k: v for k, v in group.items() if k != 'buyers'}, 'purchaseValue': str(group['purchaseValue']) if group['valued'] else None,
                   'uniqueBuyers': len(group['buyers'])} for group in groups.values()]
        result.sort(key=lambda item: (-Decimal(item['purchaseValue'] or 0), -item['uniqueBuyers'], item['issuerCik']))
        return {**context(db, p), 'rankingBasis': 'reported purchase value', 'issuers': result[:50]}


CSV_COLUMNS = ('id', 'accession', 'form_type', 'ticker', 'issuer_cik', 'issuer_name', 'insider_cik', 'insider_name',
               'filed_at', 'transacted_at', 'code', 'direction', 'ownership', 'derivative', 'shares', 'price',
               'notional', 'eligible', 'source_url')


def csv_cell(value, force_text=False):
    text = '' if value is None else str(value)
    return "'" + text if text and (force_text or text[:1] in ('=', '+', '-', '@', '\t', '\r')) else text


@app.get('/api/insider/export.csv')
def export_csv(request: Request):
    p = validated(request)
    with data.connect() as db:
        where, values = data.filters_sql(p)
        count = db.execute(f'SELECT count(*) AS n FROM transactions{where}', values).fetchone()['n']
        revision = data.metadata(db).get('revision')
    if count > 100_000:
        raise HTTPException(413, 'Export exceeds 100,000 rows; narrow filters')

    def chunks():
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(('data_revision', revision or ''))
        writer.writerow(CSV_COLUMNS)
        yield output.getvalue(); output.seek(0); output.truncate()
        with data.connect() as db:
            for row in data.filtered(db, p):
                writer.writerow([csv_cell(row[key], key in ('id', 'accession', 'ticker', 'issuer_cik', 'insider_cik', 'filed_at', 'transacted_at')) for key in CSV_COLUMNS])
                yield output.getvalue()
                output.seek(0); output.truncate()

    return StreamingResponse(chunks(), media_type='text/csv; charset=utf-8',
                             headers={'Content-Disposition': 'attachment; filename="insider-activity.csv"', 'Cache-Control': 'no-store'})
