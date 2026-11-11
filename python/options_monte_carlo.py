"""Deterministic local Monte Carlo research for archived option strategies."""
from __future__ import annotations

import math
from collections import Counter
from datetime import date, datetime
from typing import Iterable

import numpy as np
from scipy.stats import beta as beta_distribution


IV_MIN = 0.00001
IV_MAX = 5.0


def constant_tenor_atm(day: dict, tenor_days: int, tolerance_days: int) -> dict | None:
    """Select a paired near-ATM IV from the nearest actual expiry."""
    spot = day.get('spot')
    if spot is None or not math.isfinite(spot) or spot <= 0:
        return None
    reference = date.fromisoformat(day['date'])
    expiries = sorted({row['expiry'] for row in day.get('contracts', [])})
    candidates = []
    for expiry in expiries:
        dte = (date.fromisoformat(expiry)-reference).days
        if abs(dte-tenor_days) <= tolerance_days:
            candidates.append((abs(dte-tenor_days), expiry, dte))
    if not candidates:
        return None
    _, expiry, dte = min(candidates)
    contracts = [row for row in day['contracts'] if row['expiry'] == expiry]
    calls = {row['strike']: row for row in contracts if row['side'] == 'call'}
    puts = {row['strike']: row for row in contracts if row['side'] == 'put'}
    strikes = sorted(set(calls) & set(puts), key=lambda strike: (abs(strike-spot), strike))
    if not strikes or abs(strikes[0]/spot-1) > .02:
        return None
    strike = strikes[0]
    call, put = calls[strike], puts[strike]
    return {
        'expiry': expiry,
        'dte': dte,
        'strike': strike,
        'iv': math.sqrt((call['iv']**2+put['iv']**2)/2),
        'symbols': [call['symbol'], put['symbol']],
        'quote_times': [call['updated'], put['updated']],
    }


def factor_series(conn, ticker: str, start: str, end: str, cfg: dict,
                  tenor_days: int, tolerance_days: int) -> list[dict]:
    """Read aligned stock/constant-tenor-IV values for every XNYS session."""
    from marketdata_history import cached_chain, calendar_for
    from marketdata_model import reconstruct
    from marketdata_provider import chain_rows
    from options_price_context import valid_bar
    import json

    calendar = calendar_for(date.fromisoformat(start).year)
    sessions = [stamp.date().isoformat() for stamp in calendar.sessions_in_range(start, end)]
    result = []
    required_scope = tenor_days+tolerance_days
    for session in sessions:
        reasons = []
        price_record = conn.execute('SELECT captured,body FROM prices WHERE ticker=? AND day=?', (ticker, session)).fetchone()
        bar = valid_bar(json.loads(price_record['body']), session) if price_record else None
        if not price_record:
            reasons.append('missing_stock_price')
        elif not bar:
            reasons.append('invalid_stock_price')
        chain_record = cached_chain(conn, ticker, session, required_scope)
        reference = None
        if not chain_record:
            reasons.append('missing_chain')
        else:
            model_cfg = {**cfg, 'min_dte': 0, 'max_dte': chain_record['scope'], 'weekday': None}
            reconstructed = reconstruct(chain_rows(json.loads(chain_record['body'])), ticker, session,
                                        calendar.session_close(session).to_pydatetime(), model_cfg)
            reference = constant_tenor_atm(reconstructed, tenor_days, tolerance_days)
            if reference is None:
                reasons.append('missing_iv_reference')
        result.append({
            'date': session,
            'previous_session': calendar.previous_session(session).date().isoformat(),
            'close': bar['c'] if bar else None,
            'iv': reference['iv'] if reference else None,
            'iv_reference': reference,
            'price_captured_at': price_record['captured'] if price_record else None,
            'chain_captured_at': chain_record['captured'] if chain_record else None,
            'import_max_dte': chain_record['scope'] if chain_record else None,
            'missing_reasons': reasons,
        })
    return result


