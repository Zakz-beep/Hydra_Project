"""Data semantics and staging regression tests; no network or user DB access."""
from __future__ import annotations

from datetime import date, timedelta
import gzip
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

import insider_db as dbm
import insider_sync as sync
from insider_model import normalized
from insider_provider import rows


def sample(**changes):
    base = {
        'id': '0000007536-26-000137:nd:0', 'accessionNumber': '0000007536-26-000137',
        'formType': '4', 'ticker': 'ARW', 'issuerCik': '0000007536', 'issuerName': 'ARROW ELECTRONICS, INC.',
        'insider': {'name': 'Example Officer', 'cik': '0001870985', 'title': 'Officer', 'isDirector': False, 'isOfficer': True, 'isTenPctOwner': False},
        'transactedAt': '2026-09-03', 'filedAt': '2026-09-04', 'code': 'P', 'acquiredDisposed': 'A',
        'securityTitle': 'Common Stock', 'shares': 1000, 'pricePerShare': 20.25, 'sharesOwnedAfter': 11626,
        'ownership': 'direct', 'isDerivative': False,
        'provenance': {'source': 'edgar', 'sourceUrl': 'https://www.sec.gov/Archives/edgar/data/7536/test-index.htm',
                       'retrievedAt': '2026-09-05T02:39:14.934Z', 'parser': 'form-ownership-xml@1', 'confidence': 1, 'needsReview': False},
    }
    base.update(changes)
    return base


