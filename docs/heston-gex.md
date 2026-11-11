# Historical BSM vs Heston GEX

Open **The Greeks → History → Run analysis → BSM vs Heston → Run comparison**.
This is a separate historical research lab. The live Alpaca dashboard, existing
Historical Surfaces IV renderer and historical BSM backtests retain their models.
No provider imports or credits are triggered by comparison. A local archive is required.

## Model and universe

`python/heston_research.py` uses pinned QuantLib 1.40, HestonBlackVolSurface and
Black pricing to recover Heston prices at exact remaining year fractions. Gamma
comes from repricing Heston after spot bumps with all five parameters fixed;
it is **not** BSM gamma evaluated at Heston implied volatility. Explicit curve
reference dates avoid changing QuantLib's global evaluation date.

The original replay is reconstructed before any Heston expiry selection. Retain
7–90 remaining calendar days, strikes within 20% of common spot, absolute BSM
delta 0.02–0.98. Both comparison models use exactly these contracts, dated OI,
spot and rate/dividend assumptions. This deliberately excludes 0DTE and tails.
The analysis-level min/max DTE, weekday and quote filters still apply first.
Displayed OI coverage is relative to the reconstructed BSM replay, not the raw
provider universe. Max pain is also for this selected research inventory, so it
can differ from the wider Historical Surfaces inventory.

## Calibration

Select up to ten evenly spaced OTM quotes per actual expiry. Require at least
20 quotes, two expiries and eight distinct strikes. Minimize price errors divided
by `max(half bid–ask spread, $0.01, spot * 0.0001)` with SciPy bounded least squares,
two deterministic starting points, max 90 evaluations per start. Choose the
lowest-cost converged result. A failed fit never substitutes BSM as Heston.

Parameter order is v0, kappa, theta, xi, rho. Bounds are respectively
`[0.0025,1]`, `[0.05,15]`, `[0.0025,1]`, `[0.02,2]`, `[-0.95,0.95]`.
Initial variance uses squared median sample IV. Two starts are an optimization
check, not posterior samples, uncertainty bands or guaranteed global optimality.
Parameters near bounds and negative Feller margin are reported. The Feller
condition is sufficient for strict variance positivity, not a prerequisite for
valid Heston option pricing.

Price RMSE and fraction inside bid–ask use all eligible rows. Held-out quote RMSE
uses rows outside the calibration sample from the **same capture**, not a temporal
out-of-sample test. Less than 50% inside spread generates a Fit warning. Optimizer
convergence by itself says nothing about fit adequacy or predictive performance.

## Gamma, GEX and levels

At captured spot, central price differences use 0.10% and 0.05% spot bumps; the
refined gamma is published only if finite, nonnegative within numerical tolerance,
and the discrepancy relative to `max(abs(gamma), 1e-6)` is <=5%. A failed row
withholds the entire comparison rather than silently changing its universe.

`GEX = gamma * assumed_sign * OI * 100 * spot² * 0.01`, USD per 1% move.
Assumed sign is call-positive/put-negative, **not observed dealer positions**.
BSM freezes each contract IV. Heston freezes calibrated parameters and reprices
at each spot. Call/put gamma parity allows grouping identical expiry/strike/time
rows for the Heston sweep. Neither model recalibrates during the sweep.

Both curves use 81 shared points from 50% to 150% of captured spot. Gamma flip is
the nearest strict zero crossing with linear interpolation, an approximate level;
zero tangencies and boundaries without crossing do not create a flip. Missing
crossing is null. Walls are maxima of side GEX. Max pain is OI payout minimization
for a single selected expiry, null for multiple expiries, identical between models.
Heston vanna/charm are not calculated or exported under Heston labels.

## Execution and API

POST `/api/greeks/marketdata/heston-comparison` takes the existing Analysis fields,
single session, captured_at and actual expiries. Reject changed capture with 409
and ineligible/empty expiry selection with 422. Reconstruct full replay before
selection; calibrate on the full eligible research universe and filter only the
result. Expiry choices therefore do not refit a different model.

The server caches six comparisons keyed by full reconstructed inputs and research
settings. A nonblocking lock prevents concurrent native pricing and unbounded
CPU queues. Cached results and model switching consume no provider credits.
Calibration checks a 45-second budget; full sweep checks an 80-second budget
between operations. These are cooperative bounds, not hard native-call interrupts.
Changing scope or unmounting aborts client consumption; an already-running server
calculation may finish within its bound and populate cache. No paid requests occur.

UI requires explicit Run comparison and invalidates results on request changes.
BSM/Heston/Compare switching is entirely local once a result is loaded. Export
includes model version, archive capture, filters, calibration parameters, both
exposures, curves and warnings. It does not expose provider credentials.

## Interpretation

Both engines approximate American stock/ETF options as European with continuous
dividend yield; early exercise and discrete dividends are not modeled. Heston
has stochastic variance but no price jumps, and this implementation excludes
very short maturities. Calibration uses latest available archived capture, with
the vintage and OI limitations in [MarketData history](marketdata-history.md).
Risk-neutral parameters are pricing parameters, not physical return probabilities,
realized-volatility forecasts, Bayesian posteriors or automatic trade signals.

References: [QuantLib option engines](https://quantlib-python-docs.readthedocs.io/en/latest/pricing_engines/options.html),
[Cui et al., Heston calibration](https://arxiv.org/abs/1511.08718).

Validation: `python/.venv/Scripts/python.exe -m unittest test_heston_research test_marketdata_history`
from the python directory using the corresponding local executable path.
Tests cover native analytic price agreement, put-call parity, constant-variance
limit, gamma convergence, no fabricated crossings, real synthetic-chain fitting,
shared OI/scope, cache invalidation and capture guards. Synthetic fixtures never
enter the live archive. Local archived SPY verification consumes no provider credits.