def paired_factor_observations(series: Iterable[dict], origin: str, lookback: int) -> dict:
    """Build exact-consecutive joint return/IV shocks ending no later than origin."""
    if lookback < 1:
        raise ValueError('Lookback must be positive.')
    rows = sorted((row for row in series if row['date'] <= origin), key=lambda row: row['date'])
    observations = []
    missing = Counter()
    for previous, current in zip(rows, rows[1:]):
        if current.get('previous_session') != previous['date']:
            missing['nonconsecutive_session'] += 1
            continue
        if previous.get('close') is None or current.get('close') is None:
            missing['missing_underlying_price'] += 1
            continue
        if previous.get('iv') is None or current.get('iv') is None:
            missing['missing_iv_reference'] += 1
            continue
        observations.append({
            'previous_date': previous['date'],
            'date': current['date'],
            'underlying_return': current['close']/previous['close']-1,
            'iv_change_pp': (current['iv']-previous['iv'])*100,
            'previous_price_capture': previous.get('price_captured_at'),
            'price_capture': current.get('price_captured_at'),
            'previous_chain_capture': previous.get('chain_captured_at'),
            'chain_capture': current.get('chain_captured_at'),
            'previous_import_max_dte': previous.get('import_max_dte'),
            'import_max_dte': current.get('import_max_dte'),
        })
    selected = observations[-lookback:]
    return {
        'origin': origin,
        'lookback_observations': lookback,
        'raw_candidate_pairs': max(0, len(rows)-1),
        'valid_paired_observations': len(selected),
        'available_valid_pairs_before_truncation': len(observations),
        'missing_by_reason': dict(missing),
        'calibration_start': selected[0]['previous_date'] if selected else None,
        'calibration_end': selected[-1]['date'] if selected else None,
        'observations': selected,
    }


def _validated_shocks(shocks: np.ndarray) -> np.ndarray:
    rows = np.asarray(shocks, dtype=float)
    if rows.ndim != 2 or rows.shape[1] != 2 or not len(rows):
        raise ValueError('Factor shocks must be a non-empty N×2 array of return and IV-change pairs.')
    if not np.isfinite(rows).all():
        raise ValueError('Factor shocks must be finite.')
    return rows


def _draw_blocks(rows: np.ndarray, horizon: int, block_length: int, paths: int,
                 rng: np.random.Generator) -> np.ndarray:
    if horizon < 1 or paths < 1:
        raise ValueError('Horizon and paths must be positive integers.')
    if block_length < 1 or block_length > horizon or block_length > len(rows):
        raise ValueError('Block length must not exceed the horizon or available observations.')
    blocks = math.ceil(horizon / block_length)
    starts = rng.integers(0, len(rows)-block_length+1, size=(paths, blocks))
    offsets = np.arange(block_length)
    sampled = rows[starts[..., None] + offsets]
    return sampled.reshape(paths, blocks*block_length, 2)[:, :horizon]


def bootstrap_factor_paths(shocks: np.ndarray, horizon: int, block_length: int,
                           paths: int, seed: int) -> np.ndarray:
    """Sample paired return/IV rows in contiguous moving blocks."""
    rows = _validated_shocks(shocks)
    return _draw_blocks(rows, horizon, block_length, paths, np.random.default_rng(seed))