class ModelTests(unittest.TestCase):
    def test_purchases_sales_and_non_trade_codes(self):
        buy = normalized(sample())
        sell = normalized(sample(id='sale', code='S', acquiredDisposed='D', pricePerShare=None))
        grant = normalized(sample(id='grant', code='A'))
        tax = normalized(sample(id='tax', code='F', acquiredDisposed='D'))
        exercise = normalized(sample(id='exercise', code='M'))
        gift = normalized(sample(id='gift', code='G'))
        holding = normalized(sample(id='holding', formType='3', code=None, acquiredDisposed=None, transactedAt=None))
        derivative = normalized(sample(id='derivative', isDerivative=True))
        amendment = normalized(sample(id='amendment', formType='4/A'))
        conflict = normalized(sample(id='conflict', code='P', acquiredDisposed='D'))
        self.assertEqual(buy['notional'], '20250.00')
        self.assertEqual(sell['notional'], None)
        self.assertTrue(buy['eligible'] and sell['eligible'])
        self.assertTrue(all(not r['eligible'] for r in (grant, tax, exercise, gift, holding, derivative, amendment, conflict)))
        self.assertIn('amended_filing_unresolved', amendment['exclusions'])
        self.assertIn('code_direction_conflict', conflict['exclusions'])
        summary = dbm.summary([buy, sell, grant, holding])
        self.assertEqual((summary['purchases'], summary['sales'], summary['uniqueBuyers']), (1, 1, 1))
        self.assertEqual(summary['valueCoverage'], {'valued': 1, 'total': 2})
        self.assertEqual(summary['filingLag'], {'count': 2, 'averageDays': 1.0})
        self.assertEqual(summary['netValue'], '20250.00')

    def test_invalid_dates_and_provenance(self):
        with self.assertRaises(ValueError): normalized(sample(filedAt='2026-02-30'))
        with self.assertRaises(ValueError): normalized(sample(pricePerShare=-1))
        future = normalized(sample(filedAt=(date.today() + timedelta(days=1)).isoformat()))
        self.assertIn('future_date', future['exclusions'])

    def test_streaming_gzip_json_array(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'sample.gz'
            with gzip.open(path, 'wt', encoding='utf-8') as file:
                json.dump([sample(), sample(id='two', issuerName='CAFÉ')], file, ensure_ascii=False)
            parsed = list(rows(path, True))
            self.assertEqual(len(parsed), 2)
            self.assertEqual(parsed[1]['issuerName'], 'CAFÉ')


class StorageTests(unittest.TestCase):
    def test_atomic_activation_idempotency_and_filters(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'insider.db'
            buy = normalized(sample())
            with dbm.connect(path) as db:
                dbm.stage_row(db, 'j1', buy)
                dbm.stage_row(db, 'j1', buy)
                self.assertEqual(db.execute('SELECT count(*) FROM transactions').fetchone()[0], 0)
                db.execute("INSERT INTO jobs (id,mode,status,created_at,updated_at) VALUES ('j1','bootstrap','committing','x','x')")
                dbm.activate(db, 'j1', 'rev1', '2026-09-05T00:00:00Z', '2026-09-05T00:00:00Z')
                first_revision = dbm.metadata(db)['revision']
                self.assertEqual(db.execute('SELECT count(*) FROM transactions').fetchone()[0], 1)
                self.assertEqual(len(list(dbm.filtered(db, {'scope': 'ticker', 'ticker': 'ARW'}))), 1)
                self.assertEqual(len(list(dbm.filtered(db, {'scope': 'ticker', 'ticker': 'MSFT'}))), 0)
            with dbm.connect(path) as db:
                db.execute("INSERT INTO jobs (id,mode,status,created_at,updated_at) VALUES ('j2','incremental','committing','x','x')")
                dbm.stage_row(db, 'j2', buy)
                dbm.activate(db, 'j2', 'rev2', '2026-09-06T00:00:00Z', '2026-09-06T00:00:00Z')
                self.assertEqual(db.execute('SELECT count(*) FROM transactions').fetchone()[0], 1)
                self.assertEqual(db.execute('SELECT count(*) FROM revisions').fetchone()[0], 1)
                self.assertEqual(dbm.metadata(db)['revision'], first_revision)
                db.execute("INSERT INTO jobs (id,mode,status,created_at,updated_at) VALUES ('j3','incremental','committing','x','x')")
                dbm.stage_row(db, 'j3', normalized(sample(id='another')))
                dbm.activate(db, 'j3', 'rev3', '2026-09-07T00:00:00Z', '2026-09-07T00:00:00Z')
                self.assertNotEqual(dbm.metadata(db)['revision'], first_revision)


class ApiTests(unittest.TestCase):
    def test_explicit_sync_to_query_and_csv(self):
        from fastapi.testclient import TestClient
        from insider_api import app
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            fixture = root / 'fixture.json'
            fixture.write_text(json.dumps([sample(), sample(id='sale', code='S', acquiredDisposed='D', pricePerShare=None)]), encoding='utf-8')
            fake_manifest = {'schemaVersion': 2, 'generatedAt': '2026-09-05T03:00:00Z',
                             'datasets': {'insider-transactions': {'lastIngestedAt': '2026-09-05T02:39:22Z'}}}
            def fake_download(_url, directory):
                import hashlib
                body = fixture.read_bytes()
                directory.mkdir(parents=True, exist_ok=True)
                target = directory / f'copy-{time.monotonic_ns()}.json'
                target.write_bytes(body)
                return target, hashlib.sha256(body).hexdigest(), len(body)
            with patch.object(dbm, 'DB_PATH', root / 'insider.db'), patch.object(sync, 'RAW_DIR', root / 'raw'), \
                 patch('insider_provider.live_revision', return_value='a' * 40), \
                 patch('insider_provider.manifest', return_value=fake_manifest), \
                 patch('insider_provider.sources', return_value=[('fixture.json', 'https://raw.githubusercontent.com/test.json')]), \
                 patch('insider_provider.archive_sources', return_value=[]), \
                 patch('insider_provider.download', side_effect=fake_download):
                with TestClient(app) as client:
                    self.assertFalse(client.get('/api/insider/status').json()['hasData'])
                    started = client.post('/api/insider/sync', json={'mode': 'bootstrap'})
                    self.assertEqual(started.status_code, 202)
                    job_id = started.json()['jobId']
                    for _ in range(100):
                        job = client.get(f'/api/insider/sync/{job_id}').json()
                        if job['status'] in ('succeeded', 'failed'):
                            break
                        time.sleep(.02)
                    self.assertEqual(job['status'], 'succeeded', job.get('detail'))
                    status = client.get('/api/insider/status').json()
                    self.assertEqual(status['rows'], 2)
                    self.assertTrue(status['freshness']['stale'])
                    query = {'scope': 'ticker', 'ticker': 'ARW', 'dateBasis': 'filed', 'revision': status['dataRevision']}
                    result = client.get('/api/insider/transactions', params=query).json()
                    self.assertEqual(result['total'], 2)
                    self.assertEqual(client.get('/api/insider/summary', params=query).json()['valueCoverage'], {'valued': 1, 'total': 2})
                    self.assertEqual(client.get('/api/insider/transactions', params={**query, 'revision': 'bad'}).status_code, 409)
                    self.assertEqual(client.get('/api/insider/transactions', params={**query, 'from': '2026-02-30'}).status_code, 422)
                    export = client.get('/api/insider/export.csv', params=query).text
                    self.assertIn('data_revision', export)
                    self.assertIn("'0000007536", export)
                    again = client.post('/api/insider/sync', json={'mode': 'incremental'})
                    self.assertEqual(again.status_code, 202)
                    second_id = again.json()['jobId']
                    for _ in range(100):
                        second = client.get(f'/api/insider/sync/{second_id}').json()
                        if second['status'] in ('succeeded', 'failed'):
                            break
                        time.sleep(.02)
                    self.assertEqual(second['status'], 'succeeded', second.get('detail'))
                    new_status = client.get('/api/insider/status').json()
                    self.assertEqual(new_status['rows'], 2)
                    self.assertEqual(new_status['dataRevision'], status['dataRevision'])


if __name__ == '__main__':
    unittest.main()
