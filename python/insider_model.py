"""Validate LuxAlgo ownership rows without inventing trade semantics.

Schema checked against LuxAlgo/market-trackers commit
1ecfcca36a224d4758cc6e2e20cca216db43d5ee, schemaVersion 2.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
import hashlib
import json
from urllib.parse import urlparse

SCHEMA_VERSION = 2
FORMS = {'3', '4', '5', '3/A', '4/A', '5/A'}


def day(value: object, nullable: bool = False) -> str | None:
    if value is None and nullable:
        return None
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError('invalid date')
    return date.fromisoformat(value).isoformat()


def number(value: object) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError('invalid number')
    try:
        result = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError('invalid number') from exc
    if not result.is_finite() or result < 0:
        raise ValueError('negative or non-finite number')
    return result


def normalized(row: object) -> dict:
    if not isinstance(row, dict):
        raise ValueError('row must be object')
    for key in ('id', 'accessionNumber', 'issuerCik', 'issuerName', 'securityTitle'):
        if not isinstance(row.get(key), str) or not row[key]:
            raise ValueError(f'missing {key}')
    if row.get('formType') not in FORMS:
        raise ValueError('unsupported formType')
    insider, provenance = row.get('insider'), row.get('provenance')
    if not isinstance(insider, dict) or not isinstance(provenance, dict):
        raise ValueError('missing insider or provenance')
    for key in ('name', 'cik'):
        if not isinstance(insider.get(key), str) or not insider[key]:
            raise ValueError(f'missing insider.{key}')
    for key in ('isDirector', 'isOfficer', 'isTenPctOwner'):
        if not isinstance(insider.get(key), bool):
            raise ValueError(f'invalid insider.{key}')
    if insider.get('title') is not None and not isinstance(insider['title'], str):
        raise ValueError('invalid insider.title')
    filed, transacted = day(row.get('filedAt')), day(row.get('transactedAt'), True)
    if row.get('ticker') is not None and not isinstance(row['ticker'], str):
        raise ValueError('invalid ticker')
    code = row.get('code')
    if code is not None and (not isinstance(code, str) or not code):
        raise ValueError('invalid code')
    if row.get('acquiredDisposed') not in ('A', 'D', None):
        raise ValueError('invalid acquiredDisposed')
    if row.get('ownership') not in ('direct', 'indirect') or not isinstance(row.get('isDerivative'), bool):
        raise ValueError('invalid ownership or derivative')
    shares, price = number(row.get('shares')), number(row.get('pricePerShare'))
    number(row.get('sharesOwnedAfter'))
    for key in ('source', 'sourceUrl', 'retrievedAt', 'parser'):
        if not isinstance(provenance.get(key), str) or not provenance[key]:
            raise ValueError(f'missing provenance.{key}')
    source_url = urlparse(provenance['sourceUrl'])
    if source_url.scheme != 'https' or not source_url.hostname:
        raise ValueError('invalid primary source URL')
    try:
        retrieved = datetime.fromisoformat(provenance['retrievedAt'].replace('Z', '+00:00'))
        if retrieved.tzinfo is None:
            raise ValueError('missing timezone')
    except (ValueError, TypeError) as exc:
        raise ValueError('invalid retrievedAt') from exc
    if provenance['source'] not in ('edgar', 'edgar-bulk') or provenance.get('confidence') not in (1, 0.9, 0.7) or not isinstance(provenance.get('needsReview'), bool):
        raise ValueError('invalid provenance')
    reasons = []
    if row['formType'].endswith('/A'):
        reasons.append('amended_filing_unresolved')
    if provenance['needsReview']:
        reasons.append('source_needs_review')
    if filed > date.today().isoformat() or (transacted and transacted > date.today().isoformat()):
        reasons.append('future_date')
    if transacted and filed < transacted:
        reasons.append('filing_precedes_transaction')
    if not transacted:
        reasons.append('initial_holding')
    if row['isDerivative']:
        reasons.append('derivative')
    if code not in ('P', 'S'):
        reasons.append('not_purchase_or_sale')
    if code in ('P', 'S') and row['acquiredDisposed'] != ('A' if code == 'P' else 'D'):
        reasons.append('code_direction_conflict')
    if not insider['cik']:
        reasons.append('missing_insider_cik')
    payload = json.dumps(row, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)
    return {
        'id': row['id'], 'row_hash': hashlib.sha256(payload.encode()).hexdigest(), 'payload': payload,
        'accession': row['accessionNumber'], 'form_type': row['formType'],
        'ticker': row.get('ticker'), 'issuer_cik': row['issuerCik'], 'issuer_name': row['issuerName'],
        'insider_cik': insider['cik'], 'insider_name': insider['name'],
        'director': int(insider['isDirector']), 'officer': int(insider['isOfficer']),
        'ten_pct': int(insider['isTenPctOwner']), 'filed_at': filed, 'transacted_at': transacted,
        'code': code, 'direction': row.get('acquiredDisposed'), 'ownership': row['ownership'],
        'derivative': int(row['isDerivative']), 'shares': str(shares) if shares is not None else None,
        'price': str(price) if price is not None else None,
        'notional': str(shares * price) if shares is not None and price is not None else None,
        'retrieved_at': retrieved.astimezone(timezone.utc).isoformat(),
        'source_url': provenance['sourceUrl'], 'eligible': int(not reasons), 'exclusions': json.dumps(reasons),
    }