def simulate_factor_paths(origin_spot: float, origin_ivs: np.ndarray, shocks: np.ndarray,
                          horizon: int, block_length: int, paths: int, seed: int) -> dict:
    """Create factor paths, rejecting impossible spot/IV states without clipping."""
    rows = _validated_shocks(shocks)
    ivs = np.asarray(origin_ivs, dtype=float)
    if not np.isfinite(origin_spot) or origin_spot <= 0:
        raise ValueError('Origin spot must be positive and finite.')
    if ivs.ndim != 1 or not len(ivs) or not np.isfinite(ivs).all() or np.any((ivs <= IV_MIN) | (ivs > IV_MAX)):
        raise ValueError('Origin IVs must be finite and inside the supported range.')
    if paths < 1:
        raise ValueError('Paths must be positive.')

    rng = np.random.default_rng(seed)
    max_attempts = math.ceil(paths / .9)
    attempted = 0
    accepted_spots: list[np.ndarray] = []
    accepted_iv_shifts: list[np.ndarray] = []
    valid_count = 0
    while valid_count < paths and attempted < max_attempts:
        batch = min(paths-valid_count, max_attempts-attempted)
        sampled = _draw_blocks(rows, horizon, block_length, batch, rng)
        spots = origin_spot*np.cumprod(1+sampled[:, :, 0], axis=1)
        shifts = np.cumsum(sampled[:, :, 1], axis=1)
        path_ivs = ivs[None, None, :] + shifts[:, :, None]/100
        valid = (np.isfinite(spots).all(axis=1) & (spots > 0).all(axis=1)
                 & np.isfinite(path_ivs).all(axis=(1, 2))
                 & (path_ivs > IV_MIN).all(axis=(1, 2))
                 & (path_ivs <= IV_MAX).all(axis=(1, 2)))
        if valid.any():
            accepted_spots.append(spots[valid])
            accepted_iv_shifts.append(shifts[valid])
            valid_count += int(valid.sum())
        attempted += batch

    if accepted_spots:
        spot_result = np.concatenate(accepted_spots)[:paths]
        shift_result = np.concatenate(accepted_iv_shifts)[:paths]
    else:
        spot_result = np.empty((0, horizon), dtype=float)
        shift_result = np.empty((0, horizon), dtype=float)
    valid_count = len(spot_result)
    return {
        'available': valid_count >= math.ceil(paths*.9),
        'requested_paths': paths,
        'attempted_paths': attempted,
        'valid_paths': valid_count,
        'rejected_paths': attempted-valid_count,
        'spots': spot_result,
        'iv_shifts_pp': shift_result,
    }


def distribution_metrics(pnl: np.ndarray, observed: float | None = None) -> dict:
    """Summarize a simulated P&L distribution and an optional realized value."""
    values = np.asarray(pnl, dtype=float)
    if values.ndim != 1 or not len(values) or not np.isfinite(values).all():
        raise ValueError('P&L distribution must be a non-empty finite vector.')
    probabilities = np.array([.01, .025, .05, .10, .25, .50, .75, .90, .95, .975, .99])
    points = dict(zip(probabilities, np.quantile(values, probabilities)))
    q05 = float(points[.05])
    losses = values[values <= q05]
    probability_of_loss = float(np.mean(values < 0))
    result = {
        'mean': float(np.mean(values)),
        'median': float(points[.50]),
        'standard_deviation': float(np.std(values, ddof=1)) if len(values) > 1 else 0.0,
        'mean_mc_se': float(np.std(values, ddof=1)/math.sqrt(len(values))) if len(values) > 1 else 0.0,
        'quantiles': {f'q{int(p*100):02d}': float(points[p]) for p in (.01, .05, .25, .50, .75, .95, .99)},
        'var_95': max(0.0, -q05),
        'cvar_95': max(0.0, -float(np.mean(losses))),
        'probability_of_loss': probability_of_loss,
        'probability_of_loss_mc_se': math.sqrt(probability_of_loss*(1-probability_of_loss)/len(values)),
        'observed_percentile': None,
        'q05_breach': None,
        'central_50_contains_observed': None,
        'central_80_contains_observed': None,
        'central_95_contains_observed': None,
    }
    if observed is not None:
        if not math.isfinite(observed):
            raise ValueError('Observed P&L must be finite when supplied.')
        result.update(
            observed_percentile=float(np.mean(values <= observed)),
            q05_breach=bool(observed < points[.05]),
            central_50_contains_observed=bool(points[.25] <= observed <= points[.75]),
            central_80_contains_observed=bool(points[.10] <= observed <= points[.90]),
            central_95_contains_observed=bool(points[.025] <= observed <= points[.975]),
        )
    return result


