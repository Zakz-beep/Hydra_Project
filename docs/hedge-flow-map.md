# Provider-backed hedge flow map

The Greeks → **Hedge flow** is a second, independent wall view. The original Surfaces GEX profile, call/put wall, gamma flip and max pain calculations remain unchanged. The new view answers a *conditional* question: if the chosen live stock/ETF spot moves, option IVs shift in parallel, and calendar time elapses, how would a specified **assumed dealer option inventory** change its delta hedge?

## Automatic monitoring

**Automatic / live** is the default view. It uses the shared Greeks snapshot hook with forced source refresh every 15 seconds while this tab is visible and Auto is on. Only one browser snapshot request runs at a time; slow requests reduce the actual update cadence. Pause stops scheduled refreshes, Refresh now requests a capture, and Reset reference starts a new comparison. Changing ticker, expiry, dealer profile, participation or liquidity reference resets the comparison. Leaving the tab stops the forced monitoring refresh. Manual scenario remains available.

`POST /api/greeks/hedge-flow` accepts `mode=live`, the exact current `snapshot`, and optional `reference` capture timestamp. The API keeps up to 16 recently used references in process memory; a restart/eviction returns 409 and asks for a reset. It does not create a historical tape. Feed, stock feed, ticker and model rate must match. Reference age is limited to 24 hours and the shared repricer's ±20% spot limit still applies.

Monitoring uses native Alpaca IV on exact matching contract symbols only. Both captures must have stock and contract quote observations no older than 30 minutes relative to their capture, with 30 seconds of forward clock tolerance; regressing observations are rejected. Thus closed-market data can remain unavailable until observations resume. Missing contracts, invalid IV, quote-derived `mid_bsm` IV and stale quotes are excluded with counts. Newly eligible contracts are reported separately and never assigned a zero reference delta. No missing contract contributes fabricated flow.

Reference OI, dealer side and participation stay fixed. Each matched option uses current observed spot, its own current native IV, and elapsed UTC capture time in the existing exact BSM/Shapley repricer. Time starts from reference calendar DTE and the existing 0DTE floor: this improves continuity within the monitoring session but remains approximate expiry timing. Current sensitivities use the target state on the same frozen book. IV summary is weighted by reference OI within the matched sample; coverage and per-contract quote times are visible. The dollar notional and liquidity comparator retain the reference spot/volume convention.

This is automatic **snapshot polling**, not tick streaming or observed dealer trading. Streaming quotes/trades do not carry native IV. Indicative quotes are modified and not executable. Capture time, quote time and stock observation time remain separate and are not synchronized. Failed source refreshes retain the last result with stale/error status. Mode/ticker changes abort calculations and late responses cannot replace the current scope.

## Scenario inputs

`GET /api/greeks/hedge-flow` reads the existing captured Alpaca options snapshot. It requires a provider-backed, non-stale snapshot and an exact matching capture timestamp if one is supplied. Contracts are deduplicated across DTE buckets, filtered to an actual expiry or all eligible expiries, and retain the provider's standard 100-share, dated-OI, valid-quote and IV screening. The chain is the limited 0–45-calendar-day eligible sample. An unavailable contract is never counted as zero. Invalid scenario IV or time beyond the modeled expiry excludes that contract with a count; an empty modeled universe returns an error.

The UI uses `POST /api/greeks/hedge-flow` with the same scenario fields and an optional `iv_overrides` map from exact contract symbol to **absolute scenario IV in percent** (for example `45` means 45% IV). The existing GET remains available for a uniform parallel IV shock. An override replaces the uniform shock for that contract only; the snapshot's original IV is never modified. Unknown contracts and overrides outside 1–500% are rejected. The request stays pinned to the snapshot timestamp, so IV edits cannot silently apply to a refreshed chain.

Dealer side is **not inferred** from OI. The user selects short puts, short calls, short both, long puts, or long both, plus a fraction of open interest. Signed inventory is `side × OI × 100 × participation`. The default is 25% short both, solely an editable what-if assumption. BSM uses the snapshot's modeled IV and rate, zero dividend yield, and the existing 0DTE 0.5-calendar-day floor. A uniform IV change in percentage points is applied to every selected option, even though real skew/term responses may differ. Spot and option quotes are not perfectly synchronous. Indicative quotes are modified and not executable OPRA prices. The data do not reveal dealer inventory, trades, or a causal market response.

## Exact flow and sensitivities

