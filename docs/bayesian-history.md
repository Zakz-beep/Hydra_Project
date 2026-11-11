# Bayesian options history research

The Greeks → History → MarketData EOD → **Bayesian Pattern Lab**.
`python/bayesian_history.py` reads the existing immutable local archive only.
`POST /api/greeks/marketdata/bayesian` uses the existing Next proxy/Greeks API.
No provider calls, paid imports, live Alpaca model or trading execution.
The ordinary import/analysis 90-day limit is unchanged; this local research endpoint
accepts up to 730 calendar days. Gaps and scope availability remain explicit.

## Hypotheses and features

Each fixed condition tests whether an underlying-price event is more or less frequent
than in the disjoint non-matching group. Unknown conditions are excluded from both.
Six predefined conditions plus one optional AND pair are shown in fixed order,
without optimizing or ranking by posterior performance:

- Positive/negative call-positive, put-negative GEX proxy in the reference expiry.
- OTM put IV minus OTM call IV at nearest absolute 0.25 delta, each within 0.05;
  default threshold 3 IV percentage points. No interpolation or fabricated wings.
- Short ATM IV minus reference ATM IV, default threshold 1 IV percentage point.
  Short actual expiry is nearest 7 calendar DTE within 3 days, strictly before reference.
- Spot within a configurable absolute percentage distance of the reference call/put
  GEX wall (default 0.5%). This is proximity, not inferred pinning or dealer activity.

Reference expiry is nearest 30 calendar DTE by default, tolerance 7 days, earlier date
breaking ties. Each expiry needs at least 10 eligible contracts by default. Universe
contract/OI-coverage and quote filters also apply. ATM is the shared paired call/put
strike within 2% of chain common spot, equal-weight RMS IV. The observed expiry/DTE
can vary; this is not a constant-maturity surface. Reconstruction uses the original
analysis universe before expiry selection, as in other historical labs. All IV/Greeks
are locally reconstructed European BSM with assumed constant r/q; American exercise,
discrete dividends and exact OI observation timestamps remain limitations.

Only compact extracted features are cached (512 entries), keyed by ticker/date,
capture, import scope, raw-body SHA256 and feature/reconstruction settings. Raw
chains are not retained in the cache. Exports retain selected captures and hashes.

## Event targets and chronology

Signal date is D EOD. Outcome starts at the **next XNYS session open**, ends at the
H-th subsequent session close, H=1…20. Targets are:

- Return strictly greater than a positive/zero threshold (default 0%).
- Return strictly below its negative threshold. Equality is a failure, not a dropped tie.
- Absolute return above a multiple of the entry-known ATM IV scale proxy:
  `IV_D * sqrt((target_close - next_open).seconds / (365*86400))`.
  The reference expiry must cover target end. This is not forward realized volatility,
  a calibrated confidence band or a probability of option profit.

Return is `target_close / next_open - 1`. All intervening archived OHLC sessions
must pass positive, finite, ordered OHLC/date validation. No filling or bridging gaps.
Outcome end beyond the chosen as-of/end date is pending, even if later prices exist.
Prices after this date are not queried. Session capture times are retained.

Candidates occur every H exchange sessions, anchored to the first exchange session
of the selected window. Missing data never shift the sampling grid. Targets therefore
do not overlap. This reduces one source of dependence but does not establish IID
observations; serial dependence, common market shocks and regime change remain.
Changing the window start can change the sampling phase and should be sensitivity-tested.

## Posterior and comparison

Configurable prior mean m and strength k give alpha=m*k, beta=(1-m)*k.
Default is Beta(1,1). With s successes, f failures:
`posterior = Beta(alpha+s, beta+f)`; display its mean and 95% equal-tail credible interval.
Zero observations retain the prior and are explicitly labeled **Prior only**.

Matched and control posteriors use the same prior. The all-observation posterior is
descriptive only; lift compares the two **disjoint** groups, never matched versus
its own containing baseline. Mean lift, 95% posterior difference interval,
P(lift>0), and P(lift>configurable material threshold) are shown. Difference intervals
use 40,000 independent seeded Beta draws (seed 1709); tail probabilities use SciPy
quadrature of Beta PDF × control CDF. These are conditional model probabilities,
not Bayes factors, causal effects, trade win rates or validation results.

Prior sensitivity repeats the same outcomes at strengths 2, 10, 20 and the selected
strength, holding prior mean fixed. It does not address every prior/model choice.
Verdict is insufficient if either group has fewer than the requested minimum
(default 5); otherwise the difference interval determines exploratory positive,
negative or uncertain association. No group data means comparison unavailable.

## Walk-forward evaluation

At each sampled signal date, use only earlier eligible sampled observations with
**outcome_end < signal_date**. A label ending at the same close is conservatively
not admitted. Predict using the posterior of the currently observed matched/control
group. The baseline uses all matured eligible observations, on the same dates.
Warmup requires at least 10 matured total observations and 5 in the current group
by default. Display all pre-outcome predictions; score only qualifying predictions
whose targets are observed within the selected window.

Report Brier score, log loss, baseline equivalents, Brier skill `1-model/base`,
and five reliability bins with counts. Missing/zero scored samples yield null
metrics, not zero loss. These are raw posterior forecasts; no fitted calibrator.
Warmup thresholds are display/score gates, not proof of statistical sufficiency.

Fixed inputs are applied retrospectively across the selected window. Trying many
patterns or editing thresholds after viewing results creates selection bias;
there is no multiple-testing correction or untouched final holdout. Walk-forward
chronology does not repair revised data or account delivery delays: the MarketData
historical-only plan can deliver a chain after the next open. This is **not a
vintage-correct executable backtest**, option P&L, or automatically validated edge.
No live promotion is implemented. Future Alpaca integration requires feature/feed
compatibility checks, forward shadow evaluation and separately authorized work.

## Verification

From `python`: `.venv/Scripts/python.exe -m unittest test_bayesian_history test_marketdata_history test_options_price_context test_options_strategy`.
Tests use temporary archives only: posterior arithmetic, disjoint controls, missing
features/prices, exchange holidays, fixed sampling, outcome maturity, no future-data
influence on earlier probabilities, expected-move horizon, schema and API checks.
Frontend: TypeScript, production build and responsive browser checks. Input edits
abort pending UI requests and discard old results; cancellation does not guarantee
the server has stopped already-running read-only numerical computation.

Sources: [SciPy Beta distribution](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.beta.html),
[probability evaluation and calibration](https://scikit-learn.org/stable/modules/calibration.html).