def calibration_metrics(rows: Iterable[dict], total_origins: int | None = None,
                        unavailable_origins: int = 0) -> dict:
    """Aggregate forecast diagnostics without treating missing realizations as failures."""
    records = list(rows)
    evaluated = [row for row in records if row.get('observed_pnl') is not None and row.get('observed_percentile') is not None]
    missing = sum(row.get('observed_pnl') is None and not row.get('model_unavailable', False) for row in records)
    total = len(records) if total_origins is None else total_origins
    breaches = sum(bool(row['q05_breach']) for row in evaluated)
    count = len(evaluated)
    pits = np.asarray([row['observed_percentile'] for row in evaluated], dtype=float)
    histogram = np.histogram(pits, bins=np.linspace(0, 1, 11))[0].tolist() if count else [0]*10
    alpha, beta = 1+breaches, 1+count-breaches
    errors = [row['observed_pnl']-row.get('forecast_mean', row.get('mean', 0.0)) for row in evaluated]
    observed = [row['observed_pnl'] for row in evaluated]
    return {
        'total_origins': total,
        'evaluated_origins': count,
        'unavailable_origins': unavailable_origins,
        'missing_realization_origins': missing,
        'mean_realized_pnl': float(np.mean(observed)) if count else None,
        'median_realized_pnl': float(np.median(observed)) if count else None,
        'mean_forecast_error': float(np.mean(errors)) if count else None,
        'q05_breaches': breaches,
        'q05_breach_rate': breaches/count if count else None,
        'central_50_coverage': float(np.mean([row['central_50_contains_observed'] for row in evaluated])) if count else None,
        'central_80_coverage': float(np.mean([row['central_80_contains_observed'] for row in evaluated])) if count else None,
        'central_95_coverage': float(np.mean([row['central_95_contains_observed'] for row in evaluated])) if count else None,
        'mean_pit': float(np.mean(pits)) if count else None,
        'pit_histogram': histogram,
        'q05_breach_posterior': {
            'prior': 'Beta(1,1)',
            'alpha': alpha,
            'beta': beta,
            'mean': alpha/(alpha+beta),
            'lower_95': float(beta_distribution.ppf(.025, alpha, beta)),
            'upper_95': float(beta_distribution.ppf(.975, alpha, beta)),
            'iid_limitation': True,
        },
    }


def _origin_snapshot(conn, entry_day: dict, session: str, cfg: dict,
                     selected: dict[str, dict]) -> tuple[dict[str, dict], dict, str | None]:
    from marketdata_history import cached_chain, calendar_for
    from marketdata_model import reconstruct
    from marketdata_provider import chain_rows
    import json

    if session == entry_day['date']:
        contracts = {row['symbol']: row for row in entry_day['contracts'] if row['symbol'] in selected}
        provenance = {'captured_at': entry_day['captured_at'], 'import_max_dte': entry_day.get('import_max_dte')}
        return contracts, provenance, None if len(contracts) == len(selected) else 'Selected entry contract is missing from the captured replay.'
    expiry = next(iter(selected.values()))['expiry']
    required_scope = max(1, (date.fromisoformat(expiry)-date.fromisoformat(session)).days)
    record = cached_chain(conn, cfg['ticker'], session, required_scope)
    if record is None:
        return {}, {'captured_at': None, 'import_max_dte': None}, 'No archive covers the selected expiry at this origin.'
    calendar = calendar_for(date.fromisoformat(session).year)
    model_cfg = {**cfg, 'min_dte': 0, 'max_dte': record['scope'], 'weekday': None}
    day = reconstruct(chain_rows(json.loads(record['body'])), cfg['ticker'], session,
                      calendar.session_close(session).to_pydatetime(), model_cfg)
    contracts = {row['symbol']: row for row in day['contracts'] if row['symbol'] in selected}
    provenance = {'captured_at': record['captured'], 'import_max_dte': record['scope']}
    reason = None if len(contracts) == len(selected) else 'One or more selected contracts lack a valid origin quote/IV.'
    return contracts, provenance, reason


