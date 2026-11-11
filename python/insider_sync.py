"""Explicit, resumable file-level import jobs for the public insider dump."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import shutil
import threading
import time
import uuid
from urllib.error import HTTPError, URLError

import insider_db as dbm
import insider_model as model
import insider_provider as provider

RAW_DIR = dbm.DB_PATH.parent / 'raw'
WORKERS: dict[str, threading.Thread] = {}
GUARD = threading.Lock()


def recover():
    with dbm.connect() as db:
        db.execute("UPDATE jobs SET status='interrupted', updated_at=? WHERE status IN ('checking','fetching','validating','committing')", (dbm.now(),))


def start(mode: str, years: list[int], archive_years: list[int], resume_job_id: str | None = None) -> str:
    if mode not in ('bootstrap', 'incremental', 'reconcile') or len(years) > 15 or len(archive_years) > 15:
        raise ValueError('unsupported sync scope')
    if any(year < 1980 or year > date.today().year + 1 for year in years + archive_years):
        raise ValueError('unsupported year')
    with GUARD, dbm.connect() as db:
        active = db.execute("SELECT id FROM jobs WHERE status IN ('checking','fetching','validating','committing') LIMIT 1").fetchone()
        if active:
            raise RuntimeError(active['id'])
        stamp = dbm.now()
        if resume_job_id:
            previous = db.execute('SELECT * FROM jobs WHERE id=?', (resume_job_id,)).fetchone()
            if not previous or previous['status'] not in ('failed', 'cancelled', 'interrupted') or not previous['request_json']:
                raise ValueError('Job is not resumable')
            latest = db.execute('SELECT id FROM jobs ORDER BY created_at DESC LIMIT 1').fetchone()
            if not latest or latest['id'] != resume_job_id:
                raise ValueError('Only the latest job can be resumed')
            saved = json.loads(previous['request_json'])
            mode, years, archive_years = saved['mode'], saved['years'], saved['archiveYears']
            job_id = resume_job_id
            db.execute("UPDATE jobs SET status='checking',updated_at=?,cancel_requested=0,detail=NULL WHERE id=?", (stamp, job_id))
        else:
            job_id = uuid.uuid4().hex
            request = json.dumps({'mode': mode, 'years': years, 'archiveYears': archive_years})
            db.execute('INSERT INTO jobs (id,mode,status,created_at,updated_at,request_json) VALUES (?,?,?,?,?,?)', (job_id, mode, 'checking', stamp, stamp, request))
    worker = threading.Thread(target=run, args=(job_id, mode, years, archive_years), daemon=True)
    WORKERS[job_id] = worker
    worker.start()
    return job_id


def job(job_id: str) -> dict | None:
    with dbm.connect() as db:
        row = db.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
        return dict(row) if row else None


def cancel(job_id: str) -> bool:
    with dbm.connect() as db:
        result = db.execute("UPDATE jobs SET cancel_requested=1, updated_at=? WHERE id=? AND status IN ('checking','fetching','validating')", (dbm.now(), job_id))
        return result.rowcount > 0


def _cancelled(job_id: str) -> bool:
    with dbm.connect() as db:
        return bool(db.execute('SELECT cancel_requested FROM jobs WHERE id=?', (job_id,)).fetchone()['cancel_requested'])


def _set(job_id: str, status: str, **fields):
    fields.update(status=status, updated_at=dbm.now())
    with dbm.connect() as db:
        db.execute(f"UPDATE jobs SET {','.join(k+'=?' for k in fields)} WHERE id=?", (*fields.values(), job_id))


def _dates(start_day: date, end_day: date):
    current = start_day
    while current <= end_day:
        yield current
        current += timedelta(days=1)


def _download_with_retry(url: str):
    for attempt in range(3):
        try:
            return provider.download(url, RAW_DIR)
        except HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
            delay = min(int(exc.headers.get('Retry-After', 0) or 0), 15) or 2 ** attempt
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
            delay = 2 ** attempt
        time.sleep(delay)
    raise RuntimeError('download retry exhausted')


def _retain_raw(source: Path, digest: str):
    destination = RAW_DIR / f'{digest}.dump'
    if destination.exists():
        return
    for attempt in range(4):
        try:
            shutil.copyfile(source, destination)
            return
        except PermissionError:
            destination.unlink(missing_ok=True)
            if attempt == 3:
                raise
            time.sleep(.25 * (attempt + 1))


def run(job_id: str, mode: str, years: list[int], archive_years: list[int]):
    try:
        previous_job = job(job_id)
        revision = previous_job['revision'] or provider.live_revision()
        manifest = provider.manifest(revision)
        dataset = manifest['datasets']['insider-transactions']
        with dbm.connect() as db:
            previous = dbm.metadata(db)
        if mode == 'incremental' and previous.get('activated_at') and previous.get('last_ingested_at'):
            last_day = date.fromisoformat(previous['last_ingested_at'][:10])
            if (date.today() - last_day).days > 7:
                mode = 'reconcile'
        if mode == 'incremental' and not previous.get('activated_at'):
            mode = 'bootstrap'
        if mode == 'incremental':
            start_day = date.fromisoformat(previous['last_ingested_at'][:10]) - timedelta(days=2)
            files = [(d.isoformat(), f"{provider.RAW}/{revision}/insider/transactions/{d.year}/{d.isoformat()}.json")
                     for d in _dates(start_day, date.today())]
        else:
            files = provider.sources(revision, manifest, mode, years)
        files += provider.archive_sources(revision, archive_years)
        if not files:
            raise ValueError('no snapshots or deltas published for requested scope')
        _set(job_id, 'fetching', revision=revision, manifest_at=manifest.get('generatedAt'),
             last_ingested_at=dataset.get('lastIngestedAt'), expected_files=len(files))
        for name, url in files:
            if _cancelled(job_id):
                _set(job_id, 'cancelled'); return
            with dbm.connect() as db:
                captured = db.execute('SELECT id,body_hash,rows,invalid_rows FROM captures WHERE job_id=? AND name=? AND url=? ORDER BY id DESC LIMIT 1', (job_id, name, url)).fetchone()
                if captured and (RAW_DIR / f"{captured['body_hash']}.dump").exists():
                    continue
                if captured:
                    db.execute('DELETE FROM captures WHERE id=?', (captured['id'],))
                    db.execute('UPDATE jobs SET completed_files=max(0,completed_files-1),rows=max(0,rows-?),invalid_rows=max(0,invalid_rows-?) WHERE id=?',
                               (captured['rows'], captured['invalid_rows'], job_id))
            path = None
            try:
                path, digest, size = _download_with_retry(url)
            except HTTPError as exc:
                if exc.code == 404 and mode == 'incremental' and len(name) == 10:
                    _set(job_id, 'fetching', completed_files=job(job_id)['completed_files'] + 1)
                    continue
                raise
            try:
                existing = None
                with dbm.connect() as db:
                    existing = db.execute('SELECT 1 FROM captures WHERE job_id=? AND body_hash=?', (job_id, digest)).fetchone()
                if existing:
                    continue
                _set(job_id, 'validating', detail=name)
                rows_count, invalid_count = 0, 0
                with dbm.connect() as db:
                    for index, raw in enumerate(provider.rows(path, url.endswith('.gz'))):
                        if index % 1000 == 0 and _cancelled(job_id):
                            db.commit()
                            _set(job_id, 'cancelled'); return
                        try:
                            record = model.normalized(raw)
                        except (ValueError, TypeError) as exc:
                            invalid_count += 1
                            db.execute('INSERT INTO quarantine VALUES (?,?,?,?,?)',
                                       (job_id, name, index, str(exc), json.dumps(raw, ensure_ascii=False)[:100_000]))
                            continue
                        dbm.stage_row(db, job_id, record)
                        rows_count += 1
                        if index % 1000 == 999:
                            db.commit()
                _retain_raw(path, digest)
                with dbm.connect() as db:
                    db.execute('INSERT INTO captures (job_id,name,url,body_hash,bytes,captured_at,rows,invalid_rows) VALUES (?,?,?,?,?,?,?,?)',
                               (job_id, name, url, digest, size, dbm.now(), rows_count, invalid_count))
                    db.execute('UPDATE jobs SET status=?,updated_at=?,completed_files=completed_files+1,rows=rows+?,invalid_rows=invalid_rows+?,detail=? WHERE id=?',
                               ('fetching', dbm.now(), rows_count, invalid_count, name, job_id))
            finally:
                if path:
                    for attempt in range(4):
                        try:
                            path.unlink(missing_ok=True)
                            break
                        except PermissionError:
                            # Some Windows scanners briefly retain the downloaded handle.
                            # The hash-named capture has already been retained.
                            if attempt < 3:
                                time.sleep(.25 * (attempt + 1))
        if _cancelled(job_id):
            _set(job_id, 'cancelled'); return
        _set(job_id, 'committing', detail='Activating validated revision')
        with dbm.connect() as db:
            dbm.activate(db, job_id, revision, manifest['generatedAt'], dataset.get('lastIngestedAt'))
    except Exception as exc:
        _set(job_id, 'failed', detail=f'{type(exc).__name__}: {exc}'[:500])
    finally:
        WORKERS.pop(job_id, None)
