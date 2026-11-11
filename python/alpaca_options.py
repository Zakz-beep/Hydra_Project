"""Read-only Alpaca options adapter. No orders, silent feed changes or synthetic fallback."""
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import math
import os
import re
import threading
import time
import requests
import pandas as pd

NY = ZoneInfo('America/New_York')
DATA_URL = 'https://data.alpaca.markets'
_pace_lock = threading.Lock()
_last_request = 0.0


class OptionsDataError(RuntimeError):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


def settings():
    # Dedicated local file; deliberately no shell interpolation or executable config.
    values = {}
    path = Path(__file__).with_name('.env.alpaca')
    if path.is_file():
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            key, sep, value = line.partition('=')
            if sep and key.strip().startswith(('APCA_', 'ALPACA_')):
                values[key.strip()] = value.strip().strip('\"\'')
    values.update({k: v for k, v in os.environ.items() if k.startswith(('APCA_', 'ALPACA_'))})
    return values


def provider_status():
    config = settings()
    return {'provider': 'alpaca', 'feed': config.get('ALPACA_OPTIONS_FEED', 'indicative'),
            'stock_feed': config.get('ALPACA_STOCK_FEED', 'iex'),
            'credentials_configured': bool(config.get('APCA_API_KEY_ID') and config.get('APCA_API_SECRET_KEY')),
            'account_environment': config.get('ALPACA_ACCOUNT_ENV', 'paper'),
            'config_file': 'python/.env.alpaca', 'orders_enabled': False}


def finite(value):
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def timestamp(value):
    try:
        result = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return result.astimezone(timezone.utc) if result.tzinfo else None
    except (TypeError, ValueError):
        return None


