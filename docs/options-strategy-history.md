# Historical options strategy simulator

The Greeks → History → MarketData → select an archived entry date → Run analysis
→ **Options Strategy Lab**. Compare up to four manually chosen strategies, each
with one to four distinct standard 100-share contracts of one common actual expiry.
Templates cover long/short straddle and strangle, bull call, bear put, iron condor,
long call and long put. Templates use available contracts only and remain editable.
Expiry changes reset the template inventory. No order execution is included.

The separate **Monte Carlo calibration** view performs a rolling prequential
distribution backtest for the same fixed exact contracts. It does not replace the
observed liquidation history or create an equity curve. Read
[Rolling Monte Carlo options backtest](options-monte-carlo-backtest.md) before
changing its chronology, bootstrap, repricing, calibration metrics or UI labels.

## Entry and observed P&L

Entry is a manual hypothetical EOD mark using the captured replay and its quality
filters. This is not a signal strategy that could observe EOD information and fill
at the same close. It is separate from the existing next-session underlying-return
GEX backtest. Historical service delivery and first-capture revisions do not form
a certified vintage-correct backtest; see [MarketData methodology](marketdata-history.md).

Bid/ask mode buys at ask and sells at bid. Liquidation reverses that direction.
Midpoint mode is explicitly optimistic; neither mode guarantees execution or models
market impact. Prices are dollars per share; quantity is signed integer contracts
(positive long, negative short), multiplier 100.

`net entry premium = sum(quantity * entry_price * 100)` (positive debit).
`entry cashflow = -net entry premium - entry fee`.
`liquidation P&L = sum(quantity * (exit_price - entry_price) * 100) - round-trip fees`.
Fees are configurable dollars per contract per side, with both entry and hypothetical
exit included. The same-day liquidation mark therefore includes spread and fees.
P&L is dollar option P&L, not underlying returns or a return-on-margin estimate.

Historical marks track the exact entry symbols without rescreening for later OI or
IV. Each later session selects the narrowest cached import scope covering remaining
days to that expiry. Preserve its capture and scope in the ledger. Matching standard
symbol, ticker, side, strike and expiration, finite positive uncrossed bid/ask,
spread threshold, and the same EOD timestamp window as replay are required. Duplicate
symbols are rejected. No live data, interpolation, stale carry-forward, new import,
provider request or provider credits are used.

Every XNYS session from entry to requested exit is listed, including missing archives
or missing/invalid legs. A missing leg makes that strategy's whole-session P&L null;
other strategies can still have valid observations. Curves do not connect gaps.
Exit P&L is only for the requested date; a missing/non-session exit never substitutes
the most recent available mark. EOD on expiry is deliberately unavailable as an
observed liquidation quote. The hypothetical expiry payoff remains separate.

## Scenario and expiry curves

Solid curve: intrinsic payoff at expiry for nonnegative underlying prices, less
entry premium and round-trip fees. This assumes intrinsic cash value and the same
closing fee, not actual physical settlement/assignment costs.

Dashed curve: European BSM repricing with each leg's archived midpoint-derived IV,
plus a common user IV shift in percentage points, after user-selected elapsed
calendar days. The entry rate and continuous dividend assumptions are retained.
An IV shift outside the supported positive range is rejected. Elapsed time cannot
exceed the remaining life of any leg. This scenario is a theoretical mark rather
than a future bid/ask observation. Zero remaining time uses intrinsic value.
The spot grid also includes each strike and captured spot to preserve payoff kinks.

Expiry bounds evaluate spot zero, every strike and the slope beyond the highest
strike. Unlimited profit/loss is explicit; it is never inferred from a cropped
chart range. Break-evens are solved on the piecewise-linear segments, including
the unbounded tail. Flat zero-P&L intervals are included in export. Same-expiry
contracts only; no calendar spreads, stock legs or calendar arbitrage claims.

American early exercise, assignment, margin, borrow/funding, discrete dividends,
corporate actions and adjusted deliverables are not modeled. No probability of
profit, Bayesian posterior, confidence interval or validated strategy edge is
invented from the scenario curves. Max loss is not a margin requirement.

## Interface and API

### Position Greeks (v2)

The workspace has one active leg editor, a strategy selector (up to four), and
interactive Plotly payoff/history/first-order/second-order views. Numeric spot
axes preserve actual dollar prices; drag zoom, pan, reset and unified hover are
available. Comparison is opt-in to avoid showing eight curves by default.

All Greeks are analytic **European BSM position** sensitivities, independently
computed from each archived IV, assumed rate/dividend yield and remaining life,
then multiplied by signed contract quantity × 100. Never reuse OI-weighted
`vanna_exposure`, `charm_exposure`, or call-positive/put-negative dealer conventions.
Entry and scenario snapshots use the same entry spot; scenario shifts elapsed
calendar days and each leg's IV. The curve evaluates scenario Greeks at each spot.
Per-leg values, aggregates, and their units are available in the UI and JSON export.

| Order | Greek | Units / definition |
| --- | --- | --- |
| First | Delta | $ position value per $1 spot; equivalent shares |
| First | Vega | $ per 1 IV percentage point (raw derivative / 100) |
| First | Theta | $ per elapsed calendar day (negative maturity derivative / 365) |
| First | Rho | $ per 1 rate percentage point (raw derivative / 100) |
| Second | Gamma | delta per $1 spot |
| Second | Vanna | delta per 1 IV percentage point (raw cross derivative / 100) |
| Second | Volga / vomma | $ per IV percentage point squared (raw curvature / 10000) |
| Second | Charm | delta per elapsed calendar day (negative maturity derivative / 365) |

