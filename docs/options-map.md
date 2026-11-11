# Chart Studio Options Map

Open **Chart Studio → Options Map**. Use an Alpaca or Yahoo US stock/ETF chart. The options model always uses the configured Alpaca options feed on the Greeks API; changing the chart stock feed does not silently change that options feed. Hyperliquid perpetuals and index symbols are not substituted with another security.

## Key Levels and alerts

Opening the panel captures the current eligible inventory and shows Call wall, Put wall, Gamma flip and Largest gross gamma. Select all eligible expiries, the actual capture-date 0DTE expiry (New York date), or one exact expiry. Native chart price lines are labeled **NOW**, including a stale label when appropriate. They are current references drawn across the chart, not a reconstruction of historical levels. Max pain is present only when the selected inventory contains one actual expiry.

Walls maximize side GEX; largest gross gamma maximizes absolute call plus absolute put GEX at a strike. These are separate from largest OI strikes. A gamma flip requires a sampled model sign crossing; unavailable levels stay null. GEX is USD per 1% spot move, with calls positive and puts negative. This is a BSM model convention, not observed dealer inventory or a price forecast. See [expiry methodology](greeks-expiry-levels.md) and [Alpaca provenance](alpaca-options-migration.md).

**Capture now** requests a model snapshot and records it locally. **Auto capture · 60s** polls while the panel is open and the browser tab is visible. The existing engine has a 180-second cache and stale-while-refresh behavior, so polling does not guarantee a new capture every minute. Duplicate snapshot timestamps are not inserted again; stale cache responses are not archived.

Enable **In-app alerts** for proximity entry, observed price crossings and model level migration. Alerts also enable 60-second capture polling. The first observation establishes a silent baseline. Proximity uses a configurable percentage, 1.5× exit hysteresis and a 60-second cooldown per event kind/level. A moving wall generates migration, not a price crossing. Source, expiry-universe changes and price-observation gaps over 240 seconds reset the baseline. Crossings compare observed prices; they cannot detect every intrabar crossing.

Alerts require a model capture no older than 600 seconds, a newest options quote no older than 1,200 seconds, and a positive underlying observation no older than 180 seconds. The newer of the Alpaca chart trade and model underlying observation is used. Missing/stale observations pause alerts; quote age is independent of socket heartbeat. The newest quote check does not imply every contract quote is fresh. OI dates remain visible. Alerts are in-app only, run while the panel is open, and keep the latest 100 events in this browser. They do not send notifications when the dashboard is closed.

## Gamma Heatmap

The heatmap plots observed profile captures by actual time and numeric strike. Choose net/call/put exposure, archive window and strike range; inspect exact per-strike call/put/net values with the capture slider and strike selector. White marks are the spot observed with each capture. Spot segments connect only matching source/expiry universes at gaps of at most five minutes.

Only actual captures exist in `python/data/options_map.db`. The archive is separate from existing Greeks and MarketData archives; it is not an imported historical dataset. It is partitioned by ticker, options/stock feed, methodology version and expiry scope. Records include capture and receipt timestamps. Retention is 180 days, the UI requests the latest 240 captures in the selected window, and draws at most 120 captures and 120 strikes. No old dates, absent strikes or capture gaps are backfilled. A colored strip is a sample marker with up to five minutes of display width and a minimum one-pixel width, not a claim of continuous coverage. All colors share a square-root magnitude scale within the selected view.

Replay only reads the archive, with both capture time and archive receipt at or before the replay cursor. Current price lines and alerts are hidden/paused, capture requests are disabled, and the scanner's current results are cleared. Missing archive history remains unavailable.

## Scanner

**Scanner → enter 1–12 symbols → Run scan**. It captures symbols sequentially and keeps independent capture timestamps, partial errors and provenance. Stop cancels the browser request and prevents requesting remaining symbols; an already-started synchronous backend computation may finish. Clicking a symbol opens its Alpaca chart, retaining the current Alpaca stock feed (otherwise IEX). The input list persists in this browser; scan results are session state.

Rank ascending/descending by wall distance, net/gross GEX, 0DTE gross-GEX share, paired near-ATM IV, approximate 25-delta skew or put/call OI. Missing metrics sort last. All and 0DTE scopes are available. ATM IV pairs call and put IV at the same nearest common strike of the earliest eligible expiry; it is not an interpolation. Skew is put IV minus call IV in percentage points, selecting the nearest absolute 25Δ contract on each side within ±15Δ in that same expiry. The reference expiry and ATM strike remain visible. Put/call OI uses the selected inventory, and 0DTE share uses absolute gamma contributions. These metrics do not establish aggressor direction, opening trades, institutional activity, IV rank or a validated trading edge.

## Implementation and validation

- `python/options_map.py`: model profiles and source-scoped SQLite archive.
- Greeks API: `POST /api/greeks/options-map/capture`, `GET /api/greeks/options-map/history`, through the existing Next proxy.
- `app/lib/chart-studio/optionsMap.ts`: typed requests, sorting and pure alert state machine.
- `OptionsMapPanel`, `GammaHistoryMap`, `OptionsScanner`: UI; `StudioChart` uses native LWC price lines and removes them on context changes/unmount.
- Python: `python -m unittest discover -s python -p test_options_map.py` and existing `test_greeks_levels.py`.
- Frontend: `npm run test:chart-studio`, `npx tsc --noEmit`, `npm run build`.
- Browser: `node tests/options-map.browser.cjs` with Playwright available and local frontend running; isolated fixtures cover scope changes, sparse maps, partial scans/cancellation, alert crossings, replay with no current POST and mobile bounds.

No order execution, paid historical imports or background scheduler is added. Credentials remain in the existing ignored server environment file.
