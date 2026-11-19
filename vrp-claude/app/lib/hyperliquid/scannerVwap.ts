export type RthSessionState = "live_rth" | "prev_rth" | "unavailable";

export type VwapBias =
  | "above_both"
  | "below_both"
  | "above_global"
  | "above_rth"
  | "pending";

export interface VwapCandle {
  t: number;
  h?: number;
  l?: number;
  c: number;
  v?: number;
}

export interface VwapSeedState {
  globalAnchorStartMs: number;
  globalPvClosed: number;
  globalVolClosed: number;
  rthAnchorDateKey: string | null;
  rthSessionState: RthSessionState;
  rthPvClosed: number;
  rthVolClosed: number;
  activeBucketStartMs: number;
  activeHigh: number;
  activeLow: number;
  activeVol: number;
  lastTickPrice: number | null;
  lastDayNtlVlm: number | null;
  intervalSeconds: number;
  granularitySupportsRth: boolean;
}

export interface TickerVwapSnapshot {
  globalVwap: number | null;
  rthVwap: number | null;
  distGlobalVwapPct: number | null;
  distRthVwapPct: number | null;
  rthSessionState: RthSessionState;
  rthAnchorDateKey: string | null;
  vwapBias: VwapBias;
}

export interface NyTimeParts {
  dateKey: string;
  weekday: number; // 0 = Sun .. 6 = Sat
  minuteOfDay: number; // 0 .. 1439
}

const NY_DAY_WEEKDAY: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const nyFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export const RTH_OPEN_MINUTE_ET = 9 * 60 + 30; // 09:30 ET (570)
export const RTH_CLOSE_MINUTE_ET = 16 * 60; // 16:00 ET (960)
const DAY_MS = 86_400_000;

/**
 * Extracts America/New_York calendar date, weekday, and minute-of-day with automatic DST handling.
 */
export function getNyTimeParts(tsMs: number): NyTimeParts {
  const parts = nyFormatter.formatToParts(new Date(tsMs));
  let weekday = 0;
  let year = "1970";
  let month = "01";
  let day = "01";
  let hour = 0;
  let minute = 0;

  for (const p of parts) {
    if (p.type === "weekday") weekday = NY_DAY_WEEKDAY[p.value] ?? 0;
    else if (p.type === "year") year = p.value;
    else if (p.type === "month") month = p.value;
    else if (p.type === "day") day = p.value;
    else if (p.type === "hour") hour = Number(p.value) % 24;
    else if (p.type === "minute") minute = Number(p.value);
  }

  return {
    dateKey: `${year}-${month}-${day}`,
    weekday,
    minuteOfDay: hour * 60 + minute,
  };
}

export function isWeekdayNy(parts: NyTimeParts): boolean {
  return parts.weekday >= 1 && parts.weekday <= 5;
}

export function isMinuteInRth(parts: NyTimeParts): boolean {
  return (
    isWeekdayNy(parts) &&
    parts.minuteOfDay >= RTH_OPEN_MINUTE_ET &&
    parts.minuteOfDay < RTH_CLOSE_MINUTE_ET
  );
}

export function utcDayStartMs(tsMs: number): number {
  return Math.floor(tsMs / DAY_MS) * DAY_MS;
}

function candleTypicalPrice(bar: VwapCandle): number {
  const c = bar.c;
  const h = typeof bar.h === "number" && Number.isFinite(bar.h) && bar.h > 0 ? bar.h : c;
  const l = typeof bar.l === "number" && Number.isFinite(bar.l) && bar.l > 0 ? bar.l : c;
  return (h + l + c) / 3;
}

function candleVolume(bar: VwapCandle): number {
  return typeof bar.v === "number" && Number.isFinite(bar.v) && bar.v > 0 ? bar.v : 0;
}

/**
 * Seeds Global/Main VWAP (anchored 00:00 UTC) and US RTH Session VWAP (anchored 09:30-16:00 America/New_York)
 * from ordered historical Hyperliquid candles.
 */
