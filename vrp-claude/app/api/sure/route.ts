import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const VALID_RANGES = new Set(['2y', '3y', '5y', '10y']);
const VALID_SOURCES = new Set(['live', 'local']);
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  expiresAt: number;
  payload: unknown;
}

const routeCache = new Map<string, CacheEntry>();

function parseBoolean(raw: string | null, fallback = false): boolean {
  if (raw == null) return fallback;
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'no' || v === '') return false;
  throw new Error(`Invalid boolean parameter: ${raw}`);
}

function parseNumber(raw: string | null, fallback: number, min: number, max: number, name: string, integer = false): number {
  if (raw == null || raw.trim() === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || (integer && !Number.isInteger(num)) || num < min || num > max) {
    throw new Error(`${name} must be between ${min} and ${max}`);
  }
  return num;
}

function resolvePythonExecutable(pythonDir: string): string {
  const venvParts = process.platform === 'win32'
    ? [
        ['.venv', 'Scripts', 'python.exe'],
        ['.venv', 'bin', 'python'],
      ]
    : [
        ['.venv', 'bin', 'python'],
        ['.venv', 'Scripts', 'python.exe'],
      ];
  for (const parts of venvParts) {
    const candidate = path.join(pythonDir, ...parts);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python';
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;

  let range = '5y';
  let source = 'live';
  let warmup = 60;
  let step = 63;
  let blend = 0.70;
  let tcBps = 2.0;
  let purge = false;
  let lagUs10y = false;
  let execDelay = false;
  let forceRefresh = false;

  try {
    const rawRange = (sp.get('range') || '5y').trim().toLowerCase();
    if (!VALID_RANGES.has(rawRange)) {
      throw new Error('range must be one of 2y, 3y, 5y, 10y');
    }
    range = rawRange;

    const rawSource = (sp.get('source') || 'live').trim().toLowerCase();
    if (!VALID_SOURCES.has(rawSource)) {
      throw new Error('source must be live or local');
    }
    source = rawSource;

    warmup = parseNumber(sp.get('warmup'), 60, 30, 120, 'warmup', true);
    step = parseNumber(sp.get('step'), 63, 21, 126, 'step', true);
    blend = parseNumber(sp.get('blend'), 0.70, 0, 1, 'blend', false);
    tcBps = parseNumber(sp.get('tc_bps'), 2.0, 0, 25, 'tc_bps', false);
    purge = parseBoolean(sp.get('purge'), false);
    lagUs10y = parseBoolean(sp.get('lag_us10y'), false);
    execDelay = parseBoolean(sp.get('exec_delay'), false);
    forceRefresh = parseBoolean(sp.get('force_refresh'), false);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid query parameters' },
      { status: 400 }
    );
  }

  const normalizedParams = new URLSearchParams({
    range,
    source,
    warmup: String(warmup),
    step: String(step),
    blend: blend.toFixed(4),
    tc_bps: tcBps.toFixed(2),
    purge: String(purge),
    lag_us10y: String(lagUs10y),
    exec_delay: String(execDelay),
  });
  const cacheKey = normalizedParams.toString();

  if (!forceRefresh) {
    const hit = routeCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return NextResponse.json(hit.payload, { headers: { 'Cache-Control': 'no-store' } });
    }
  }

  const configuredBackend = process.env.PYTHON_BACKEND_URL?.trim();
  if (configuredBackend) {
    try {
      const upstreamParams = new URLSearchParams(normalizedParams);
      if (forceRefresh) upstreamParams.set('force_refresh', 'true');
      const url = `${configuredBackend.replace(/\/+$/, '')}/api/sure/dashboard?${upstreamParams.toString()}`;
      const res = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(58_000),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = typeof body?.detail === 'string' ? body.detail : `SURE backend failed (${res.status})`;
        return NextResponse.json({ error: msg }, { status: res.status >= 400 && res.status < 600 ? res.status : 502 });
      }
      routeCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload: body });
      return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Failed to reach Python SURE backend' },
        { status: 502 }
      );
    }
  }

  // Local execution via Hydra_Project/python/.venv (never bundled or used on Vercel)
  if (process.env.VERCEL) {
    return NextResponse.json(
      { error: 'PYTHON_BACKEND_URL is not configured for Vercel SURE backend.' },
      { status: 503 }
    );
  }

  try {
    const pythonDir = path.resolve(process.cwd(), ...['..', 'python']);
    const scriptPath = path.join(pythonDir, 'spx_sure_engine.py');
    const pythonBin = resolvePythonExecutable(pythonDir);

    const args = [
      scriptPath,
      '--source',
      source,
      '--range',
      range,
      '--warmup',
      String(warmup),
      '--step',
      String(step),
      '--blend',
      String(blend),
      '--tc-bps',
      String(tcBps),
      '--format',
      'compact',
    ];
    if (purge) args.push('--purge');
    if (lagUs10y) args.push('--lag-us10y');
    if (execDelay) args.push('--exec-delay');
    if (forceRefresh) args.push('--force-refresh');

    const { stdout } = await execFileAsync(pythonBin, args, {
      cwd: pythonDir,
      timeout: 90_000,
      maxBuffer: 25 * 1024 * 1024,
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
    });

    const parsed = JSON.parse(stdout);
    if (parsed && typeof parsed === 'object' && 'error' in parsed && !('module1_regime_label' in parsed)) {
      return NextResponse.json({ error: String((parsed as { error: unknown }).error) }, { status: 502 });
    }

    routeCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload: parsed });
    return NextResponse.json(parsed, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    let msg = err instanceof Error ? err.message : 'SURE engine execution failed';
    const maybeStdout = (err as { stdout?: string })?.stdout;
    if (maybeStdout) {
      try {
        const parsedErr = JSON.parse(maybeStdout);
        if (parsedErr?.error) msg = String(parsedErr.error);
      } catch {
        // ignore JSON parse failure
      }
    }
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
