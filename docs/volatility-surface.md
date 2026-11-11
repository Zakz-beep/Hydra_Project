# Volatility term structure rendering

The old surface combined every observed strike into one axis and inserted nulls wherever a bucket lacked that strike. The saved SPY fixture produced 150 empty cells out of 915. Its three time rows represented DTE buckets, although the chain contained fourteen actual expiries. Fresh inline Plotly data/layout/config objects also caused an unrelated auto-refresh toggle to redraw the surface.

The replacement groups contracts by their actual expiry and DTE, deduplicates expiry/strike/type, and builds OI-weighted strike IVs after the selected side and OI filters. The default uses out-of-the-money puts below spot and calls above spot to reduce the influence of deep ITM quotes. Invalid IV, strike, OI and DTE values are excluded. A user can choose all options, calls only or puts only.

Live Alpaca Surfaces now offers **Screened** and **Raw** IV views. Screened is the default for live Alpaca captures with per-contract bid/ask metadata: it removes quotes with spread above 30% of mid, quotes more than 30 minutes older than the newest option quote in that capture, missing/invalid quote metadata, and isolated IV spikes. A spike must differ from its immediate same-expiry, same-side neighbors by more than 10 IV percentage points or 40% of their mean, be above both or below both neighbors, and have neighboring strikes within 2.5% of spot. The two neighbors must also agree within 6 IV percentage points or 25% of their mean. Broad skew remains visible. The panel reports each exclusion count. Raw keeps all provider-eligible contracts. Historical renderer inputs and older live captures without quote metadata are shown as raw with an explicit unavailable quality-check status; they are never presented as having passed screening. These rules affect only the IV skew, smile, term and 3D visualization, not GEX, wall levels or archives. Quote age is measured against the newest option quote rather than wall-clock time, so a completed session remains viewable. The UI shows quote, spot and OI observation times and warns when spot and option quotes differ by more than 15 minutes. Screening is a quote-quality heuristic, not proof of an arbitrage-free surface or genuine OPRA quotes on the indicative feed.

On same-day expiries, a strike with `iv_source=mid_bsm` is quote-midpoint-derived IV, not native Alpaca IV. The provider permits this only after the stricter 0DTE gate in [Alpaca options migration](alpaca-options-migration.md), and the surface Screened/Raw control still applies its own quote-quality comparison. The dashboard source panel reports how many such contracts were modeled or rejected; never describe the entire surface as native provider IV when these points are present.

Live Expected Move uses the same capture's Alpaca stock spot and dated previous daily close, with the current-session high/low only when a current daily bar exists. Missing price comparisons remain null. Its near-ATM IV inputs require a strike within 2% of spot, bid/ask spread no more than 30% of mid and option quote no more than 30 minutes behind the newest option quote. No qualifying IV yields unavailable EM rather than a zero-IV estimate. EM uses calendar days divided by 365, consistent with the annualized option IV and expiry DTE; 0DTE retains the dashboard's explicit half-day floor. The panel warns when spot and option quote observations are more than 15 minutes apart, when the newest quote is over an hour old, and when the snapshot cache is stale. The surface panel also warns if its newest quote was over an hour old at capture. The ruler compares spot against modeled bands centered on the dated previous close, while the forward-horizon table is centered on current spot. These bands are descriptive model magnitudes, not calibrated coverage probabilities or reversal signals.

The grid uses shape-preserving cubic Hermite interpolation in strike and then DTE. It is restricted to the intersection of observed strike coverage and the selected spot range. It does not extrapolate or insert zero IV. At least two expiries, each with at least two distinct valid strikes, are required; sparse or disjoint data gets an explanation instead of a fabricated surface. Interpolated values are labelled as estimates, and observed strike IVs remain visible in the expiry smile panel. This is visual interpolation, not an arbitrage-free financial calibration.

Rendering changes:

- Stable, memoized Plotly data/layout/config and snapshot identity prevent redraws for unchanged cached snapshots or unrelated UI controls.
- The grid is bounded at 96 × 48 vertices (Smooth) or 48 × 24 (Lightweight), independent of chain size.
- Only the Plotly core, surface and heatmap modules are registered. Pixel ratio is 1 and projected contours are disabled.
- Camera state survives new snapshots through `uirevision`; Reset view deliberately resets it.
- The heatmap offers a 2D alternative, including when 3D rendering fails.
- The existing 2D skew chart now uses the snapshot's actual bucket keys instead of hard-coded 0/1/7 buckets.

Analysis controls include strike range, option side, minimum OI, expiry smile selection, ATM IV by actual expiry, 95%-minus-105% strike IV skew in percentage points, and back-minus-front ATM IV. A table exposes the underlying expiry values. ATM and wing readings remain unavailable outside that expiry's observed support.

## Verification

From `vrp-claude`:

```powershell
node --test tests/greeks.test.cjs tests/volatility-surface.test.cjs
npx tsc --noEmit
npm run build
```

Stop the development server before building; Next.js uses `.next` for both by default. `tests/volatility-surface.browser.cjs` uses Playwright from the configured runtime and installed Chrome. Set `NODE_PATH` if needed; optionally set `GREEKS_SURFACE_FIXTURE` to a saved snapshot JSON file to rerun with real snapshot structure. Default fixtures are explicitly synthetic.

Twelve unit/regression tests passed. Browser tests passed on synthetic and saved SPY data: finite surfaces, no redraw on unrelated control changes or unchanged cache refreshes, camera persistence/reset, heatmap, expiry selection, quality/range/OI controls, empty data, and widths 320/768/1024/1440. No browser exceptions were recorded.

TypeScript and the production build passed. Static page generation logged a non-fatal sandbox network fetch warning, and the build completed with exit code 0. The development preview was restarted after the build.

On the same saved SPY fixture, the new grid has zero empty cells and unrelated-control redraws fell from one to zero. A warmed local 30-run measurement of grid construction recorded median 3.7 ms and p95 9.0 ms. These measure data preparation and redundant rendering, not a guarantee of frame rate on every GPU. Screenshots and measurement artifacts are in `.ua/runtime/vol-surface-*`.

References: [PCHIP shape preservation and derivative formulas](https://docs.scipy.org/doc/scipy/reference/generated/scipy.interpolate.PchipInterpolator.html), [Plotly UI revision](https://plotly.com/javascript/uirevision/), [Plotly surface attributes](https://plotly.com/javascript/reference/surface/). The installed `react-plotly.js` README documents the object-identity update behavior.
