# Dispersion workspace v2

Dispersion (DISP) is a manual volatility research workspace on API 8009.
Use **Run analysis** to load SPY/QQQ/IWM top holdings plus up to 20 custom US
stock/ETF symbols. Editing inputs marks previous results stale; tab changes do
not fetch. Refresh source explicitly bypasses source caches. CSV exports the
scope of the displayed result, including missing values and capture timestamps.

## Sources and universe

- Options: the shared Alpaca adapter, configured indicative/OPRA feed; stocks:
  configured IEX/SIP feed. No entitlement failure changes feed automatically.
- Scanner requests only 7–35 calendar-day expiries and does not request option
  volume. Provider defaults remain 0–45 days with volume for The Greeks.
- ETF holdings: existing Yahoo top-holdings helper, at most ten actual holdings.
  Coverage is the sum of their original ETF weights, not AUM, fund size or a
  normalized market-cap proxy. There is no sector proxy for IWM.
- This source does not supply a portfolio effective date: holdings_asof is null.
  Retrieval time is not a holdings effective date.
- Adjusted daily prices: Yahoo daily research helper, completed XNYS sessions.
  Share-class spellings are canonicalized to Yahoo BRK-B and Alpaca BRK.B.
- Watchlist names with no known ETF holding weight are excluded from basket
  statistics. Missing data never means zero.

## Expiry and native IV

Choose the listed ETF expiry with an available native-IV ATM pair nearest target DTE (7, 14 or 30), within 7–35 days;
ties choose the earlier expiry. Listings without a usable native-IV ATM pair
are shown as skipped rather than anchoring the entire scan to an empty chain.
All ranked stocks need that exact expiry.
Provider-filtered chains require standard 100-share contracts, dated OI,
two-sided valid quotes and native IV. The provider's labelled 0DTE BSM IV is
never used by this scanner.

Choose the nearest strike common to calls and puts, within 5% of spot; do not
move to another strike to pass liquidity filters. ATM IV is the arithmetic mean
of the pair's **native Alpaca IV**. Display the two IVs and exact contract IDs.
Default per-leg OI >=100; maximum per-leg (ask-bid)/midpoint <=20%.
Native Greeks and modeled exposure are not used to rank stocks.

During regular XNYS trading, both quotes and spot must be <=30 minutes old.
Outside regular trading they must belong to the last completed regular session.
XNYS determines DST, holidays and early closes. The scanner skips stock
afterhours trades; completed daily-bar closes can supply spot. Daily-bar
timestamps identify the session, not the closing instant, so provenance keeps
the original timestamp and labels the derived session-close availability time.
Quote/spot observations are not necessarily synchronized. Indicative quotes
are modified and are not executable OPRA pricing.

## RV, correlation and ranking

RV = sample standard deviation of log close-to-close returns × sqrt(252), in
percent. Select 20/60/120 sessions; the entire trailing window must contain
consecutive-session returns. Missing sessions are reindexed as missing, never
filled. Display return count, last available close date and capture separately.

Correlation/beta use the existing paired-price helper after XNYS alignment,
with identical interval starts/ends and >=20 paired returns. Zero variance
produces null. Pair correlations can be negative. Heatmap tooltips include the
sample count; cells can use different valid samples. Selected-holdings basket
correlation uses common observations and pair weights w_i*w_j*sigma_i*sigma_j,
with realized volatilities from that same return sample. It is descriptive
historical correlation of the selected price basket.

IV-RV compares forward option IV with backward daily realized volatility,
using their usual annual conventions (365 calendar DTE vs 252 trading sessions).
It is not a forecast, variance-swap payoff, profit probability or arbitrage test.
Eligible stocks with negative gap rank ascending; positive gaps rank descending.
Ties: smaller maximum leg spread, larger minimum leg OI, then ticker.
Zero-gap stocks remain eligible but belong to neither directional gap list.
Failed filters, missing RV and stale source caches remain visible with reasons.

Selected basket IV normalizes only eligible holding weights. Show the original
ETF weight covered by that IV separately from overall holdings coverage.
A top-holdings basket cannot produce a whole-ETF implied correlation, automatic
trade signal or blueprint. Those values are null, including legacy GET routes.
No heuristic strength, fabricated priors/posteriors or automatic stock BUY/SELL
recommendation is published.

## Smile and requests

SVI uses native observed IV, fits the OTM side of the selected expiry, assumes
forward=spot (zero carry), and uses actual calendar DTE/365. At least five
distinct strikes are needed. Failed optimizer/invalid variance yields no
parameters and no curve; native observations remain visible. Curves stay within
observed fitted strikes. The finite-grid butterfly check is not a guarantee of
calendar arbitrage freedom or a complete fitted surface.

Load smile explicitly; its capture must match the analysis. A changed capture
returns 409 and requires rerunning analysis. Source caches are separate by
ticker, feeds, account environment, NY date and expiry bounds; calculations
recompute the selected scope/holdings hash. Successful source caches live five
minutes. Failed refresh retains previous capture with a stale error. No archive
or provider credentials enter responses.

POST /api/dispersion/analysis returns version 2: scope, holdings, benchmark,
candidates/reasons, rankings, correlation matrix and provenance.
The dedicated Next catch-all proxy forwards GET/POST with browser cancellation
and a 130-second transport budget. Dispersion is excluded from the specific and
generic rewrites, which otherwise precede dynamic routes and time out at 30s.
Legacy GET /weights, /signal, /correlation, /scan and /svi share the same helpers.
Whole-ETF fields stay nullable. Legacy 10–19 return windows are accepted but
cannot produce RV/correlation requiring >=20 observations.

Three ticker workers maximum per run; 120-second overall deadline including
holdings. Incomplete tickers remain visible. Cancel/input changes abort browser
requests and ignore obsolete responses; provider HTTP work already running
may finish under its deadline. Scan three ETFs is explicit, shares ticker
caches, excludes custom watchlists, and displays failures for every ETF.

References: [Cboe implied correlation/dispersion](https://www.cboe.com/us/indices/implied/),
[Alpaca option chains](https://docs.alpaca.markets/us/reference/optionchain).

## Verification

Run python/test_dispersion.py and python/test_alpaca_options.py with the project
Python runtime. In vrp-claude run node --test tests/dispersion.test.cjs,
node tests/dispersion.browser.cjs, npx tsc --noEmit and npm run build.
Browser checks use intercepted fixtures; live entitlement and provider coverage
must be checked separately through the registered launcher/proxy.
