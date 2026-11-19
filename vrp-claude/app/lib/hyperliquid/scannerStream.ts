import { hyperInfo } from "../chart-studio/hyperliquidInfo";
import {
  EmaConfig,
  EmaSeedState,
  ScannerTickerRow,
  ScannerTimeframe,
  buildEmaSeedState,
  buildScannerRow,
  rollEmaSeedIfBoundaryCrossed,
  timeframeSeconds,
} from "./scannerEma";
import {
  Hip3UniverseSnapshot,
  RawAssetCtx,
  fetchHip3Universe,
} from "./scannerUniverse";
import {
  OrbSeedState,
  OrbWindowMinutes,
  buildOrbSeedState,
  rollOrbSeedOnTick,
} from "./scannerOrb";
import {
  VwapSeedState,
  buildVwapSeedState,
  rollVwapSeedOnTick,
} from "./scannerVwap";

export type WsStreamStatus = "Connecting" | "Live" | "Reconnecting" | "Error";

export interface ScannerRawCandle {
  t: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface ScannerStreamEvent {
  status: WsStreamStatus;
  universe: Hip3UniverseSnapshot | null;
  rows: ScannerTickerRow[];
  emaReadyCount: number;
  vwapReadyCount: number;
  emaTargetCount: number;
  candleRevision?: number;
  lastTickAt: number | null;
  error: string | null;
}

type RawCandle = ScannerRawCandle;

interface TickSample {
  ts: number;
  px: number;
}

const CANDLE_CACHE_TTL_MS = 90_000;
const WS_URL = "wss://api.hyperliquid.xyz/ws";
const TICK_WINDOW_MS = 6 * 60_000;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

function deltaSince(samples: TickSample[] | undefined, nowMs: number, agoMs: number, currentPx: number): number | null {
  if (!samples || samples.length < 2 || currentPx <= 0) return null;
  const targetTs = nowMs - agoMs;
  // Require samples spanning at least 15s for 1m delta or 60s for 5m delta so freshly connected streams stay honest
  const oldest = samples[0];
  if (nowMs - oldest.ts < Math.min(agoMs * 0.25, 20_000)) return null;
  let ref = oldest;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].ts <= targetTs) ref = samples[i];
    else break;
  }
  return ref.px > 0 ? ((currentPx - ref.px) / ref.px) * 100 : null;
}

/**
 * Manages a single real-time Hyperliquid WebSocket connection (`allDexsAssetCtxs`)
 * paired with a rate-budgeted HIP-3 historical candle warmup queue for live EMA calculation.
 */
export class HyperliquidScannerEngine {
  private listeners = new Set<(ev: ScannerStreamEvent) => void>();
  private abort = new AbortController();
  private ws: WebSocket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private closed = false;
  private dirty = false;

  private status: WsStreamStatus = "Connecting";
  private error: string | null = null;
  private universe: Hip3UniverseSnapshot | null = null;
  private ctxBySymbol = new Map<string, RawAssetCtx>();
  private prevMarkBySymbol = new Map<string, number>();
  private tickHistory = new Map<string, TickSample[]>();

  private candleCache = new Map<string, { candles: RawCandle[]; fetchedAt: number }>();
  private seedBySymbol = new Map<string, EmaSeedState>();
  private vwapSeedBySymbol = new Map<string, VwapSeedState>();
  private orbSeedBySymbol = new Map<string, OrbSeedState>();
  private timeframe: ScannerTimeframe = "15m";
  private emaConfig: EmaConfig = { fastPeriod: 9, slowPeriod: 21, trendPeriod: 50 };
  private orbMinutes: OrbWindowMinutes = 30;
  private prioritySymbols: string[] = [];
  private lastTickAt: number | null = null;
  private warmupGeneration = 0;
  private emaTargetCount = 0;
  private candleRevision = 0;

  constructor(
    initialTf: ScannerTimeframe,
    initialEma: EmaConfig,
    initialOrbMinutes: OrbWindowMinutes = 30,
  ) {
    this.timeframe = initialTf;
    this.emaConfig = initialEma;
    this.orbMinutes = initialOrbMinutes;
  }

