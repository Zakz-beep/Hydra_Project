# Spec: Rolling Monte Carlo Options Backtest

## Objective

Add a local-only rolling forecast backtest to **Greeks → History → MarketData →
Options Strategy Lab**. A user selects one to four existing same-expiry strategies
made from archived standard 100-share contracts. The engine evaluates repeated
forecast origins from the selected entry session through the requested backtest
end, using only archive observations available on or before each origin.

This feature measures whether a Monte Carlo distribution was calibrated to the
later exact-contract liquidation P&L. It is not an automated strategy selector,
a compounded trading backtest, a certified point-in-time study, or evidence that
the strategy has an edge.

### User workflow

1. Explicitly import the required EOD option-chain and stock-price history.
2. Select an archived entry session, actual expiry and exact strategy legs in the
   existing Options Strategy Lab.
3. Configure a backtest end, forecast horizon, trailing calibration window,
   constant-tenor IV reference, bootstrap block length, path count and seed.
4. Click **Run Monte Carlo backtest**. The request reads only the local archive;
   it never imports data or spends provider credits.
5. Inspect distribution diagnostics by origin and aggregate calibration results,
   then optionally export the complete research JSON.

### Meaning of “rolling”

The selected exact contracts remain fixed. Every eligible archived session is an
independent forecast origin at which the same signed legs are hypothetically
entered again using that session's validated quote. The realized observation is
their liquidation P&L at the exact exchange-session horizon. Origins may overlap.
The result therefore evaluates repeated forecasts for a fixed contract set; it
does not represent one continuously held position, sequential account equity, or
automatic rolling into newly selected contracts.

## Methodology Contract

### Chronology and archive boundaries

- Origin `D` uses stock closes and reconstructed option observations no later than
  `D` EOD. Its target is the `h`-th later XNYS exchange session, never a calendar-
  day approximation.
- Calibration observations are trailing paired one-session shocks whose second
  timestamp is no later than `D`. No target-session or later value may influence
  the origin distribution.
- Every stock return requires two valid consecutive archived sessions. Every IV
  shock requires valid reference IV on the identical pair of sessions. The joint
  observation exists only when both are present; prices, IVs and sessions are
  never forward-filled, interpolated or bridged.
- Entry and target marks track the exact selected symbols. They retain the same
  standard root, side, strike and expiry validation and the same EOD timestamp and
  spread filters as the existing strategy history. A missing/invalid leg makes
  that origin or realized target unavailable for that strategy.
- Expiry EOD is not an observed liquidation quote. An origin whose target is on or
  after the selected expiry has no observed backtest result and is excluded from
  aggregate calibration statistics.
- Capture IDs and selected cache scopes are recorded for origins, targets and
  calibration sessions. The engine uses the narrowest cached scope covering the
  needed contract/tenor and rejects stale entry capture requests.
- The archive may contain provider revisions first observed after the historical
  date. Results retain the existing non-vintage-correct limitation.

### Joint historical factor sample

The v1 real-world factor model is a moving-block bootstrap over paired daily
observations:

1. Underlying shock: unadjusted regular-session close-to-close simple return.
2. IV shock: change in a constant-tenor ATM IV reference, expressed in percentage
   points.

For each historical session, the IV reference uses the actual expiry nearest the
configured tenor within the configured tolerance. It requires a common call/put
strike within 2% of that session's reconstructed common spot. The call/put IVs are
combined by equal-weight RMS, matching the existing expected-move reference. The
original chain is reconstructed before tenor/expiry selection, so common spot and
eligibility do not change with the reference filter.

The default settings are:

- horizon: 5 exchange sessions; choices 1, 5 or 10;
- trailing calibration window: 60 paired observations; allowed 20–120;
- minimum paired observations: 20;
- IV tenor: 30 calendar DTE with ±7-day tolerance;
- moving-block length: 5 observations; allowed 1–10 and no greater than horizon
  or available paired observations;
- paths: 20,000; allowed 1,000–100,000;
- deterministic integer seed: 7 by default.

The trailing window counts valid paired factor observations, not raw calendar or
exchange sessions. Missing sessions stay visible in calibration diagnostics. A
forecast origin with fewer than the configured minimum observations is explicitly
unavailable and is not silently replaced by a shorter model.

For each path, overlapping historical blocks are sampled with replacement and
concatenated until the horizon is reached. The spot path compounds the sampled
simple returns. The leg-IV path adds the sampled constant-tenor IV changes to each
leg's reconstructed origin IV, preserving the origin smile/skew as a fixed spread
around the common IV factor.

No simulated spot or IV is clamped. A path producing nonpositive spot or an IV
outside the supported `(0.001%, 500%]` range is invalid and excluded. The engine
attempts a bounded deterministic oversample; an origin is unavailable unless at
least 90% of requested paths are valid. Requested, attempted, valid and rejected
path counts are returned.

### Repricing and P&L

- Each origin reconstructs the selected exact contracts from that session's
  midpoint using the existing European BSM assumptions, configured constant rate
  and continuous dividend yield.
- Every simulated horizon uses full European BSM repricing with the exact remaining
  calendar time at the target session close. It does not use a delta/gamma P&L
  approximation.
