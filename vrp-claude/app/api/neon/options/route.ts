import { NextRequest, NextResponse } from "next/server";
import {
  getLatestGreeksSnapshot,
  getGexHistory,
  getHistoricalDates,
  getHistoricalSnapshots,
  getSnapshotById,
  compareSnapshots,
  insertGreeksSnapshot,
  insertGexSnapshot,
  insertOptionsChainBatch,
} from "@/app/lib/db/neon";
import { pythonBackendUrl } from "@/app/lib/backendUrl";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const ticker = searchParams.get("ticker") || "SPY";
    const snapshotId = searchParams.get("snapshotId");
    const compareA = searchParams.get("compareA");
    const compareB = searchParams.get("compareB");
    const datesOnly = searchParams.get("datesOnly") === "true";
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const type = searchParams.get("type");

    // 1. Snapshot comparison
    if (compareA && compareB) {
      const comparison = await compareSnapshots(Number(compareA), Number(compareB));
      if (!comparison) {
        return NextResponse.json({ error: "One or both snapshots not found" }, { status: 404 });
      }
      return NextResponse.json(comparison);
    }

    // 2. Single snapshot detail by ID
    if (snapshotId) {
      const detail = await getSnapshotById(Number(snapshotId));
      if (!detail) {
        return NextResponse.json({ error: "Snapshot not found" }, { status: 404 });
      }
      return NextResponse.json(detail);
    }

    // 3. Unique dates list for calendar / date picker
    if (datesOnly) {
      const dates = await getHistoricalDates(ticker);
      return NextResponse.json({ ticker, dates });
    }

    // 4. Date range filter
    if (startDate || endDate) {
      const snapshots = await getHistoricalSnapshots(ticker, startDate, endDate);
      const gexHistory = await getGexHistory(ticker, 50);
      return NextResponse.json({
        ticker,
        startDate,
        endDate,
        snapshots,
        gexHistory,
      });
    }

    // 5. Raw GEX history only
    if (type === "gex") {
      const history = await getGexHistory(ticker, Number(searchParams.get("limit") || 50));
      return NextResponse.json({ ticker, gexHistory: history });
    }

    // 6. Default: latest snapshot + recent history + available dates
    const [latest, gexHistory, dates, recentSnapshots] = await Promise.all([
      getLatestGreeksSnapshot(ticker),
      getGexHistory(ticker, 20),
      getHistoricalDates(ticker),
      getHistoricalSnapshots(ticker, null, null, 25),
    ]);

    return NextResponse.json({
      ticker,
      latestSnapshot: latest,
      recentSnapshots,
      gexHistory,
      availableDates: dates,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body.action || "snapshot";

    // Action: capture live from Greeks API and persist to Neon
    if (action === "capture_live") {
      const ticker = (body.ticker || "SPY").toUpperCase();
      const liveUrl = `${pythonBackendUrl(8001)}/api/greeks?ticker=${encodeURIComponent(ticker)}`;

      let liveData: any = null;
      try {
        const resp = await fetch(liveUrl, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
        if (resp.ok) {
          liveData = await resp.json();
        }
      } catch (err) {
        console.warn(`[Neon DB Capture] Live Greeks fetch failed:`, err);
      }

      if (!liveData || !liveData.spot) {
        return NextResponse.json(
          { error: "Could not fetch current live options data to capture into Neon DB" },
          { status: 502 }
        );
      }

      // Format expiry inventory from liveData.buckets
      const expiryInventory: any[] = [];
      const chainItems: any[] = [];

      if (liveData.buckets && typeof liveData.buckets === "object") {
        for (const [key, b] of Object.entries(liveData.buckets)) {
          const bucket = b as any;
          const dteBucket = Number(bucket.dte_bucket ?? (key === "all" ? 999 : Number(key))) || 0;

          if (key !== "all") {
            expiryInventory.push({
              dteBucket,
              expiryDates: bucket.expiry_dates || [],
              nStrikes: bucket.n_strikes || 0,
              totalOiCalls: bucket.total_oi_calls || 0,
              totalOiPuts: bucket.total_oi_puts || 0,
              pcrOi: bucket.pcr_oi || 0,
              netGex: bucket.net_gex_spotgamma || bucket.net_gex_raw || 0,
              netVanna: bucket.net_vanna || 0,
              netCharm: bucket.net_charm || 0,
              netDai: bucket.net_dai || 0,
              netVex: bucket.net_vex || 0,
              grossGex: bucket.gross_gex || 0,
              grossVanna: bucket.gross_vanna || 0,
              grossCharm: bucket.gross_charm || 0,
              grossVex: bucket.gross_vex || 0,
              maxPain: bucket.max_pain ?? null,
              gammaFlip: bucket.gamma_flip ?? null,
              largestGexStrike: bucket.largest_gex_strike ?? null,
              largestGexValue: bucket.largest_gex_value ?? null,
            });
          }

          if (Array.isArray(bucket.strikes)) {
            for (const st of bucket.strikes) {
              chainItems.push({
                dteBucket,
                strike: st.strike,
                callOi: st.option_type === "call" ? st.oi : 0,
                putOi: st.option_type === "put" ? st.oi : 0,
                callVol: st.option_type === "call" ? st.volume : 0,
                putVol: st.option_type === "put" ? st.volume : 0,
                callIv: st.option_type === "call" ? st.iv : null,
                putIv: st.option_type === "put" ? st.iv : null,
                netGex: st.gex_spotgamma || st.gex_raw || 0,
                vanna: st.vanna_exp || st.vanna || 0,
                charm: st.charm_exp || st.charm || 0,
              });
            }
          }
        }
      }

      const res = await insertGreeksSnapshot({
        ticker,
        spot: liveData.spot,
        dataSource: liveData.data_source || "live",
        totalNetGex: liveData.total_net_gex || 0,
        totalNetVanna: liveData.total_net_vanna || 0,
        totalNetCharm: liveData.total_net_charm || 0,
        totalNetDai: liveData.total_net_dai || 0,
        totalNetVex: liveData.total_net_vex || 0,
        totalGrossGex: liveData.total_gross_gex || 0,
        gexRegime: liveData.gex_regime || (liveData.total_net_gex > 0 ? "positive_gamma" : "negative_gamma"),
        gammaFlip: liveData.gamma_flip ?? null,
        signals: liveData.signals || {},
        provenance: liveData.provenance || {},
        expiryInventory,
      });

      // Insert high-freq GEX snapshot
      await insertGexSnapshot({
        ticker,
        spot: liveData.spot,
        gexRegime: liveData.gex_regime || "neutral",
        gammaFlip: liveData.gamma_flip ?? null,
        callGex: liveData.total_net_gex > 0 ? liveData.total_net_gex : 0,
        putGex: liveData.total_net_gex < 0 ? liveData.total_net_gex : 0,
        netGex: liveData.total_net_gex || 0,
        majorPosStrike: liveData.largest_gex_strike ?? null,
        majorNegStrike: null,
      });

      // Save strike chains (limit to top 150 strikes to keep payload fast)
      if (chainItems.length > 0) {
        await insertOptionsChainBatch(res.id, ticker, chainItems.slice(0, 150));
      }

      return NextResponse.json({
        success: true,
        captured: true,
        ticker,
        snapshotId: res.id,
        strikesSaved: Math.min(chainItems.length, 150),
        inventoryBuckets: expiryInventory.length,
      });
    }

    if (action === "gex_only") {
      const res = await insertGexSnapshot(body);
      return NextResponse.json({ success: true, id: res.id });
    }

    // Default: full Greeks & Inventory snapshot
    const res = await insertGreeksSnapshot(body);

    if (body.chainItems && Array.isArray(body.chainItems) && body.chainItems.length > 0) {
      await insertOptionsChainBatch(res.id, body.ticker, body.chainItems);
    }

    return NextResponse.json({ success: true, snapshotId: res.id });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