def _target_marks(conn, ticker: str, session: str, selected: dict[str, dict],
                  max_spread_pct: float) -> tuple[dict[str, dict], dict, str | None]:
    from marketdata_history import cached_chain, calendar_for
    from marketdata_provider import chain_rows
    from options_strategy import valid_mark
    import json

    expiry = next(iter(selected.values()))['expiry']
    required_scope = max(1, (date.fromisoformat(expiry)-date.fromisoformat(session)).days)
    record = cached_chain(conn, ticker, session, required_scope)
    if record is None:
        return {}, {'captured_at': None, 'import_max_dte': None}, 'No archive covers the selected expiry at the target session.'
    calendar = calendar_for(date.fromisoformat(session).year)
    close = calendar.session_close(session).to_pydatetime()
    marks = {}
    seen = set()
    duplicates = set()
    for row in chain_rows(json.loads(record['body'])):
        symbol = row.get('optionSymbol')
        if symbol not in selected:
            continue
        if symbol in seen:
            duplicates.add(symbol)
        seen.add(symbol)
        if row.get('underlying') != ticker:
            continue
        mark = valid_mark(row, selected[symbol], session, close, max_spread_pct)
        if mark:
            marks[symbol] = mark
    for symbol in duplicates:
        marks.pop(symbol, None)
    reason = None if len(marks) == len(selected) else 'One or more exact contracts lack a valid target liquidation quote.'
    return marks, {'captured_at': record['captured'], 'import_max_dte': record['scope']}, reason


def _observed_strategy_pnl(spec: dict, origin_contracts: dict[str, dict], target_marks: dict[str, dict],
                           cfg: dict) -> tuple[float | None, float | None, list[str]]:
    from options_strategy import premium

    missing = [leg['symbol'] for leg in spec['legs'] if leg['symbol'] not in origin_contracts or leg['symbol'] not in target_marks]
    if missing:
        return None, None, missing
    gross = 0.0
    contracts = 0
    for leg in spec['legs']:
        origin = origin_contracts[leg['symbol']]
        target = target_marks[leg['symbol']]
        entry_price = premium(origin, leg['quantity'], cfg['pricing'], True)
        exit_price = premium(target, leg['quantity'], cfg['pricing'], False)
        gross += (exit_price-entry_price)*leg['quantity']*100
        contracts += abs(leg['quantity'])
    fees = 2*contracts*cfg['fee_per_contract']
    return gross-fees, gross, []


def _strategy_simulated_pnl(spec: dict, origin_contracts: dict[str, dict], terminal_spot: np.ndarray,
                            terminal_iv_shift_pp: np.ndarray, target_close: datetime, cfg: dict) -> tuple[np.ndarray, float, float]:
    from marketdata_model import price
    from options_strategy import premium

    pnl = np.zeros(len(terminal_spot), dtype=float)
    net_entry_premium = 0.0
    contracts = 0
    for leg in spec['legs']:
        contract = origin_contracts[leg['symbol']]
        quantity = leg['quantity']
        entry_price = premium(contract, quantity, cfg['pricing'], True)
        net_entry_premium += entry_price*quantity*100
        contracts += abs(quantity)
        elapsed_years = max(0.0, (target_close-datetime.fromisoformat(contract['updated'])).total_seconds()/31536000)
        remaining = max(0.0, contract['t']-elapsed_years)
        shifted_iv = contract['iv']+terminal_iv_shift_pp/100
        if remaining <= 1e-12:
            model_value = np.maximum(terminal_spot-contract['strike'] if contract['side'] == 'call'
                                     else contract['strike']-terminal_spot, 0)
        else:
            model_value = price(terminal_spot, contract['strike'], remaining, cfg['rate'],
                                cfg['dividend_yield'], shifted_iv, contract['side'] == 'call')
        if cfg['pricing'] == 'bid_ask':
            half_spread = (contract['ask']-contract['bid'])/2
            simulated_exit = np.maximum(0, model_value-half_spread) if quantity > 0 else model_value+half_spread
        else:
            simulated_exit = model_value
        pnl += (simulated_exit-entry_price)*quantity*100
    round_trip_fees = 2*contracts*cfg['fee_per_contract']
    return pnl-round_trip_fees, net_entry_premium, round_trip_fees


