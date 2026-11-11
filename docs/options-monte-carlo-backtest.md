# Rolling Monte Carlo options backtest

The Greeks → History → MarketData → Options Strategy Lab includes a separate
**Monte Carlo calibration** research view. It evaluates whether a simulated P&L
distribution for manually selected exact contracts contains their later archived
liquidation result. It does not select trades, roll contracts, compound account
equity or establish a strategy edge.

## Workflow and data boundary

1. Explicitly import the required MarketData EOD chains and stock candles. Imports
   remain limited, credit-consuming user actions.
2. Run MarketData analysis, open one archived entry date, choose one actual expiry
   and build up to four same-expiry strategies in Options Strategy Lab.
3. Select **Monte Carlo calibration**, configure the forecast horizon, trailing
   sample, constant IV tenor, moving-block length, paths and deterministic seed.
4. Run the backtest. This request reads only the local immutable archive. It never
   contacts the provider, imports missing dates or spends credits.

The selected exact OCC symbols remain fixed. Every eligible session from the
selected entry through the backtest end is an independent hypothetical forecast
origin. Its target is the configured later XNYS exchange session. Origins can
overlap and do not represent a sequence of funded trades.

Historical captures are first-captured local records, not certified point-in-time
vendor vintages. Upstream revisions may already be present when a date is first
downloaded.

## Prequential chronology

At origin `D`, the calibration sample can end at `D` and cannot use any later
observation. A joint factor shock exists only when two adjacent XNYS sessions both
have:

- valid unadjusted regular-session stock closes; and
- valid constant-tenor ATM IV references.

The stock factor is the simple close-to-close return. The IV factor is the change
in ATM IV in percentage points. Missing prices, chains, paired strikes or sessions
are never filled, interpolated or bridged. The trailing window counts valid paired
observations, not calendar days.

For each session, the IV reference selects the actual expiry nearest the requested
tenor within its tolerance. The entire eligible archived chain is reconstructed
before expiry selection. A reference requires a call and put at the same nearest
strike within 2% of the reconstructed common spot; their midpoint-derived IVs are
combined by equal-weight RMS.

## Joint moving-block bootstrap

The v1 factor model resamples contiguous blocks of historical
`(underlying return, IV change)` rows with replacement. Pairing is preserved, so a
return can never be combined with another day's IV shock. Blocks are concatenated
to the 1, 5 or 10-session forecast horizon.

Spot compounds the sampled simple returns. Every selected leg starts from its own
origin reconstructed IV and receives the same cumulative IV-factor shift. This
keeps the origin smile/skew difference fixed; it is not a stochastic-volatility or
surface-dynamics model.

The default model uses 20,000 paths, 60 trailing paired observations, a 20-row
minimum, 30-DTE IV with ±7-day tolerance, a five-row block and seed 7. Bounds are
enforced by the API. All strategies share the identical factor draws at each
origin.

Nonpositive simulated spot and IV outside `(0.001%, 500%]` invalidate a path.
Values are never clipped. A bounded deterministic oversample attempts to replace
rejected paths; an origin is unavailable when fewer than 90% of requested paths
remain valid. Requested, attempted, valid and rejected counts are exported.

## Full option repricing and realized P&L

Each simulated target performs full European BSM repricing using:

- simulated target spot;
- each leg's origin IV plus the common simulated IV shift;
- exact remaining calendar time at the target exchange close;
- the selected constant rate and continuous dividend-yield assumptions.

This is not a delta/gamma approximation. Signed quantities, the 100-share
multiplier and round-trip per-contract fees are applied to every strategy.

Origin entry pricing follows the Strategy Lab setting. Bid/ask mode buys at ask
and sells at bid. Because a simulation has no future order book, its liquidation
uses the origin half-spread as a frozen execution haircut around the theoretical
BSM value. Long positions exit below model value and short positions above it;
option values are not made negative. Midpoint mode has no haircut and is explicitly
optimistic.

The realized comparison uses the exact symbols at the target archive and reverses
the quote direction: long positions sell at bid and short positions buy at ask.
If any leg is missing, duplicated, invalid, too wide or outside the EOD timestamp
window, the whole strategy realization is null. A nearby contract or date is never
substituted. Expiry EOD is not treated as an observed liquidation quote.

## Diagnostics

Each valid origin reports mean/median P&L, standard deviation, Monte Carlo standard
error, 1/5/25/50/75/95/99 percentiles, 95% VaR and CVaR, model-conditioned
probability of loss, observed percentile/PIT and central 50/80/95% membership.

Aggregate calibration includes:

- evaluated, model-unavailable and missing-realization counts;
- q05 breach rate;
- empirical central 50/80/95% coverage;
- mean PIT and a fixed ten-bin PIT histogram;
- mean forecast error; and
- a Beta(1,1) posterior for the q05 breach probability.

The posterior credible interval is an IID diagnostic. It does not correct for the
serial dependence created by overlapping origins. All probabilities are
model-conditioned; the UI does not label them probability of profit or a validated
trading forecast. No Sharpe ratio or equity curve is produced because v1 defines no
non-overlapping allocation rule.

## API and export

`POST /api/greeks/marketdata/strategy-monte-carlo` accepts the normal MarketData
analysis/capture fields, quote/fee assumptions, exact strategies and:

- `backtest_end`
- `horizon_sessions`
- `lookback_observations`
- `minimum_observations`
- `iv_tenor_days` / `iv_tenor_tolerance`
- `block_length`
- `paths`
- `seed`

The response and JSON export include every origin, target, archive scope/capture,
calibration provenance, path diagnostics, model result, realized outcome, aggregate
diagnostics, parameters, version and warnings. Raw simulated path arrays and
credentials are never returned.

## Limitations

- European BSM does not model American early exercise or discrete dividends.
- Assignment, margin, funding, borrow, corporate actions, adjusted deliverables,
  market impact and a future order-book process are absent.
- Fixed origin skew and a common IV shock are deliberately simpler than a fitted
  stochastic-volatility or dynamic-surface model.
- Unadjusted stock returns are not corporate-action reconciled.
- Constant user rate/dividend inputs are not vintage yield or dividend curves.
- Historical service delivery and first-capture revisions prevent a certified
  vintage-correct claim.
- Results describe the chosen contracts and sample. They do not prove causality,
  execution feasibility, live readiness or strategy profitability.

## Verification

From `python/`:

```powershell
.venv\Scripts\python.exe -m unittest test_options_monte_carlo test_options_strategy test_options_price_context test_marketdata_history
```

From `vrp-claude/`:

```powershell
node --test tests/options-monte-carlo.test.cjs tests/options-strategy.test.cjs
npx tsc --noEmit
npm run build
```

Tests use temporary SQLite archives and deterministic seeds. They never write to
the user's real MarketData archive.