- At zero remaining time only intrinsic value is used, although expiry EOD remains
  unavailable as an observed comparison.
- Signed integer contract quantities and the 100-share multiplier are preserved.
- Origin entry pricing uses the selected existing mode: buy at ask/sell at bid, or
  midpoint. The realized target reverses that direction using the exact archived
  target bid/ask or midpoint.
- A simulation has no future order book. In bid/ask mode, simulated liquidation
  applies each leg's origin half-spread as a frozen execution haircut around the
  BSM value (long exits below model value; short exits above it, with nonnegative
  option prices). This proxy and its limitation are explicit in UI/export. Midpoint
  mode applies no spread haircut and remains explicitly optimistic.
- Round-trip fees use the existing per-contract-per-side configuration. Simulated
  and realized P&L use the same entry prices and fees.
- American exercise, assignment, margin, funding, borrow, discrete dividends,
  corporate actions, adjusted deliverables and market impact remain unmodeled.

### Origin and aggregate outputs

For every strategy/origin pair with a valid model, return:

- origin and target sessions plus their capture/scope provenance;
- calibration start/end, raw candidate count, valid paired count and missing
  reasons;
- requested/valid/rejected path counts and seed;
- mean, median, standard deviation and mean Monte Carlo standard error;
- P&L quantiles at 1%, 5%, 25%, 50%, 75%, 95% and 99%;
- 95% VaR as the nonnegative loss magnitude `max(0, -q05)`;
- 95% CVaR/expected shortfall as the nonnegative magnitude of the mean P&L at or
  below `q05`;
- model-conditioned probability of loss and its binomial Monte Carlo standard
  error;
- observed exact-contract liquidation P&L when available;
- observed percentile/PIT using the empirical simulated CDF;
- flags for q05 breach and membership in central 50%, 80% and 95% intervals.

Aggregate results use only origins with both a valid forecast and observed target:

- evaluated, unavailable and missing-realization origin counts;
- mean/median realized P&L and mean forecast error;
- q05 breach count/rate;
- central 50%, 80% and 95% empirical coverage;
- mean PIT and a fixed ten-bin PIT histogram;
- Beta(1,1) posterior mean and equal-tail 95% credible interval for the q05 breach
  probability, explicitly labeled as an IID diagnostic that ignores overlapping
  origins and serial dependence.

The dashboard must say **model-conditioned probability of loss**, never present it
as a calibrated probability of profit. No aggregate equity curve, Sharpe ratio or
strategy ranking is produced in v1 because rolling forecast origins overlap and
do not define a trade-allocation rule.

## API and Interface

Add `POST /api/greeks/marketdata/strategy-monte-carlo` through the existing Greeks
API and Next.js proxy. The request reuses the Strategy Lab analysis, capture,
pricing, fee and strategy fields and adds:

```text
backtest_end
horizon_sessions
lookback_observations
minimum_observations
iv_tenor_days
iv_tenor_tolerance
block_length
paths
seed
```

Input limits follow the methodology defaults/ranges above. `backtest_end` must be
a completed date from the selected entry through entry +90 calendar days and no
later than the selected expiry. Strategies remain limited to four, with one to
four distinct, same-expiry exact contracts each and signed integer quantities
within ±100.

The Options Strategy Lab receives a separate **Monte Carlo backtest** view with:

- configuration controls and an explicit Run button;
- aggregate calibration cards;
- observed-P&L-over-forecast-band chart with gaps rather than connected missing
  observations;
- PIT histogram and interval-coverage summary;
- origin table showing target, quantiles, VaR/CVaR, observed P&L, percentile,
  breach state, sample size and data-quality status;
- strategy selector/comparison using the same shared factor draws per origin;
- methodology warnings and research JSON export.

Editing any request input hides the prior result. Requests are cancellable in the
browser; a stale or aborted response cannot overwrite a newer configuration.

## Tech Stack

- Python 3, FastAPI/Pydantic, NumPy/SciPy and `exchange-calendars`.
- Existing SQLite MarketData archive; no schema migration is required for v1.
- Next.js 14, React 18, TypeScript, TailwindCSS and Plotly.
- Existing European BSM and archive-validation helpers are reused where their
  semantics match; shared helpers may be extracted without changing current
  Strategy Lab outputs.

## Commands

From `python/`:

```powershell
.venv\Scripts\python.exe -m unittest test_options_monte_carlo
.venv\Scripts\python.exe -m unittest test_options_monte_carlo test_options_strategy test_options_price_context test_marketdata_history
```

From `vrp-claude/`:

```powershell
node --test tests/options-monte-carlo.test.cjs tests/options-strategy.test.cjs
npx tsc --noEmit
npm run build
```

Runtime verification uses the shared launcher, then the local dashboard:

```powershell
start_dashboard.cmd
```

## Project Structure