  public subscribe(listener: (ev: ScannerStreamEvent) => void): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1 && !this.universe && !this.ws) {
      void this.start();
    } else {
      listener(this.snapshot());
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.destroy();
      }
    };
  }

  public setParameters(
    tf: ScannerTimeframe,
    emaConfig: EmaConfig,
    prioritySymbols: string[] = [],
    orbMinutes: OrbWindowMinutes = this.orbMinutes,
  ): void {
    const tfChanged = this.timeframe !== tf;
    const cfgChanged =
      this.emaConfig.fastPeriod !== emaConfig.fastPeriod ||
      this.emaConfig.slowPeriod !== emaConfig.slowPeriod ||
      this.emaConfig.trendPeriod !== emaConfig.trendPeriod ||
      this.orbMinutes !== orbMinutes;
    this.timeframe = tf;
    this.emaConfig = { ...emaConfig };
    this.orbMinutes = orbMinutes;
    this.prioritySymbols = prioritySymbols;

    if (tfChanged) {
      this.seedBySymbol.clear();
      this.vwapSeedBySymbol.clear();
      this.orbSeedBySymbol.clear();
      void this.runCandleWarmup();
    } else if (cfgChanged) {
      this.reseedFromCandleCache();
    }
    this.emit();
  }

  public getCandles(symbol: string, tf: ScannerTimeframe = this.timeframe): ScannerRawCandle[] {
    return this.candleCache.get(`${symbol}:${tf}`)?.candles ?? [];
  }

  public async refreshAll(): Promise<void> {
    this.candleCache.clear();
    this.candleRevision += 1;
    this.seedBySymbol.clear();
    this.vwapSeedBySymbol.clear();
    this.orbSeedBySymbol.clear();
    await this.bootstrapUniverse();
    void this.runCandleWarmup();
  }

  private resolveOrbSeed(symbol: string, tf: ScannerTimeframe, primaryCandles: RawCandle[], nowMs: number): OrbSeedState {
    if (tf === "5m" || tf === "15m") {
      return buildOrbSeedState(primaryCandles, timeframeSeconds(tf), this.orbMinutes, nowMs);
    }
    for (const fineTf of ["15m", "5m"] as const) {
      const fineHit = this.candleCache.get(`${symbol}:${fineTf}`);
      if (fineHit && fineHit.candles.length > 0) {
        return buildOrbSeedState(fineHit.candles, timeframeSeconds(fineTf), this.orbMinutes, nowMs);
      }
    }
    return buildOrbSeedState(primaryCandles, timeframeSeconds(tf), this.orbMinutes, nowMs);
  }

  private resolveVwapSeed(symbol: string, tf: ScannerTimeframe, primaryCandles: RawCandle[], nowMs: number): VwapSeedState {
    const initialNtl = Number(this.ctxBySymbol.get(symbol)?.dayNtlVlm ?? NaN);
    const dayNtl = Number.isFinite(initialNtl) ? initialNtl : null;
    if (tf === "5m" || tf === "15m" || tf === "1h") {
      return buildVwapSeedState(primaryCandles, timeframeSeconds(tf), dayNtl, nowMs);
    }
    for (const fineTf of ["15m", "1h", "5m"] as const) {
      const fineHit = this.candleCache.get(`${symbol}:${fineTf}`);
      if (fineHit && fineHit.candles.length > 0) {
        return buildVwapSeedState(fineHit.candles, timeframeSeconds(fineTf), dayNtl, nowMs);
      }
    }
    return buildVwapSeedState(primaryCandles, timeframeSeconds(tf), dayNtl, nowMs);
  }

  private reseedFromCandleCache(): void {
    if (!this.universe) return;
    const now = Date.now();
    for (const c of this.universe.contracts) {
      const hit = this.candleCache.get(`${c.symbol}:${this.timeframe}`);
      if (hit) {
        this.seedBySymbol.set(
          c.symbol,
          buildEmaSeedState(hit.candles, this.emaConfig, this.timeframe, now),
        );
        this.vwapSeedBySymbol.set(
          c.symbol,
          this.resolveVwapSeed(c.symbol, this.timeframe, hit.candles, now),
        );
        this.orbSeedBySymbol.set(
          c.symbol,
          this.resolveOrbSeed(c.symbol, this.timeframe, hit.candles, now),
        );
      }
    }
  }

  private async start(): Promise<void> {
    this.flushTimer = setInterval(() => {
      if (this.dirty) {
        this.dirty = false;
        this.emit();
      }
    }, 250);

    await this.bootstrapUniverse();
    if (this.closed) return;
    this.connectWs();
    void this.runCandleWarmup();
  }

  private async bootstrapUniverse(): Promise<void> {
    try {
      this.error = null;
      const univ = await fetchHip3Universe(this.abort.signal);
      if (this.closed) return;
      this.universe = univ;
      const now = Date.now();
      for (const c of univ.contracts) {
        if (c.initialCtx && !this.ctxBySymbol.has(c.symbol)) {
          this.ctxBySymbol.set(c.symbol, c.initialCtx);
          const px = Number(c.initialCtx.markPx ?? c.initialCtx.oraclePx ?? 0);
          if (px > 0) this.recordTick(c.symbol, px, now);
        }
      }
      this.emit();
    } catch (err) {
      if (!this.abort.signal.aborted) {
        this.error = err instanceof Error ? err.message : "Failed to load Hyperliquid HIP-3 catalog";
        this.status = "Error";
        this.emit();
      }
    }
  }

  private recordTick(symbol: string, markPx: number, nowMs: number): void {
    if (!Number.isFinite(markPx) || markPx <= 0) return;
    let buf = this.tickHistory.get(symbol);
    if (!buf) {
      buf = [];
      this.tickHistory.set(symbol, buf);
    }
    const last = buf.at(-1);
    if (!last || nowMs - last.ts >= 1000 || last.px !== markPx) {
      buf.push({ ts: nowMs, px: markPx });
      while (buf.length > 0 && nowMs - buf[0].ts > TICK_WINDOW_MS) {
        buf.shift();
      }
    }
  }

  private connectWs(): void {
    if (this.closed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.status = this.attempts > 0 ? "Reconnecting" : "Connecting";
    this.emit();

    const ws = new WebSocket(WS_URL);
    this.ws = ws;
    let lastMsgAt = Date.now();

    ws.onopen = () => {
      if (this.closed || this.ws !== ws) return;
      this.attempts = 0;
      this.error = null;
      this.status = "Live";
      ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "allDexsAssetCtxs" } }));
      this.emit();

      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.ws !== ws) return;
        if (Date.now() - lastMsgAt > 45_000) {
          ws.close();
          return;
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ method: "ping" }));
        }
      }, 20_000);
    };

    ws.onmessage = (event) => {
      lastMsgAt = Date.now();
      if (!this.universe) return;
      try {
        const msg = JSON.parse(String(event.data));
        if (msg?.channel === "allDexsAssetCtxs" && Array.isArray(msg?.data?.ctxs)) {
          const now = Date.now();
          let updatedAny = false;
          for (const pair of msg.data.ctxs as Array<[string, RawAssetCtx[]]>) {
            if (!Array.isArray(pair) || pair.length < 2) continue;
            const [dex, arr] = pair;
            if (!dex || !Array.isArray(arr)) continue;
            for (let idx = 0; idx < arr.length; idx++) {
              const meta = this.universe.byDexAndIndex.get(`${dex}:${idx}`);
              if (!meta) continue;
              const ctx = arr[idx];
              const prevCtx = this.ctxBySymbol.get(meta.symbol);
              const oldPx = Number(prevCtx?.markPx ?? prevCtx?.oraclePx ?? NaN);
              if (Number.isFinite(oldPx) && oldPx > 0) {
                this.prevMarkBySymbol.set(meta.symbol, oldPx);
              }
              this.ctxBySymbol.set(meta.symbol, ctx);
              const newPx = Number(ctx.markPx ?? ctx.oraclePx ?? NaN);
              const newNtl = Number(ctx.dayNtlVlm ?? NaN);
              const dayNtl = Number.isFinite(newNtl) ? newNtl : null;
              if (Number.isFinite(newPx) && newPx > 0) {
                this.recordTick(meta.symbol, newPx, now);
                const seed = this.seedBySymbol.get(meta.symbol);
                if (seed) {
                  this.seedBySymbol.set(
                    meta.symbol,
                    rollEmaSeedIfBoundaryCrossed(seed, newPx, this.emaConfig, this.timeframe, now),
                  );
                }
                const vwapSeed = this.vwapSeedBySymbol.get(meta.symbol);
                if (vwapSeed) {
                  this.vwapSeedBySymbol.set(
                    meta.symbol,
                    rollVwapSeedOnTick(vwapSeed, newPx, dayNtl, now),
                  );
                }
                const orbSeed = this.orbSeedBySymbol.get(meta.symbol);
                if (orbSeed) {
                  this.orbSeedBySymbol.set(
                    meta.symbol,
                    rollOrbSeedOnTick(orbSeed, newPx, now),
                  );
                }
              }
              updatedAny = true;
            }
          }
          if (updatedAny) {
            this.lastTickAt = now;
            this.dirty = true;
          }
        }
      } catch {
        // Ignore control frames such as pong / subscriptionResponse
      }
    };

    ws.onerror = () => {
      if (this.ws === ws) ws.close();
    };

    ws.onclose = () => {
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.closed || this.ws !== ws) return;
      this.status = "Reconnecting";
      this.emit();
      const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempts++, 5)) + Math.random() * 400;
      this.reconnectTimer = setTimeout(() => this.connectWs(), delay);
    };
  }

  private async runCandleWarmup(): Promise<void> {
    const gen = ++this.warmupGeneration;
    if (!this.universe) return;

    const tf = this.timeframe;
    const prioritySet = new Set(this.prioritySymbols);

    // Prioritize stock/ETF/pre-IPO contracts first, sorted by watchlist + 24h notional volume
    const ordered = [...this.universe.contracts]
      .sort((a, b) => {
        const aNonStock = a.category === "macro_non_stock" ? 1 : 0;
        const bNonStock = b.category === "macro_non_stock" ? 1 : 0;
        if (aNonStock !== bNonStock) return aNonStock - bNonStock;
        const aPrio = prioritySet.has(a.symbol) ? 1 : 0;
        const bPrio = prioritySet.has(b.symbol) ? 1 : 0;
        if (aPrio !== bPrio) return bPrio - aPrio;
        const aVol = Number(this.ctxBySymbol.get(a.symbol)?.dayNtlVlm ?? 0) || 0;
        const bVol = Number(this.ctxBySymbol.get(b.symbol)?.dayNtlVlm ?? 0) || 0;
        return bVol - aVol;
      });

    this.emaTargetCount = ordered.length;
    this.emit();

    const maxPeriod = Math.max(
      this.emaConfig.fastPeriod,
      this.emaConfig.slowPeriod,
      this.emaConfig.trendPeriod,
    );
    const minSessionBars =
      tf === "5m" ? 900 : tf === "15m" ? 384 : tf === "1h" ? 168 : 120;
    const barCount = Math.min(1200, Math.max(minSessionBars, maxPeriod * 2 + 20));
    const lookbackMs = timeframeSeconds(tf) * 1000 * barCount;

    // Fast wave for top 40 most liquid contracts (keeps weight well under 1200/min limit),
    // then paced background warmup for remaining contracts.
    const FAST_WAVE_COUNT = 40;
    const batchSize = 4;

    for (let i = 0; i < ordered.length; i += batchSize) {
      if (this.closed || gen !== this.warmupGeneration) return;
      const chunk = ordered.slice(i, i + batchSize);
      const endTime = Date.now();
      const startTime = endTime - lookbackMs;

      await Promise.all(
        chunk.map(async (meta) => {
          const cacheKey = `${meta.symbol}:${tf}`;
          const cached = this.candleCache.get(cacheKey);
          if (cached && endTime - cached.fetchedAt < CANDLE_CACHE_TTL_MS) {
            this.seedBySymbol.set(
              meta.symbol,
              buildEmaSeedState(cached.candles, this.emaConfig, tf, endTime),
            );
            this.vwapSeedBySymbol.set(
              meta.symbol,
              this.resolveVwapSeed(meta.symbol, tf, cached.candles, endTime),
            );
            this.orbSeedBySymbol.set(
              meta.symbol,
              this.resolveOrbSeed(meta.symbol, tf, cached.candles, endTime),
            );
            return;
          }

          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const raw = (await hyperInfo(
                {
                  type: "candleSnapshot",
                  req: { coin: meta.symbol, interval: tf, startTime, endTime },
                },
                this.abort.signal,
              )) as Array<Record<string, unknown>>;

              if (this.closed || gen !== this.warmupGeneration) return;
              if (Array.isArray(raw)) {
                const candles: RawCandle[] = raw
                  .map((r) => {
                    const c = Number(r.c);
                    const h = Number(r.h ?? c);
                    const l = Number(r.l ?? c);
                    const v = Number(r.v ?? 0);
                    return {
                      t: Number(r.t),
                      h: Number.isFinite(h) && h > 0 ? h : c,
                      l: Number.isFinite(l) && l > 0 ? l : c,
                      c,
                      v: Number.isFinite(v) && v >= 0 ? v : 0,
                    };
                  })
                  .filter((r) => Number.isFinite(r.t) && Number.isFinite(r.c) && r.c > 0);
                const nowSnap = Date.now();
                this.candleCache.set(cacheKey, { candles, fetchedAt: nowSnap });
                this.candleRevision += 1;
                this.seedBySymbol.set(
                  meta.symbol,
                  buildEmaSeedState(candles, this.emaConfig, tf, nowSnap),
                );
                this.vwapSeedBySymbol.set(
                  meta.symbol,
                  this.resolveVwapSeed(meta.symbol, tf, candles, nowSnap),
                );
                this.orbSeedBySymbol.set(
                  meta.symbol,
                  this.resolveOrbSeed(meta.symbol, tf, candles, nowSnap),
                );
              }
              return;
            } catch {
              await sleep(1200 * (attempt + 1), this.abort.signal);
            }
          }
        }),
      );

      this.dirty = true;
      // Gentle pacing after top wave to stay comfortably inside Hyperliquid's 1200 weight/min cap
      const pauseMs = i < FAST_WAVE_COUNT ? 160 : 1250;
      await sleep(pauseMs, this.abort.signal);
    }

    if (!this.closed && gen === this.warmupGeneration) {
      this.emit();
    }
  }

  public snapshot(): ScannerStreamEvent {
    const now = Date.now();
    const rows: ScannerTickerRow[] = [];
    let emaReadyCount = 0;
    let vwapReadyCount = 0;

    if (this.universe) {
      for (const meta of this.universe.contracts) {
        const ctx = this.ctxBySymbol.get(meta.symbol);
        if (!ctx) continue;
        const seed = this.seedBySymbol.get(meta.symbol) ?? null;
        const vwapSeed = this.vwapSeedBySymbol.get(meta.symbol) ?? null;
        const orbSeed = this.orbSeedBySymbol.get(meta.symbol) ?? null;
        if (seed && seed.prevClosedFast !== null) emaReadyCount += 1;

        const samples = this.tickHistory.get(meta.symbol);
        const curPx = Number(ctx.markPx ?? ctx.oraclePx ?? 0);
        const d1 = deltaSince(samples, now, 60_000, curPx);
        const d5 = deltaSince(samples, now, 300_000, curPx);
        const prevMark = this.prevMarkBySymbol.get(meta.symbol) ?? null;

        const row = buildScannerRow(
          meta,
          ctx,
          seed,
          this.emaConfig,
          d1,
          d5,
          prevMark,
          now,
          vwapSeed,
          orbSeed,
        );
        if (row.vwap.globalVwap !== null || row.vwap.rthVwap !== null) vwapReadyCount += 1;
        rows.push(row);
      }
    }

    return {
      status: this.status,
      universe: this.universe,
      rows,
      emaReadyCount,
      vwapReadyCount,
      emaTargetCount: this.emaTargetCount || (this.universe?.contracts.length ?? 0),
      candleRevision: this.candleRevision,
      lastTickAt: this.lastTickAt,
      error: this.error,
    };
  }

  private emit(): void {
    const snap = this.snapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  public destroy(): void {
    this.closed = true;
    this.warmupGeneration += 1;
    this.abort.abort();
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
    this.ws = null;
    this.listeners.clear();
  }
}

