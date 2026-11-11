import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const backend = `${process.env.NEXT_PUBLIC_BACKEND_PROTOCOL || "http"}://${process.env.NEXT_PUBLIC_BACKEND_IP || "localhost"}:8009`;

async function proxy(req: NextRequest, { params }: { params: { path: string[] } }) {
  const path = params.path.join("/");
  if (!["analysis", "signal", "correlation", "weights", "scan", "svi"].includes(path))
    return NextResponse.json({ error: "Unknown Dispersion endpoint" }, { status: 404 });
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(130_000)]);
  try {
    const upstream = await fetch(`${backend}/api/dispersion/${path}${req.nextUrl.search}`, {
      method: req.method, cache: "no-store", redirect: "error", signal,
      headers: { "Content-Type": "application/json" },
      body: req.method === "POST" ? await req.text() : undefined,
    });
    return new NextResponse(upstream.body, { status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: req.signal.aborted ? "Request cancelled" : "Dispersion API unavailable or timed out; previous results remain available." },
      { status: req.signal.aborted ? 499 : 503 });
  }
}

export const GET = proxy;
export const POST = proxy;
