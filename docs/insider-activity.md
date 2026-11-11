# Insider Activity methodology and operation

The `INS` terminal function uses the currently commanded equity ticker (`AAPL INS` or `INS AAPL`). All issuers is an explicit page scope. The source is LuxAlgo's public [`insider-transactions` dump](https://github.com/LuxAlgo/market-trackers-data), parsed from SEC ownership Forms 3, 4, and 5. It is a public filing research view. It does not identify illegal insider trading or predict returns.

## Source contract

The adapter was written against [LuxAlgo/market-trackers commit `1ecfcca36a224d4758cc6e2e20cca216db43d5ee`](https://github.com/LuxAlgo/market-trackers/tree/1ecfcca36a224d4758cc6e2e20cca216db43d5ee/packages/core/src/schema), schemaVersion 2. Each sync pins one **data repository** commit, reads its manifest and live files under that commit, and stores their body hashes. Archive release assets come from `archives.json` in the same commit. Data commits and the producer schema commit are distinct identities. A new schemaVersion stops import until the adapter is reviewed.

`latest.json` is an ingest-day delta, not full history. Bootstrap uses live snapshot files; incremental sync reads daily deltas with two-day overlap. If the cached ingest date is more than seven days old, sync reconciles a live snapshot. Selected archive years add release assets indexed by LuxAlgo; overlap is deduplicated by the upstream row `id`. The upstream repository can be behind current time or cover only some SEC filings. The UI reports exact source timestamps and local coverage; do not describe it as a live SEC feed.

Each row keeps the primary `provenance.sourceUrl`, retrieval timestamp, parser and confidence in its original payload. `id` is a transaction/holding row; accession identifies the filing. CIK remains text with leading zeroes. No current market quote is attached to old filings. `filedAt` and `transactedAt` are dates, not precise public availability times.

## Metrics

The default P/S view uses only non-derivative `P` with acquisition `A`, or `S` with disposition `D`, valid dates, and no upstream needs-review flag. Amended Forms 3/A, 4/A and 5/A are shown as records but excluded from P/S totals because this dump lacks an explicit original↔amendment supersession relation. Unresolved revision conflicts are retained for audit. Form 3 initial holdings, grants, exercises, tax withholding, gifts and other codes are viewable in All reported activity, and do not contribute to P/S totals. The [SEC transaction-code guide](https://www.sec.gov/files/forms-3-4-5.pdf) explains the code distinctions.

Reported value is `shares × pricePerShare` when both are available. Null price remains null; zero remains zero. Purchase/sale counts count rows, while unique buyer/seller counts use insider CIK. Value coverage shows priced rows over eligible P/S rows. Net reported value is purchase value minus sale value among available amounts; it is not observed exchange flow. The issuer ranking sorts by reported purchase value, with CIK as deterministic tie breaker. The timeline uses the selected date basis and current filters.

Average filing lag is calendar days from transaction date to filing date among eligible rows with valid pairs. Coverage dates describe the raw cached rows; the source can contain anomalous future transaction dates, which are excluded from P/S metrics. For the live snapshot imported on 2026-09-26, filing dates span 2026-08-24 through 2026-09-04, while one or more raw transaction dates extend into 2027. Do not interpret a raw coverage maximum as a completed transaction or a fresh feed.

If an import is partial, missing, or stale, the UI shows that state. No records in a filter means no records within **local cached coverage**, not proof that no SEC filing exists. This revised dump is not a vintage-correct backtest. Historical availability, 10b5-1 footnotes, and amendment relations cannot be inferred from this schema.

## Start and sync

Start all services with `start_dashboard.cmd`, or focus on `start_dashboard.cmd --only insider,next`. The backend is registered as `insider` on port 8017. The browser uses `/api/insider/*` through a Next.js proxy and never calls that port directly. Data are in ignored `python/data/insider/insider.db`, with raw capture bodies in `python/data/insider/raw/`. They are separate from other research archives.

Open INS and press **Sync data**. The first sync loads the live snapshot. To add archival history, enter comma-separated years before syncing. An incremental sync reads the tail or reconciles the snapshot if the cached ingest is old. Sync is always user initiated; reloading the page reads local cache only. One job runs at a time. Progress, cancellation and failures are visible. The prior active dataset stays readable until the staged import commits.

The status panel shows upstream ingest/manifest age, cached rows and quarantined rows. A successful local sync does not make an old upstream manifest fresh. `GET /api/insider/status` also returns the current data revision and latest job. If a process restarts during import, its job becomes interrupted and a new sync can be requested. Remove data only by explicitly deleting the ignored insider data directory after stopping the service; that is not part of normal operation.

List pagination uses offset with a stable sort and a local `dataRevision` based on active row and capture hashes; a supplied revision mismatch returns 409 so the UI can reload. A sync with identical data keeps the same revision. Opaque cursors and conditional ETag fetching are not implemented yet. A repeated sync resolves the current upstream commit and audits content hashes.

The upstream dump is [CC0](https://github.com/LuxAlgo/market-trackers-data/blob/main/LICENSE). The user interface still links each record to its SEC filing for verification.