For each eligible contract, calculate BSM delta at `(S, IV, T)` and `(S × (1 + spot move), IV + IV points, T − elapsed hours)`. Estimated **additional underlying hedge shares** equal `−Σ signed inventory × (delta_after − delta_before)`. Dollar notional uses the snapshot spot. A positive number means *buy in this hypothetical delta-neutral rehedge*; it is not an observed buy order. The optional futures number divides this stock notional by a **manually entered** futures mark and USD multiplier. It is not an ES trade count, basis-adjusted hedge ratio, or automatic SPX/SPY conversion. This Alpaca stock/ETF adapter cannot supply native SPX chain and index spot; SPY is not relabelled SPX.

Spot, IV and time contributions use the symmetric Shapley average over all six orders of applying the three shocks. The contributions sum to the exact joint scenario change, so mixed terms are allocated across axes without relying on an arbitrary application order. They are attribution of a *modeled scenario*, not measured flow.

The sensitivity grid is evaluated at the base state on the same assumed inventory:

| Metric | Reported unit | Meaning |
|---|---|---|
| DEX | option-delta shares | Assumed dealer option delta; negative is the baseline hedge. |
| GEX | USD per 1% spot move | Signed gamma × spot² × 0.01; unlike legacy call-positive/put-negative inventory GEX, its sign follows the chosen dealer assumption. |
| Vanna | delta shares per IV percentage point | ∂delta/∂IV × 0.01. |
| Charm | delta shares per elapsed calendar day | ∂delta/∂elapsed time, with spot and IV fixed. |
| Speed | gamma shares per dollar squared | ∂gamma/∂spot. |
| Zomma | gamma shares per dollar per IV point | ∂gamma/∂IV × 0.01. |
| Color | gamma shares per dollar per elapsed hour | ∂gamma/∂elapsed time. |
| Volga/Vomma | option dollars per IV point squared | ∂vega/∂IV × 0.01²; **not included** in underlying hedge flow. |

Vanna, charm, speed, zomma, color and volga use symmetric local finite differences around the base state. They are diagnostics; the headline flow is exact delta repricing under BSM, not a sum of a truncated Greek expansion. The wall list groups estimated hedge changes and assumption-specific GEX at each actual strike/expiry. A hotspot is a contribution to the chosen scenario, not a location where an order will execute.

The per-contract table exposes every modeled call/put behind those walls, ordered by actual expiry and strike. It shows original snapshot IV with `alpaca` versus quote-midpoint `mid_bsm` provenance, editable target IV, and before/after BSM delta, gamma and vega. Expanded detail includes theta, rho, vanna, charm, speed, zomma, color and volga, plus signed assumed-book delta and that contract's hedge contribution. The original IV is the captured **model input**, not always native provider IV. Scenario Greeks use the joint spot/IV/time state; displayed contract Greeks are per option and the hedge contribution uses the selected dealer-side/OI assumption. All modeled contract rows are returned, including strikes outside the top-40 wall ranking; the UI searches and progressively displays them.

The **Hedge pressure calendar** groups those modeled walls by actual expiry. Each card reports net and gross absolute hedge shares, share of gross pressure in the selected universe, and its three strongest strikes. The overall strongest strike is ranked by absolute scenario hedge shares. Buy and sell bars are derived from expiry gross and net changes, so offsetting directions remain visible. Selecting a calendar strike opens its wall details even if it is outside the top-40 wall list.

## Liquidity pressure

The default reference is the **latest completed stock-session daily bar volume**, only if the provider supplies a dated positive value from at most seven calendar days earlier. A previous-day spot trade does not erase that dated volume comparator. The output is `estimated hedge shares ÷ reference shares × 100`. The UI states the stock feed (usually IEX) and reference date. IEX is one venue, so its volume is not consolidated market volume; the ratio can be high for that reason. A user can enter a positive manual share reference. Missing reference stays null. This ratio does **not** model order-book depth, available liquidity during the selected hours, execution speed, or price impact.

The UI warns when the newest option quote is more than 15 minutes old. A fresh computation cache is not evidence of fresh market quotes. The result remains a dated scenario with the quote timestamp visible; it is not described as real-time dealer flow.

Verification: `.venv/Scripts/python.exe -m unittest test_hedge_flow test_vanna_lab test_alpaca_options` from `python`; `npx tsc --noEmit`, `node tests/hedge-flow.browser.cjs` and `npm run build` from `vrp-claude`. Browser fixtures are isolated and cover source polling, pause/reset, native IV, stale retention, manual edits, ticker cancellation and 390–1440px layouts. Live verification uses real Alpaca captures through the Next proxy; fixtures never enter production archives.
