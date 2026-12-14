import { NextRequest, NextResponse } from "next/server";
import { getSkewHistory, insertSkewSnapshot } from "@/app/lib/db/neon";

export const dynamic = "force-dynamic";

function hasDatabaseUrl(): boolean {
  return Boolean(process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED);
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const ticker = (searchParams.get("ticker") || "SPY").toUpperCase().trim();
  const rawLimit = Number(searchParams.get("limit") || 90);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(365, Math.round(rawLimit))) : 90;

  if (!hasDatabaseUrl()) {
    return NextResponse.json(
      {
        ticker,
        count: 0,
        history: [],
        unavailable: true,
        message: "Neon DATABASE_URL not configured",
      },
      { status: 200 },
    );
  }

  try {
    const history = await getSkewHistory(ticker, limit);
    return NextResponse.json({
      ticker,
      count: history.length,
      history,
      unavailable: false,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { ticker, count: 0, history: [], unavailable: true, error: message },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  if (!hasDatabaseUrl()) {
    return NextResponse.json(
      { error: "Neon DATABASE_URL not configured" },
      { status: 503 },
    );
  }

  try {
    const body = await req.json();
    const ticker = typeof body?.ticker === "string" ? body.ticker.toUpperCase().trim() : "";
    const spot = Number(body?.spot);
    const benchmarkExpiry =
      typeof body?.benchmarkExpiry === "string" ? body.benchmarkExpiry.trim() : "";
    const benchmarkDte = Number(body?.benchmarkDte);

    if (!ticker || !Number.isFinite(spot) || spot <= 0 || !benchmarkExpiry) {
      return NextResponse.json(
        { error: "Invalid payload: ticker, spot (> 0), and benchmarkExpiry are required." },
        { status: 400 },
      );
    }

    const record = await insertSkewSnapshot({
      ticker,
      spot,
      benchmarkExpiry,
      benchmarkDte: Number.isFinite(benchmarkDte) ? benchmarkDte : 0,
      atmIv: body.atmIv ?? null,
      rr25: body.rr25 ?? null,
      rr10: body.rr10 ?? null,
      bf25: body.bf25 ?? null,
      bf10: body.bf10 ?? null,
      normSkew25: body.normSkew25 ?? null,
      skewSlope: body.skewSlope ?? null,
      skewRegime: typeof body.skewRegime === "string" ? body.skewRegime : "UNAVAILABLE",
      dataSource: typeof body.dataSource === "string" ? body.dataSource : "live",
    });

    return NextResponse.json({ success: true, record }, { status: 201 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