def _calibration_public(calibration: dict) -> dict:
    observations = calibration['observations']
    result = {key: value for key, value in calibration.items() if key != 'observations'}
    result['sample_provenance'] = [{
        key: row[key] for key in (
            'previous_date', 'date', 'previous_price_capture', 'price_capture',
            'previous_chain_capture', 'chain_capture', 'previous_import_max_dte', 'import_max_dte'
        )
    } for row in observations]
    return result


def run_rolling(entry_day: dict, cfg: dict, specs: list[dict]) -> dict:
    """Run a prequential fixed-contract Monte Carlo calibration backtest."""
    from marketdata_history import database, calendar_for

    selected = {row['symbol']: row for row in entry_day['contracts']
                if any(row['symbol'] == leg['symbol'] for spec in specs for leg in spec['legs'])}
    if not selected:
        raise ValueError('No selected contracts are present in the entry replay.')
    expiry = next(iter(selected.values()))['expiry']
    calendar = calendar_for(date.fromisoformat(entry_day['date']).year)
    sessions = [stamp.date().isoformat() for stamp in calendar.sessions_in_range(entry_day['date'], cfg['backtest_end'])]
    horizon = cfg['horizon_sessions']
    origin_targets = list(zip(sessions, sessions[horizon:]))
    strategy_rows = [[] for _ in specs]

    with database() as conn:
        first_chain = conn.execute('SELECT MIN(day) AS day FROM chains WHERE ticker=?', (cfg['ticker'],)).fetchone()['day']
        first_price = conn.execute('SELECT MIN(day) AS day FROM prices WHERE ticker=?', (cfg['ticker'],)).fetchone()['day']
        series_start = max(first_chain, first_price) if first_chain and first_price else entry_day['date']
        series_end = origin_targets[-1][0] if origin_targets else entry_day['date']
        factors = factor_series(conn, cfg['ticker'], series_start, series_end, cfg,
                                cfg['iv_tenor_days'], cfg['iv_tenor_tolerance'])
        for origin_index, (origin, target) in enumerate(origin_targets):
            calibration = paired_factor_observations(factors, origin, cfg['lookback_observations'])
            public_calibration = _calibration_public(calibration)
            origin_contracts, origin_provenance, origin_reason = _origin_snapshot(conn, entry_day, origin, cfg, selected)
            target_marks, target_provenance, target_reason = _target_marks(conn, cfg['ticker'], target, selected, cfg['max_spread_pct'])
            base = {
                'origin_date': origin,
                'target_date': target,
                'calibration': public_calibration,
                'origin_provenance': origin_provenance,
                'target_provenance': target_provenance,
                'path_diagnostics': None,
                'model_unavailable': False,
                'unavailable_reason': None,
                'missing_realization_reason': target_reason,
            }
            if date.fromisoformat(target) >= date.fromisoformat(expiry):
                reason = 'Target is on or after expiry; no observed EOD liquidation comparison is defined.'
                for rows in strategy_rows:
                    rows.append({**base, 'model_unavailable': True, 'unavailable_reason': reason,
                                 'observed_pnl': None, 'observed_gross_pnl': None})
                continue
            if calibration['valid_paired_observations'] < cfg['minimum_observations']:
                reason = f"Only {calibration['valid_paired_observations']} valid paired observations; minimum is {cfg['minimum_observations']}."
                for rows in strategy_rows:
                    rows.append({**base, 'model_unavailable': True, 'unavailable_reason': reason,
                                 'observed_pnl': None, 'observed_gross_pnl': None})
                continue
            valid_specs = [spec for spec in specs if all(leg['symbol'] in origin_contracts for leg in spec['legs'])]
            if not valid_specs:
                reason = origin_reason or 'No strategy has complete origin contracts.'
                for rows in strategy_rows:
                    rows.append({**base, 'model_unavailable': True, 'unavailable_reason': reason,
                                 'observed_pnl': None, 'observed_gross_pnl': None})
                continue
            shocks = np.array([[row['underlying_return'], row['iv_change_pp']] for row in calibration['observations']])
            used_symbols = {leg['symbol'] for spec in valid_specs for leg in spec['legs']}
            factor_paths = simulate_factor_paths(
                origin_contracts[next(iter(used_symbols))]['spot'],
                np.array([origin_contracts[symbol]['iv'] for symbol in sorted(used_symbols)]),
                shocks, horizon, cfg['block_length'], cfg['paths'], cfg['seed']+origin_index,
            )
            diagnostics = {key: factor_paths[key] for key in (
                'available', 'requested_paths', 'attempted_paths', 'valid_paths', 'rejected_paths'
            )}
            target_close = calendar.session_close(target).to_pydatetime()
            for strategy_index, spec in enumerate(specs):
                observed, observed_gross, missing = _observed_strategy_pnl(spec, origin_contracts, target_marks, cfg)
                row_base = {**base, 'path_diagnostics': diagnostics, 'observed_pnl': observed,
                            'observed_gross_pnl': observed_gross, 'missing_symbols': missing}
                if spec not in valid_specs:
                    strategy_rows[strategy_index].append({**row_base, 'model_unavailable': True,
                                                         'unavailable_reason': origin_reason or 'Strategy origin mark is incomplete.'})
                    continue
                if not factor_paths['available']:
                    strategy_rows[strategy_index].append({**row_base, 'model_unavailable': True,
                                                         'unavailable_reason': 'Fewer than 90% of requested factor paths remained valid.'})
                    continue
                pnl, entry_premium, fees = _strategy_simulated_pnl(
                    spec, origin_contracts, factor_paths['spots'][:, -1],
                    factor_paths['iv_shifts_pp'][:, -1], target_close, cfg,
                )
                metrics = distribution_metrics(pnl, observed)
                strategy_rows[strategy_index].append({**row_base, **metrics, 'origin_entry_premium': entry_premium,
                                                     'round_trip_fees': fees})

    strategies = []
    for spec, rows in zip(specs, strategy_rows):
        unavailable = sum(row.get('model_unavailable', False) for row in rows)
        strategies.append({
            'name': spec['name'],
            'legs': spec['legs'],
            'origins': rows,
            'aggregate': calibration_metrics(rows, len(origin_targets), unavailable),
        })
    return {
        'version': 'historical-options-monte-carlo-v1',
        'date': entry_day['date'],
        'captured_at': entry_day['captured_at'],
        'expiry': expiry,
        'parameters': cfg,
        'strategies': strategies,
        'warnings': [
            'Rolling origins are overlapping model-evaluation forecasts for fixed exact contracts, not sequential trades or an equity curve.',
            'Joint close-to-close underlying returns and constant-tenor ATM IV changes are sampled only from observations available by each origin. Missing sessions are not filled.',
            'Simulated exits use European BSM and, in bid/ask mode, a frozen origin half-spread execution proxy. Observed P&L uses exact archived reverse-side quotes and round-trip fees.',
            'Probabilities, VaR, CVaR, coverage and the Beta breach posterior are model-conditioned diagnostics. The posterior uses an IID approximation despite overlapping origins.',
            'Historical captures may include provider revisions first observed later; this is not a certified vintage-correct backtest. No live fill, assignment, margin or strategy edge is claimed.',
        ],
    }
