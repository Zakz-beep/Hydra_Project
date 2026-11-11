"""Pinned, bounded downloads of LuxAlgo's public dump contract."""
from __future__ import annotations

import gzip
import hashlib
import codecs
import json
from pathlib import Path
import re
import tempfile
from urllib.error import HTTPError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

API = 'https://api.github.com/repos/LuxAlgo/market-trackers-data'
RAW = 'https://raw.githubusercontent.com/LuxAlgo/market-trackers-data'
MAX_COMPRESSED = 100_000_000
MAX_DECOMPRESSED = 700_000_000
HEADERS = {'User-Agent': 'VRP-Insider-Dashboard/1.0', 'Accept': 'application/json'}


def request_json(url: str) -> dict:
    with urlopen(Request(url, headers=HEADERS), timeout=30) as response:
        body = response.read(3_000_001)
        if len(body) > 3_000_000:
            raise ValueError('metadata too large')
    value = json.loads(body)
    if not isinstance(value, dict):
        raise ValueError('metadata must be object')
    return value


def live_revision() -> str:
    sha = request_json(f'{API}/commits/main').get('sha')
    if not isinstance(sha, str) or len(sha) != 40 or not all(c in '0123456789abcdef' for c in sha):
        raise ValueError('invalid upstream commit')
    return sha


def manifest(sha: str) -> dict:
    data = request_json(f'{RAW}/{sha}/manifest.json')
    if data.get('schemaVersion') != 2 or 'insider-transactions' not in data.get('datasets', {}):
        raise ValueError(f"unsupported upstream schemaVersion: {data.get('schemaVersion')}")
    return data


def sources(sha: str, info: dict, mode: str, years: list[int]) -> list[tuple[str, str]]:
    base = f'{RAW}/{sha}/insider/transactions'
    snapshots = info['datasets']['insider-transactions'].get('snapshots', [])
    combined = next((item for item in snapshots if item.get('file') == 'snapshot.json.gz'), None)
    if mode in ('bootstrap', 'reconcile'):
        if years:
            names = [f'snapshot-{year}.json.gz' for year in years]
            live = [(name, f'{base}/{name}') for name in names if any(s.get('file') == name for s in snapshots)]
            missing = set(names) - {name for name, _ in live}
            if missing:
                raise ValueError(f'live snapshot year unavailable: {sorted(missing)}')
            return live
        if combined:
            return [('snapshot.json.gz', f'{base}/snapshot.json.gz')]
        return [(s['file'], f"{base}/{s['file']}") for s in snapshots if re.fullmatch(r'snapshot-\d{4}\.json\.gz', s.get('file', ''))]
    return [('latest.json', f'{base}/latest.json')]


def archive_sources(sha: str, years: list[int]) -> list[tuple[str, str]]:
    if not years:
        return []
    index = request_json(f'{RAW}/{sha}/archives.json')
    if index.get('repository') != 'LuxAlgo/market-trackers-data':
        raise ValueError('invalid archive index repository')
    entries = index.get('datasets', {}).get('insider-transactions', {}).get('years', {})
    result = []
    for year in years:
        entry = entries.get(str(year))
        if not entry:
            raise ValueError(f'archive year unavailable: {year}')
        tag, asset = entry['tag'], entry['asset']
        if not all(c.isalnum() or c in '-._' for c in tag + asset):
            raise ValueError('invalid archive asset path')
        result.append((f'archive-{year}', f'https://github.com/LuxAlgo/market-trackers-data/releases/download/{quote(tag)}/{quote(asset)}'))
    return result


def download(url: str, directory: Path) -> tuple[Path, str, int]:
    host = urlparse(url).hostname
    if host not in ('raw.githubusercontent.com', 'github.com'):
        raise ValueError('unexpected upstream host')
    directory.mkdir(parents=True, exist_ok=True)
    target = Path(tempfile.mkstemp(prefix='insider-', suffix='.dump', dir=directory)[1])
    digest = hashlib.sha256()
    size = 0
    try:
        with urlopen(Request(url, headers=HEADERS), timeout=60) as response, target.open('wb') as output:
            if urlparse(response.url).hostname not in ('raw.githubusercontent.com', 'github.com', 'release-assets.githubusercontent.com'):
                raise ValueError('unexpected download redirect')
            while chunk := response.read(65_536):
                size += len(chunk)
                if size > MAX_COMPRESSED:
                    raise ValueError('download exceeds size limit')
                digest.update(chunk)
                output.write(chunk)
        return target, digest.hexdigest(), size
    except Exception:
        target.unlink(missing_ok=True)
        raise


def rows(path: Path, gzipped: bool):
    """Stream one JSON array without materializing the full snapshot."""
    raw = path.open('rb')
    stream = gzip.GzipFile(fileobj=raw) if gzipped else raw
    decoder = json.JSONDecoder()
    buffer, total, state = '', 0, 'start'
    utf8 = codecs.getincrementaldecoder('utf-8')()
    try:
        while True:
            chunk = stream.read(65_536)
            total += len(chunk)
            if total > MAX_DECOMPRESSED:
                raise ValueError('decompressed dump exceeds size limit')
            buffer += utf8.decode(chunk, final=not chunk)
            while True:
                buffer = buffer.lstrip(' \r\n\t')
                if not buffer:
                    break
                if state == 'start':
                    if buffer[0] != '[':
                        raise ValueError('JSON dump must be an array')
                    buffer, state = buffer[1:], 'first_or_end'
                    continue
                if state in ('first_or_end', 'value'):
                    if state == 'first_or_end' and buffer[0] == ']':
                        buffer, state = buffer[1:], 'done'
                        continue
                    try:
                        row, used = decoder.raw_decode(buffer)
                    except json.JSONDecodeError:
                        if chunk and len(buffer) <= 1_000_000:
                            break
                        raise ValueError('invalid or oversized JSON row')
                    buffer, state = buffer[used:], 'separator'
                    yield row
                    continue
                if state == 'separator':
                    if buffer[0] == ',':
                        buffer, state = buffer[1:], 'value'
                        continue
                    if buffer[0] == ']':
                        buffer, state = buffer[1:], 'done'
                        continue
                    raise ValueError('expected array separator')
                raise ValueError('unexpected content after array')
            if not chunk:
                if state != 'done' or buffer.strip():
                    raise ValueError('invalid or truncated JSON array')
                return
    finally:
        stream.close()
        raw.close()
