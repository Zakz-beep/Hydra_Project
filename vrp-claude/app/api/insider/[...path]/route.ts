import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
const host = process.env.NEXT_PUBLIC_BACKEND_IP || '127.0.0.1';
const protocol = process.env.NEXT_PUBLIC_BACKEND_PROTOCOL || 'http';
const allowedGet = /^(status|transactions(?:\/[A-Za-z0-9:%._-]+)?|summary|timeline|issuers|export\.csv|sync\/[a-f0-9]{32})$/;
const allowedPost = /^(sync|sync\/[a-f0-9]{32}\/cancel)$/;

async function proxy(req: NextRequest) {
  const suffix = req.nextUrl.pathname.replace(/^\/api\/insider\//, '');
  if (!(req.method === 'GET' ? allowedGet : allowedPost).test(suffix)) {
    return NextResponse.json({ detail: 'Unknown insider API path' }, { status: 404 });
  }
  const body = req.method === 'POST' ? await req.text() : undefined;
  if (body && new TextEncoder().encode(body).length > 8192) {
    return NextResponse.json({ detail: 'Sync request too large' }, { status: 413 });
  }
  try {
    const response = await fetch(`${protocol}://${host}:8017/api/insider/${suffix}${req.nextUrl.search}`, {
      method: req.method, body, headers: body ? { 'Content-Type': 'application/json' } : undefined,
      cache: 'no-store', signal: AbortSignal.timeout(120_000),
    });
    const headers = new Headers({ 'Content-Type': response.headers.get('Content-Type') || 'application/json', 'Cache-Control': 'no-store' });
    const disposition = response.headers.get('Content-Disposition');
    if (disposition && suffix === 'export.csv') headers.set('Content-Disposition', disposition);
    return new NextResponse(response.body, { status: response.status, headers });
  } catch {
    return NextResponse.json({ detail: 'Insider API unavailable. Start the dashboard launcher with the insider service (port 8017).' }, { status: 503 });
  }
}

export const GET = proxy;
export const POST = proxy;