class AlpacaOptionsProvider:
    def __init__(self, session=None, config=None):
        config = settings() if config is None else config
        self.feed = config.get('ALPACA_OPTIONS_FEED', 'indicative')
        self.stock_feed = config.get('ALPACA_STOCK_FEED', 'iex')
        environment = config.get('ALPACA_ACCOUNT_ENV', 'paper')
        if self.feed not in ('indicative', 'opra') or self.stock_feed not in ('iex', 'sip') or environment not in ('paper', 'live'):
            raise OptionsDataError('Invalid Alpaca feed/account settings. See docs/alpaca-options-migration.md.', 503)
        self.trading_url = 'https://paper-api.alpaca.markets' if environment == 'paper' else 'https://api.alpaca.markets'
        key, secret = config.get('APCA_API_KEY_ID'), config.get('APCA_API_SECRET_KEY')
        if not key or not secret:
            raise OptionsDataError('Alpaca belum dikonfigurasi. Isi APCA_API_KEY_ID dan APCA_API_SECRET_KEY di python/.env.alpaca, lalu Refresh source. Jangan kirim secret ke chat.', 503)
        self.session = session or requests.Session()
        self.session.headers.update({'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret})
        self._contracts_cache = None

    def _get(self, base, path, params, deadline):
        global _last_request
        for attempt in range(3):
            if time.monotonic() >= deadline:
                raise OptionsDataError('Alpaca request exceeded the bounded fetch time. Retry later.')
            with _pace_lock:
                time.sleep(max(0, .35 - (time.monotonic() - _last_request)))
                _last_request = time.monotonic()
            try:
                response = self.session.get(base + path, params=params, timeout=(5, min(15, max(1, deadline-time.monotonic()))), allow_redirects=False)
            except requests.RequestException:
                if attempt < 2:
                    time.sleep(.5 * (attempt+1))
                    continue
                raise OptionsDataError('Alpaca network request failed. Credentials and response bodies are not logged.') from None
            if response.status_code == 200:
                try:
                    body = response.json()
                    if isinstance(body, dict): return body
                except ValueError:
                    pass
                raise OptionsDataError('Alpaca returned an invalid JSON object.')
            if response.status_code in (401, 403):
                raise OptionsDataError(f'Alpaca {response.status_code}: periksa API key, paper/live environment dan entitlement feed {self.feed}. Feed tidak diturunkan otomatis.', 503)
            if response.status_code == 429 or response.status_code >= 500:
                if attempt < 2:
                    retry = finite(response.headers.get('Retry-After'))
                    if retry is not None and retry > 5:
                        raise OptionsDataError('Alpaca rate limit. Wait before refreshing.', 429)
                    time.sleep(max(.5, retry or attempt+1))
                    continue
            raise OptionsDataError(f'Alpaca returned HTTP {response.status_code}. Check symbol, entitlement or retry later.', 429 if response.status_code == 429 else 502)

    def _pages(self, base, path, params, field, deadline):
        result, seen = [], set()
        params = dict(params)
        for _ in range(100):
            body = self._get(base, path, params, deadline)
            if field not in body or not isinstance(body[field], (list, dict)):
                raise OptionsDataError(f'Alpaca response is missing {field}.')
            result.append(body[field])
            token = body.get('next_page_token')
            if not token: return result
            if token in seen: raise OptionsDataError('Repeated Alpaca pagination token; incomplete chain rejected.')
            seen.add(token); params['page_token'] = token
        raise OptionsDataError('Alpaca pagination safety limit reached; incomplete chain rejected.')

    def load(self, symbol, *, min_dte=0, max_dte=45, include_volume=True, refresh=False, deadline=None, regular_session_only=False):
        symbol = symbol.strip().upper()
        if not re.fullmatch(r'[A-Z][A-Z0-9.\-]{0,14}', symbol):
            raise OptionsDataError('Alpaca options membutuhkan underlying saham/ETF AS. Gunakan SPY/QQQ, bukan ^GSPC/^NDX; ETF bukan kontrak index yang sama.', 422)
        now = datetime.now(timezone.utc)
        today = now.astimezone(NY).date()
        if not isinstance(min_dte, int) or not isinstance(max_dte, int) or not 0 <= min_dte <= max_dte <= 90:
            raise OptionsDataError('Expiry bounds must satisfy 0 <= min_dte <= max_dte <= 90.', 422)
        start_date = today + timedelta(days=min_dte)
        end_date = today + timedelta(days=max_dte)
        deadline = min(deadline, time.monotonic() + 80) if deadline is not None else time.monotonic() + 80
        stock = self._get(DATA_URL, f'/v2/stocks/{symbol}/snapshot', {'feed': self.stock_feed}, deadline)
        regular_bounds = None
        if regular_session_only:
            import exchange_calendars as xcals
            cal = xcals.get_calendar('XNYS', start=f'{today.year-1}-01-01', end=f'{today.year+3}-12-31')
            reference = cal.date_to_session(str(today), direction='previous')
            if pd.Timestamp(now) < cal.session_open(reference):
                reference = cal.previous_session(reference)
            regular_bounds = (cal.session_open(reference).to_pydatetime(), cal.session_close(reference).to_pydatetime())
        spot, spot_time, spot_basis = None, None, None
        raw_spot_time = None
        for key, price_field in [('latestTrade', 'p'), ('dailyBar', 'c'), ('prevDailyBar', 'c')]:
            item = stock.get(key) or {}
            price, stamp = finite(item.get(price_field)), timestamp(item.get('t'))
            original_stamp = stamp
            if regular_bounds:
                if key == 'latestTrade':
                    if stamp is None or not regular_bounds[0] <= stamp <= regular_bounds[1]:
                        continue
                elif stamp and stamp.astimezone(NY).date() == regular_bounds[0].astimezone(NY).date() and now >= regular_bounds[1]:
                    # A daily bar's timestamp identifies the session, not close.
                    # Record both the original stamp and the inferred availability.
                    stamp = regular_bounds[1]
                else:
                    continue
            if price and price > 0 and stamp and stamp <= now + timedelta(minutes=1):
                spot, spot_time, spot_basis = price, stamp.isoformat(), key
                raw_spot_time = original_stamp.isoformat() if original_stamp else None
                break
        if spot is None: raise OptionsDataError('Alpaca underlying price/timestamp unavailable. No synthetic spot is substituted.')
        daily = stock.get('dailyBar') or {}
        previous = stock.get('prevDailyBar') or {}
        daily_time = timestamp(daily.get('t'))
        previous_time = timestamp(previous.get('t'))
        daily_day = daily_time.astimezone(NY).date() if daily_time else None
        previous_day = previous_time.astimezone(NY).date() if previous_time else None
        # Alpaca daily-bar timestamps identify the NY session, not its closing
        # instant. Use the latest completed prior session as the price baseline.
        if daily_day == today:
            prior_close, prior_day = finite(previous.get('c')), previous_day
            prior_volume = finite(previous.get('v'))
            session_bar = daily
        elif daily_day and daily_day < today:
            prior_close, prior_day = finite(daily.get('c')), daily_day
            prior_volume = finite(daily.get('v'))
            session_bar = None
        else:
            prior_close, prior_day, session_bar = None, None, None
            prior_volume = None
        spot_day = timestamp(spot_time).astimezone(NY).date()
        # A prior completed session's volume remains valid as a dated liquidity
        # comparator even when today's latest trade has not arrived (premarket).
        liquidity_day = prior_day if prior_day is not None and prior_day < today and (today-prior_day).days <= 7 else None
        liquidity_volume = prior_volume if liquidity_day is not None else None
        if spot_day != today or prior_day is None or prior_day >= today or prior_close is None or prior_close <= 0:
            prior_close, prior_day = None, None
        if liquidity_volume is not None and (liquidity_volume <= 0 or not liquidity_volume.is_integer()):
            liquidity_volume = None
        day_high = finite(session_bar.get('h')) if session_bar else None
        day_low = finite(session_bar.get('l')) if session_bar else None
        if day_high is None or day_low is None or day_high < day_low or day_low <= 0:
            day_high = day_low = None
        filters = {'underlying_symbols': symbol, 'status': 'active', 'expiration_date_gte': str(start_date), 'expiration_date_lte': str(end_date), 'limit': 10000}
        cache_key = (symbol, str(start_date), str(end_date))
        if not refresh and self._contracts_cache and self._contracts_cache[0] == cache_key and time.monotonic()-self._contracts_cache[1] < 900:
            contracts, contracts_captured = self._contracts_cache[2:]
        else:
            pages = self._pages(self.trading_url, '/v2/options/contracts', filters, 'option_contracts', deadline)
            contracts = {c['symbol']: c for page in pages for c in page if c.get('symbol')}
            contracts_captured = datetime.now(timezone.utc).isoformat()
            self._contracts_cache = (cache_key, time.monotonic(), contracts, contracts_captured)
        if not contracts: raise OptionsDataError(f'No Alpaca contracts for {symbol} within {min_dte}–{max_dte} calendar days.', 404)
        listed_expiries = sorted({c.get('expiration_date') for c in contracts.values()
            if isinstance(c.get('expiration_date'), str) and str(start_date) <= c['expiration_date'] <= str(end_date)})
        pages = self._pages(DATA_URL, f'/v1beta1/options/snapshots/{symbol}',
            {'feed': self.feed, 'expiration_date_gte': str(start_date), 'expiration_date_lte': str(end_date), 'limit': 1000}, 'snapshots', deadline)
        snapshots = {k: v for page in pages for k, v in page.items()}
        rows, excluded = [], Counter()
        for contract_symbol, c in contracts.items():
            snap = snapshots.get(contract_symbol)
            # Current exposure model assumes standard 100-share deliverables only.
            if finite(c.get('size')) != 100 or c.get('root_symbol') != symbol:
                excluded['nonstandard_contract'] += 1; continue
            oi, strike = finite(c.get('open_interest')), finite(c.get('strike_price'))
            oi_date = c.get('open_interest_date')
            try:
                oi_day = datetime.strptime(oi_date, '%Y-%m-%d').date()
                expiry = datetime.strptime(c['expiration_date'], '%Y-%m-%d').date()
            except (TypeError, ValueError, KeyError):
                excluded['missing_date'] += 1; continue
            if not start_date <= expiry <= end_date or oi_day > today or (today-oi_day).days > 7:
                excluded['outdated_or_invalid_date'] += 1; continue
            if expiry == today and now.astimezone(NY).hour >= 16:
                excluded['expiry_at_or_after_standard_close'] += 1; continue
            if oi is None or oi < 10 or not oi.is_integer() or strike is None or strike <= 0:
                excluded['missing_or_low_oi'] += 1; continue
            if not isinstance(snap, dict): excluded['missing_snapshot'] += 1; continue
            q = snap.get('latestQuote') or {}
            bid, ask, qt = finite(q.get('bp')), finite(q.get('ap')), timestamp(q.get('t'))
            if bid is None or ask is None or bid <= 0 or ask < bid or qt is None or qt > now+timedelta(minutes=1) or now-qt > timedelta(days=7):
                excluded['invalid_or_old_quote'] += 1; continue
            iv = finite(snap.get('impliedVolatility'))
            iv_source = 'alpaca'
            if iv is None and expiry == today:
                # Indicative snapshots can omit every 0DTE IV while supplying
                # recent two-sided quotes. Only those quotes may enter the
                # separately labelled local BSM inversion in the engine.
                near_spot = abs(strike / spot - 1) <= .10
                aligned = abs((timestamp(spot_time) - qt).total_seconds()) <= 120
                recent = now - qt <= timedelta(minutes=30)
                spread = (ask - bid) / ((ask + bid) / 2)
                if near_spot and aligned and recent and spread <= .30:
                    iv_source = 'mid_bsm'
                else:
                    excluded['missing_iv'] += 1; continue
            elif iv is None or not .01 <= iv <= 5:
                excluded['missing_iv'] += 1; continue
            if c.get('type') not in ('call', 'put'): excluded['invalid_type'] += 1; continue
            rows.append({'contract_symbol': contract_symbol, 'strike': strike, 'openinterest': int(oi), 'volume': None,
                'bid': bid, 'ask': ask, 'lastprice': (bid+ask)/2, 'impliedvolatility': iv, 'iv_source': iv_source,
                'expiry': str(expiry), 'option_type': c['type'], 'oi_date': oi_date,
                'quote_timestamp': qt.isoformat(), 'trade_timestamp': (snap.get('latestTrade') or {}).get('t'),
                'provider_greeks': {k: finite(v) for k,v in (snap.get('greeks') or {}).items() if k in ('delta','gamma','theta','vega','rho')},
                'contract_size': 100})
        if not rows: raise OptionsDataError('Tidak ada kontrak Alpaca dengan OI bertanggal, IV dan quote valid. Coverage kosong tidak dijadikan exposure nol.')
        # Volume is fetched in batches, independently of the latest-trade size.
        volume_warnings = []
        volume_date = max(timestamp(row['quote_timestamp']).astimezone(NY).date() for row in rows)
        volume_start = datetime.combine(volume_date, datetime.min.time(), NY).astimezone(timezone.utc)
        volume_next_day = datetime.combine(volume_date+timedelta(days=1), datetime.min.time(), NY).astimezone(timezone.utc)
        volume_end = min(now-timedelta(minutes=16), volume_next_day-timedelta(microseconds=1))
        volumes = {}
        if include_volume and volume_end > volume_start:
            try:
                for start in range(0, len(rows), 100):
                    symbols = [r['contract_symbol'] for r in rows[start:start+100]]
                    pages = self._pages(DATA_URL, '/v1beta1/options/bars', {'symbols': ','.join(symbols), 'timeframe': '1Day',
                        'start': volume_start.isoformat(), 'end': volume_end.isoformat(), 'limit': 10000}, 'bars', deadline)
                    for page in pages:
                        for sym, bars in page.items():
                            valid = [b for b in bars if timestamp(b.get('t')) and timestamp(b['t']).astimezone(NY).date() == volume_date and finite(b.get('v')) is not None and finite(b.get('v')) >= 0]
                            if valid: volumes[sym] = int(sum(float(b['v']) for b in valid))
            except OptionsDataError as exc:
                volume_warnings.append('Volume coverage partial/unavailable: '+str(exc))
        for row in rows: row['volume'] = volumes.get(row['contract_symbol'])
        chains = {}
        for expiry in sorted({row['expiry'] for row in rows}):
            chains[expiry] = tuple(pd.DataFrame([r for r in rows if r['expiry']==expiry and r['option_type']==kind]) for kind in ('call','put'))
        quote_dates = [r['quote_timestamp'] for r in rows]
        provenance = {'provider': 'alpaca', 'feed': self.feed, 'stock_feed': self.stock_feed,
            'retrieved_at': datetime.now(timezone.utc).isoformat(), 'contracts_retrieved_at': contracts_captured,
            'spot_timestamp': spot_time, 'spot_basis': spot_basis, 'quote_oldest': min(quote_dates), 'quote_newest': max(quote_dates),
            'spot_source_timestamp': raw_spot_time, 'spot_timestamp_basis': 'XNYS completed-session close for daily bars; native timestamp for trades' if regular_session_only else 'native',
            'previous_close': prior_close, 'previous_close_date': str(prior_day) if prior_day else None,
            'previous_session_volume': int(liquidity_volume) if liquidity_volume is not None else None,
            'previous_session_volume_date': str(liquidity_day) if liquidity_volume is not None else None,
            'session_high': day_high, 'session_low': day_low,
            'oi_dates': sorted({r['oi_date'] for r in rows}), 'contract_count': len(contracts), 'snapshot_count': len(snapshots),
            'asof_date': str(today), 'listed_expiries': listed_expiries,
            'eligible_contracts': len(rows), 'excluded': dict(excluded), 'pagination_complete': True,
            'mid_iv_candidates': sum(r['iv_source'] == 'mid_bsm' for r in rows),
            'volume_date': str(volume_date) if include_volume else None, 'volume_requested_end': volume_end.isoformat() if include_volume else None, 'volume_covered': len(volumes),
            'volume_requested': include_volume, 'expiry_min_dte': min_dte, 'expiry_max_dte': max_dte,
            'greeks_basis': 'Dashboard BSM from Alpaca IV or labelled 0DTE midpoint-inverted BSM IV; native Alpaca Greeks remain separate. Vanna/Charm locally modeled.',
            'warnings': [
                'Indicative: trades delayed and quotes modified; not executable OPRA quotes.' if self.feed=='indicative' else 'OPRA feed selected; quote timestamps still require inspection.',
                f'Underlying uses {self.stock_feed.upper()} {spot_basis}. Underlying and options observations are not synchronized.',
                'OI is dated contract metadata, not live positioning. Only standard 100-share contracts with OI >= 10, IV and a valid two-sided quote are included.',
                'When Alpaca omits 0DTE IV, only recent, spot-aligned, near-spot two-sided quotes with <=30% spread are candidates for local BSM IV inversion. Failed inversions are excluded; this is not provider IV.',
                f'Coverage is the filtered {min_dte}–{max_dte} calendar-day universe; excluded contracts are not zero exposure. Model signs are call-positive/put-negative, not observed dealer inventory.',
                'BSM assumes European exercise and zero dividend yield with the configured rate; US American options and ex-dividend effects can differ. Provider Greeks are not mixed into model exposure.',
                'The legacy model uses calendar DTE with a 0.5-day floor for 0DTE, not exact minutes to exchange expiry. Same-date contracts at/after 16:00 New York are conservatively excluded.',
                'Volume comes from Alpaca daily historical bars requested through a delayed cutoff; missing bars stay unavailable. It is not latest-trade size, sweep identification or aggressor flow.',
            ] + volume_warnings}
        return {'spot': spot, 'chains': chains, 'provenance': provenance, 'asof_date': today}