export function buildVwapSeedState(
  candles: VwapCandle[],
  intervalSeconds: number,
  initialDayNtlVlm: number | null = null,
  nowMs = Date.now(),
): VwapSeedState {
  const intervalMs = Math.max(60, intervalSeconds) * 1000;
  const activeBucketStartMs = Math.floor(nowMs / intervalMs) * intervalMs;
  const globalAnchorStartMs = utcDayStartMs(nowMs);
  const granularitySupportsRth = intervalSeconds <= 3600;

  const sorted = [...candles]
    .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c) && b.c > 0)
    .sort((a, b) => a.t - b.t);

  const closedBars = sorted.filter((b) => b.t + intervalMs <= nowMs);
  const activeBar = sorted.find((b) => b.t + intervalMs > nowMs && b.t <= nowMs);

  let globalPvClosed = 0;
  let globalVolClosed = 0;

  for (const bar of closedBars) {
    if (bar.t < globalAnchorStartMs) continue;
    const vol = candleVolume(bar);
    if (vol <= 0) continue;
    globalPvClosed += candleTypicalPrice(bar) * vol;
    globalVolClosed += vol;
  }

  const nowNy = getNyTimeParts(nowMs);
  const currentlyInRth = isMinuteInRth(nowNy);

  let rthAnchorDateKey: string | null = null;
  let rthSessionState: RthSessionState = "unavailable";
  let rthPvClosed = 0;
  let rthVolClosed = 0;

  if (granularitySupportsRth) {
    if (currentlyInRth) {
      rthAnchorDateKey = nowNy.dateKey;
      rthSessionState = "live_rth";
    } else {
      // Find the most recent NY weekday RTH session date present in historical candles (with positive volume)
      for (let i = closedBars.length - 1; i >= 0; i--) {
        const bar = closedBars[i];
        if (candleVolume(bar) <= 0) continue;
        const p = getNyTimeParts(bar.t);
        if (isMinuteInRth(p)) {
          rthAnchorDateKey = p.dateKey;
          rthSessionState = "prev_rth";
          break;
        }
      }
      if (!rthAnchorDateKey && activeBar && candleVolume(activeBar) > 0) {
        const p = getNyTimeParts(activeBar.t);
        if (isMinuteInRth(p)) {
          rthAnchorDateKey = p.dateKey;
          rthSessionState = "prev_rth";
        }
      }
    }

    if (rthAnchorDateKey) {
      for (const bar of closedBars) {
        const p = getNyTimeParts(bar.t);
        if (p.dateKey !== rthAnchorDateKey || !isMinuteInRth(p)) continue;
        const vol = candleVolume(bar);
        if (vol <= 0) continue;
        rthPvClosed += candleTypicalPrice(bar) * vol;
        rthVolClosed += vol;
      }
    }
  }

  const fallbackPrice = activeBar?.c ?? sorted.at(-1)?.c ?? 0;
  const activeHigh =
    activeBar && typeof activeBar.h === "number" && Number.isFinite(activeBar.h) && activeBar.h > 0
      ? activeBar.h
      : fallbackPrice;
  const activeLow =
    activeBar && typeof activeBar.l === "number" && Number.isFinite(activeBar.l) && activeBar.l > 0
      ? activeBar.l
      : fallbackPrice;

  return {
    globalAnchorStartMs,
    globalPvClosed,
    globalVolClosed,
    rthAnchorDateKey,
    rthSessionState,
    rthPvClosed,
    rthVolClosed,
    activeBucketStartMs,
    activeHigh,
    activeLow,
    activeVol: activeBar ? candleVolume(activeBar) : 0,
    lastTickPrice: fallbackPrice > 0 ? fallbackPrice : null,
    lastDayNtlVlm: initialDayNtlVlm,
    intervalSeconds,
    granularitySupportsRth,
  };
}

/**
 * Updates live Global VWAP and RTH Session VWAP accumulators in O(1) for every incoming WebSocket tick,
 * cleanly handling bar rollovers, 00:00 UTC resets, and 09:30 / 16:00 ET RTH session transitions.
 */