```text
docs/options-monte-carlo-backtest.md             methodology/user guide
python/options_monte_carlo.py                    pure factor/bootstrap/repricing engine
python/marketdata_history.py                     validated request model and API route
python/test_options_monte_carlo.py               deterministic unit/API/archive tests
vrp-claude/app/lib/optionsMonteCarlo.ts           request/result types
vrp-claude/app/components/greeks/
  HistoricalStrategyLab.tsx                     view integration and request lifecycle
  OptionsMonteCarloPanel.tsx                     controls and results composition
  OptionsMonteCarloCharts.tsx                    forecast bands and PIT/coverage plots
vrp-claude/tests/options-monte-carlo.test.cjs    source/UI contract tests
```

## Code Style

Python logic remains deterministic and side-effect free below the archive boundary:

```python
def bootstrap_paths(shocks, horizon, block_length, paths, seed):
    """Return deterministic joint spot/IV shock paths without filling gaps."""
    rng = np.random.default_rng(seed)
    # Sampling implementation returns data and explicit rejection diagnostics.
```

TypeScript keeps explicit domain names and nullable unavailable values rather than
sentinel numbers:

```typescript
export interface MonteCarloOrigin {
  originDate: string;
  targetDate: string;
  observedPnl: number | null;
  unavailableReason: string | null;
}
```

Backend JSON fields follow the repository's existing snake_case convention;
frontend transport types mirror them exactly.

## Testing Strategy

Follow red-green-refactor for every behavioral addition.

### Small deterministic tests

- Joint observations require exact consecutive sessions and never bridge gaps.
- Constant-tenor ATM reference reconstructs the original universe before expiry
  selection and requires a paired near-ATM call/put.
- An origin never reads a factor observation or mark after its own EOD cutoff.
- Moving-block draws are deterministic for a seed, preserve paired spot/IV rows,
  produce the requested horizon and do not mutate input.
- Full repricing matches independent BSM values, signed quantity ×100 and fees.
- Bid/ask entry/exit direction and frozen half-spread simulation haircut are correct
  for long and short legs.
- Invalid spot/IV paths are rejected, never clamped, and the 90% validity guard is
  enforced.
- Quantiles, VaR, CVaR, PIT, interval coverage and Beta posterior diagnostics match
  hand-computable fixtures.

### Archive/API integration tests

- Temporary SQLite archives only; tests never touch the user's database.
- Exact-symbol origin/target marks retain capture/scope provenance.
- Missing chain, stock bar, ATM reference, contract leg or target session remains an
  explicit gap and is excluded from aggregate denominators.
- Stale entry capture returns 409; invalid limits, mixed expiry, duplicate/zero legs
  and target on/after expiry return 422.
- The endpoint performs no provider call and creates no archive rows.
- Repeated identical requests with the same seed return identical numeric output.
- Existing strategy/history tests remain unchanged and passing.

### Frontend and runtime tests

- Request controls serialize the documented fields and parameter edits invalidate
  visible results.
- Gaps split plotted series; charts never visually bridge unavailable origins.
- Labels distinguish simulated theoretical distribution from observed archived
  liquidation P&L and disclose the spread proxy.
- JSON export contains inputs, provenance, diagnostics, warnings and no credentials.
- TypeScript, production build and a browser smoke test complete without console or
  network errors.

## Boundaries

### Always

- Use only locally archived observations for Run; preserve exact contract identity,
  timestamp/capture validation, missing data and exchange-session chronology.
- Keep risk-neutral BSM repricing separate from the empirically bootstrapped
  real-world factor distribution.
- Record all model settings, seed, sample sizes, exclusions and provenance.
- Describe probabilities and intervals as model-conditioned diagnostics.

### Ask first

- Add a new dependency, database table, background job or provider request.
- Add automatic contract selection/rolling, strategy optimization, portfolio
  allocation, calendar spreads, American pricing or stochastic-volatility models.
- Increase ordinary import limits or introduce automatic/paid imports.

### Never

- Use future observations in an origin calibration window.
- Forward-fill missing stock, IV or option marks, substitute a nearby contract/date,
  or connect chart lines across gaps.
- Clamp invalid simulated IV/spot paths and count them as valid.
- Call theoretical BSM values observed fills or indicative marks executable prices.
- Claim vintage-correct performance, calibrated probability of profit, causal edge,
  assignment/margin realism or live-trading readiness.
- Expose provider credentials or write test fixtures to the real archive.

## Success Criteria

- A deterministic fixture containing at least three rolling origins proves that no
  origin reads future factor data and that exact-symbol realized P&L uses correct
  bid/ask direction, multiplier and round-trip fees.
- Missing calibration and target data produce visible, attributable gaps without
  reducing chronology or substituting observations.
- At least one hand-computable distribution fixture verifies all documented risk
  and calibration metrics.
- The UI runs multiple selected strategies from one request and compares them using
  identical factor draws per origin.
- API and export expose complete parameters, archive provenance, path rejection
  counts and methodology warnings.
- Focused backend/frontend tests, existing Strategy Lab regressions, TypeScript and
  production build pass.
- Browser verification confirms the Run/edit/cancel/export workflow and no bridged
  chart gaps.

## Open Questions

None for v1. Automatic contract rolling, stochastic-volatility calibration,
regime-conditioned bootstrap and non-overlapping trade/equity backtests are
explicit follow-up capabilities, not hidden extensions of this specification.