These are selected first/second-order risks, not the complete pricing Hessian.
They are local derivatives, not guaranteed finite-move P&L. They exclude fixed
entry premium and fees (which have zero derivatives) and do not recalculate IV
from future marks. Greeks are null when spot <= 0 or remaining time <= 1e-12;
there is no artificial time floor at expiry. Historical liquidation P&L continues
to use observed archived quotes and is not replaced by modeled values. Tests
compare all eight signed sensitivities with independent BSM price finite
differences for calls and puts, as well as aggregation, sign, scaling and expiry.

### Price × options (v3)

`price_context` in the simulation response reads archived unadjusted stock OHLC
from 30 calendar days before entry through the requested exit, on XNYS sessions.
No provider request is made. LWC v5 candlesticks retain missing-session whitespace;
the synchronized options P&L pane uses separate contiguous line series so missing
quotes cannot be visually bridged. Crosshair/click and a keyboard-accessible
session selector expose OHLC, option P&L, model references and price capture times.

Call/put walls, gamma flip and max pain use the **whole eligible entry inventory
for the selected actual expiry**, not the chosen strategy legs. The original
universe is reconstructed before expiry filtering. Levels are frozen at entry,
and lines begin at entry, never projected into pre-entry history. No daily wall
updates are implied. An EOD entry does not classify that day's intraday reaction.
Missing flip or walls remain null; no support/resistance corridor is inferred
when call wall <= put wall.

Expected move is an entry-known 1-sigma **scale proxy**:
`entry_stock_close * ATM_IV * sqrt(elapsed_seconds / (365*86400))`.
The ATM reference is the nearest common call/put strike of this expiry within 2%
of the reconstructed chain spot, with equal-weight RMS IV. No paired strike means
no expected move. Entry stock close must exist and match chain common spot within
0.5%, otherwise expected move is unavailable. Every cone point uses elapsed
exchange close-to-close time, including weekends/holidays and early closes; entry
IV is fixed and scenario IV sliders do not alter this historical baseline.
The lower display bound is clipped at zero if needed. The expiry estimate is shown
separately from the estimate to the selected session. This is not a calibrated
68% coverage interval, a straddle premium, or a profit breakeven. See [Cboe's IV
and square-root-time explanation](https://www.cboe.com/insights/posts/inside-volatility-trading-options-and-markets-to-be-grateful-for/).

Realized move is signed **underlying close minus entry stock close** (also percent).
`abs(realized_move)/expected_move` uses the identical horizon; zero horizon gives
no ratio. It is not RV, option P&L, or an IV forecast error. Missing intermediate
prices do not invalidate an endpoint move when both endpoints exist, but the
missing sessions stay visible; full-path upside/downside excursions are null if
any post-entry session is missing. Entry-day high/low and future bars after exit
are excluded. A non-session exit never substitutes another day's close.

Condition labels are explicit, uncalibrated descriptive rules against frozen walls:

- **Pinning candidate:** 0–3 calendar DTE, three consecutive exchange-session
  closes strictly after entry within ±0.35% of the same wall, and each daily
  high-low range <=1% of that wall. A gap breaks the sequence.
- **Call-wall breakout / put-wall breakdown:** close beyond the respective wall
  by >0.35%, with the immediately prior exchange close on the other side of that
  threshold. Without that prior observation, label only above/below wall.
- **Wall test:** close within ±0.35% of a wall without the pinning requirements.
- **Inside walls:** close between ordered put/call walls. This alone is not a
  detected ranging regime. Other states include overlapping walls, missing data,
  entry, context and unclassified.

Daily OHLC cannot prove intraday pinning, dealer causality or assignment. No
posterior probability or trading edge is invented from these heuristic labels.
The full rules, source captures and evidence ledger are included in UI/export.

Tests: add `test_options_price_context` to the Python regression command below;
frontend `tests/options-strategy.test.cjs` also verifies gap segmentation.

### API inputs

`POST /api/greeks/marketdata/strategy-simulation` accepts Analysis fields with
start=end (entry), captured_at, exit_date, pricing (`bid_ask` or `mid`),
fee_per_contract, elapsed_days, iv_shift_pp, range_pct, and strategies containing
name and legs `{symbol, quantity}`. Limits: four strategies, four legs each,
nonzero signed integer quantities within ±100; historical window <=90 days.
Reject stale captures (409), absent contracts, duplicate legs, mixed expiries,
invalid elapsed time or exit beyond expiry (422).

Explicit Run strategy simulation reads the local archive. Editing request inputs
hides old results; stale/aborted requests cannot replace the new selection.
Switching payoff/history chart is local. JSON export includes all input assumptions,
entry quotes, per-leg exit quotes/timestamps, capture scopes, missing symbols,
fees, payoff bounds and curves. No credentials are included.

Backend: `python/options_strategy.py`, route in `marketdata_history.py`.
UI: `HistoricalStrategyLab.tsx`; typed presets/contracts: `optionsStrategy.ts`.
Validation: from python, `.venv/Scripts/python.exe -m unittest test_options_price_context test_options_strategy test_marketdata_history`;
from frontend, `node --test tests/options-strategy.test.cjs`, TypeScript and production build.
Fixtures use a temporary database; the real archive is never modified by tests.