export function rollVwapSeedOnTick(
  seed: VwapSeedState,
  livePrice: number,
  dayNtlVlm: number | null,
  nowMs = Date.now(),
): VwapSeedState {
  if (!Number.isFinite(livePrice) || livePrice <= 0) return seed;

  const intervalMs = Math.max(60, seed.intervalSeconds) * 1000;
  const curBucket = Math.floor(nowMs / intervalMs) * intervalMs;
  const curUtcDay = utcDayStartMs(nowMs);
  const nowNy = getNyTimeParts(nowMs);
  const inRthNow = isMinuteInRth(nowNy);

  let {
    globalAnchorStartMs,
    globalPvClosed,
    globalVolClosed,
    rthAnchorDateKey,
    rthSessionState,
    rthPvClosed,
    rthVolClosed,
    activeBucketStartMs,
    activeHigh,
    activeLow,
    activeVol,
    lastTickPrice,
    lastDayNtlVlm,
  } = seed;

  // Flush completed active bar if wall clock moved into a new timeframe bucket
  if (curBucket > activeBucketStartMs) {
    const closePx = lastTickPrice ?? livePrice;
    const closedHigh = activeHigh > 0 ? activeHigh : closePx;
    const closedLow = activeLow > 0 ? activeLow : closePx;
    const activeTp = (closedHigh + closedLow + closePx) / 3;

    if (activeVol > 0) {
      if (activeBucketStartMs >= globalAnchorStartMs) {
        globalPvClosed += activeTp * activeVol;
        globalVolClosed += activeVol;
      }
      if (seed.granularitySupportsRth && rthAnchorDateKey) {
        const barNy = getNyTimeParts(activeBucketStartMs);
        if (barNy.dateKey === rthAnchorDateKey && isMinuteInRth(barNy)) {
          rthPvClosed += activeTp * activeVol;
          rthVolClosed += activeVol;
        }
      }
    }

    activeBucketStartMs = curBucket;
    activeHigh = livePrice;
    activeLow = livePrice;
    activeVol = 0;
  }

  // Handle 00:00 UTC rollover for Global VWAP
  if (curUtcDay > globalAnchorStartMs) {
    globalAnchorStartMs = curUtcDay;
    globalPvClosed = 0;
    globalVolClosed = 0;
  }

  // Handle US RTH session open/close transitions
  if (seed.granularitySupportsRth) {
    if (inRthNow) {
      if (rthAnchorDateKey !== nowNy.dateKey) {
        rthAnchorDateKey = nowNy.dateKey;
        rthPvClosed = 0;
        rthVolClosed = 0;
      }
      rthSessionState = "live_rth";
    } else if (rthSessionState === "live_rth") {
      // Transitioned out of RTH (e.g., crossed 16:00 ET); lock completed RTH session if volume accrued
      rthSessionState = rthVolClosed > 0 ? "prev_rth" : "unavailable";
    }
  }

  activeHigh = activeHigh > 0 ? Math.max(activeHigh, livePrice) : livePrice;
  activeLow = activeLow > 0 ? Math.min(activeLow, livePrice) : livePrice;

  if (
    dayNtlVlm !== null &&
    Number.isFinite(dayNtlVlm) &&
    lastDayNtlVlm !== null &&
    Number.isFinite(lastDayNtlVlm) &&
    dayNtlVlm > lastDayNtlVlm
  ) {
    const baseDelta = (dayNtlVlm - lastDayNtlVlm) / livePrice;
    if (Number.isFinite(baseDelta) && baseDelta > 0) {
      activeVol += baseDelta;
    }
  }

  return {
    ...seed,
    globalAnchorStartMs,
    globalPvClosed,
    globalVolClosed,
    rthAnchorDateKey,
    rthSessionState,
    rthPvClosed,
    rthVolClosed,
    activeBucketStartMs,
    activeHigh,
    activeLow,
    activeVol,
    lastTickPrice: livePrice,
    lastDayNtlVlm: dayNtlVlm ?? lastDayNtlVlm,
  };
}

/**
 * Evaluates live Global/Main VWAP, RTH Session VWAP, percentage distances, and composite VWAP bias.
 */
export function evaluateVwapSnapshot(
  livePrice: number,
  seed: VwapSeedState | null,
): TickerVwapSnapshot {
  if (!seed || !Number.isFinite(livePrice) || livePrice <= 0) {
    return {
      globalVwap: null,
      rthVwap: null,
      distGlobalVwapPct: null,
      distRthVwapPct: null,
      rthSessionState: "unavailable",
      rthAnchorDateKey: null,
      vwapBias: "pending",
    };
  }

  const activeHigh = seed.activeHigh > 0 ? Math.max(seed.activeHigh, livePrice) : livePrice;
  const activeLow = seed.activeLow > 0 ? Math.min(seed.activeLow, livePrice) : livePrice;
  const activeTp = (activeHigh + activeLow + livePrice) / 3;

  const totalGlobalVol = seed.globalVolClosed + seed.activeVol;
  const globalVwap =
    totalGlobalVol > 0
      ? (seed.globalPvClosed + activeTp * seed.activeVol) / totalGlobalVol
      : null;

  let rthVwap: number | null = null;
  if (seed.rthSessionState === "live_rth") {
    const totalRthVol = seed.rthVolClosed + seed.activeVol;
    if (totalRthVol > 0) {
      rthVwap = (seed.rthPvClosed + activeTp * seed.activeVol) / totalRthVol;
    }
  } else if (seed.rthSessionState === "prev_rth" && seed.rthVolClosed > 0) {
    rthVwap = seed.rthPvClosed / seed.rthVolClosed;
  }

  const distGlobalVwapPct =
    globalVwap !== null && globalVwap > 0
      ? ((livePrice - globalVwap) / globalVwap) * 100
      : null;
  const distRthVwapPct =
    rthVwap !== null && rthVwap > 0
      ? ((livePrice - rthVwap) / rthVwap) * 100
      : null;

  let vwapBias: VwapBias = "pending";
  if (globalVwap !== null && rthVwap !== null) {
    const aboveGlobal = livePrice > globalVwap;
    const aboveRth = livePrice > rthVwap;
    if (aboveGlobal && aboveRth) vwapBias = "above_both";
    else if (!aboveGlobal && !aboveRth) vwapBias = "below_both";
    else if (aboveGlobal) vwapBias = "above_global";
    else vwapBias = "above_rth";
  } else if (globalVwap !== null) {
    vwapBias = livePrice > globalVwap ? "above_global" : "below_both";
  }

  return {
    globalVwap,
    rthVwap,
    distGlobalVwapPct,
    distRthVwapPct,
    rthSessionState: seed.rthSessionState,
    rthAnchorDateKey: seed.rthAnchorDateKey,
    vwapBias,
  };
}

