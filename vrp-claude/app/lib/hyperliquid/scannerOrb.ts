import {
  RTH_OPEN_MINUTE_ET,
  VwapCandle,
  getNyTimeParts,
  isWeekdayNy,
} from "./scannerVwap";

export type OrbWindowMinutes = 15 | 30 | 60;

export const ORB_WINDOWS: { value: OrbWindowMinutes; label: string }[] = [
  { value: 15, label: "15m" },
  { value: 30, label: "30m" },
  { value: 60, label: "60m" },
];

export type OrbStatus = "forming" | "locked" | "prev_session" | "unavailable";

export type OrbSignal =
  | "breakout_high"
  | "breakdown_low"
  | "upper_half"
  | "lower_half"
  | "pending";

export interface OrbSeedState {
  anchorDateKey: string | null;
  status: OrbStatus;
  orHigh: number | null;
  orLow: number | null;
  orbMinutes: OrbWindowMinutes;
  intervalSeconds: number;
  granularitySupportsOrb: boolean;
}

export interface TickerOrbSnapshot {
  orHigh: number | null;
  orLow: number | null;
  orMid: number | null;
  orRangePct: number | null;
  distOrHighPct: number | null;
  distOrMidPct: number | null;
  distOrLowPct: number | null;
  status: OrbStatus;
  anchorDateKey: string | null;
  orbMinutes: OrbWindowMinutes;
  signal: OrbSignal;
}

export function clampOrbMinutes(n: number): OrbWindowMinutes {
  if (n === 15 || n === 30 || n === 60) return n;
  return 30;
}

function barHigh(bar: VwapCandle): number {
  return typeof bar.h === "number" && Number.isFinite(bar.h) && bar.h > 0
    ? Math.max(bar.h, bar.c)
    : bar.c;
}

function barLow(bar: VwapCandle): number {
  return typeof bar.l === "number" && Number.isFinite(bar.l) && bar.l > 0
    ? Math.min(bar.l, bar.c)
    : bar.c;
}

function isInOrbWindow(minuteOfDay: number, orbMinutes: OrbWindowMinutes): boolean {
  return (
    minuteOfDay >= RTH_OPEN_MINUTE_ET &&
    minuteOfDay < RTH_OPEN_MINUTE_ET + orbMinutes
  );
}

/**
 * Seeds Opening Range High, Low, and Midpoint from US Market Open (09:30 America/New_York)
 * for the active weekday or most recent completed weekday Opening Range session.
 */
export function buildOrbSeedState(
  candles: VwapCandle[],
  intervalSeconds: number,
  orbMinutes: OrbWindowMinutes = 30,
  nowMs = Date.now(),
): OrbSeedState {
  const cleanOrb = clampOrbMinutes(orbMinutes);
  // ORB anchored cleanly at 09:30 ET requires bars that divide 30-min offsets (<= 15m, e.g. 5m or 15m)
  const granularitySupportsOrb = intervalSeconds <= 900;

  if (!granularitySupportsOrb) {
    return {
      anchorDateKey: null,
      status: "unavailable",
      orHigh: null,
      orLow: null,
      orbMinutes: cleanOrb,
      intervalSeconds,
      granularitySupportsOrb: false,
    };
  }

  const sorted = [...candles]
    .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c) && b.c > 0)
    .sort((a, b) => a.t - b.t);

  const nowNy = getNyTimeParts(nowMs);
  const orbEndMinute = RTH_OPEN_MINUTE_ET + cleanOrb;
  const weekdayToday = isWeekdayNy(nowNy);
  const inOpeningWindow = weekdayToday && isInOrbWindow(nowNy.minuteOfDay, cleanOrb);
  const pastOpeningToday = weekdayToday && nowNy.minuteOfDay >= orbEndMinute;

  let anchorDateKey: string | null = null;
  let status: OrbStatus = "unavailable";

  if (inOpeningWindow) {
    anchorDateKey = nowNy.dateKey;
    status = "forming";
  } else if (pastOpeningToday) {
    const hasTodayOrb = sorted.some((bar) => {
      const p = getNyTimeParts(bar.t);
      return p.dateKey === nowNy.dateKey && isWeekdayNy(p) && isInOrbWindow(p.minuteOfDay, cleanOrb);
    });
    if (hasTodayOrb) {
      anchorDateKey = nowNy.dateKey;
      status = "locked";
    }
  }

  if (!anchorDateKey) {
    for (let i = sorted.length - 1; i >= 0; i--) {
      const p = getNyTimeParts(sorted[i].t);
      if (isWeekdayNy(p) && isInOrbWindow(p.minuteOfDay, cleanOrb)) {
        anchorDateKey = p.dateKey;
        status = "prev_session";
        break;
      }
    }
  }

  if (!anchorDateKey) {
    return {
      anchorDateKey: null,
      status: "unavailable",
      orHigh: null,
      orLow: null,
      orbMinutes: cleanOrb,
      intervalSeconds,
      granularitySupportsOrb: true,
    };
  }

  let orHigh: number | null = null;
  let orLow: number | null = null;

  for (const bar of sorted) {
    const p = getNyTimeParts(bar.t);
    if (p.dateKey !== anchorDateKey || !isInOrbWindow(p.minuteOfDay, cleanOrb)) continue;
    const h = barHigh(bar);
    const l = barLow(bar);
    orHigh = orHigh === null ? h : Math.max(orHigh, h);
    orLow = orLow === null ? l : Math.min(orLow, l);
  }

  return {
    anchorDateKey,
    status,
    orHigh,
    orLow,
    orbMinutes: cleanOrb,
    intervalSeconds,
    granularitySupportsOrb: true,
  };
}

/**
 * Updates Opening Range state in O(1) for incoming WebSocket ticks:
 * - Expands ORH/ORL live while inside 09:30..(09:30 + orbMinutes) ET
 * - Locks ORH/ORL cleanly once the window completes
 * - Starts a fresh weekday ORB automatically at the next 09:30 ET open
 */
export function rollOrbSeedOnTick(
  seed: OrbSeedState,
  livePrice: number,
  nowMs = Date.now(),
): OrbSeedState {
  if (!seed.granularitySupportsOrb || !Number.isFinite(livePrice) || livePrice <= 0) {
    return seed;
  }

  const nowNy = getNyTimeParts(nowMs);
  const weekdayToday = isWeekdayNy(nowNy);
  const inOpening = weekdayToday && isInOrbWindow(nowNy.minuteOfDay, seed.orbMinutes);
  const pastOpening = weekdayToday && nowNy.minuteOfDay >= RTH_OPEN_MINUTE_ET + seed.orbMinutes;

  if (inOpening) {
    if (seed.anchorDateKey !== nowNy.dateKey) {
      return {
        ...seed,
        anchorDateKey: nowNy.dateKey,
        status: "forming",
        orHigh: livePrice,
        orLow: livePrice,
      };
    }
    return {
      ...seed,
      status: "forming",
      orHigh: seed.orHigh === null ? livePrice : Math.max(seed.orHigh, livePrice),
      orLow: seed.orLow === null ? livePrice : Math.min(seed.orLow, livePrice),
    };
  }

  if (pastOpening && seed.anchorDateKey === nowNy.dateKey && seed.status === "forming") {
    return {
      ...seed,
      status: seed.orHigh !== null && seed.orLow !== null ? "locked" : "unavailable",
    };
  }

  return seed;
}

/**
 * Evaluates Opening Range High, Low, Midpoint, range width, distances, and breakout signal.
 */
export function evaluateOrbSnapshot(
  livePrice: number,
  seed: OrbSeedState | null,
): TickerOrbSnapshot {
  const defaultOrb = seed?.orbMinutes ?? 30;
  if (
    !seed ||
    seed.orHigh === null ||
    seed.orLow === null ||
    seed.orHigh <= 0 ||
    seed.orLow <= 0 ||
    !Number.isFinite(livePrice) ||
    livePrice <= 0
  ) {
    return {
      orHigh: null,
      orLow: null,
      orMid: null,
      orRangePct: null,
      distOrHighPct: null,
      distOrMidPct: null,
      distOrLowPct: null,
      status: seed?.status ?? "unavailable",
      anchorDateKey: seed?.anchorDateKey ?? null,
      orbMinutes: defaultOrb,
      signal: "pending",
    };
  }

  const { orHigh, orLow } = seed;
  const orMid = (orHigh + orLow) / 2;
  const orRangePct = ((orHigh - orLow) / orLow) * 100;
  const distOrHighPct = ((livePrice - orHigh) / orHigh) * 100;
  const distOrMidPct = orMid > 0 ? ((livePrice - orMid) / orMid) * 100 : null;
  const distOrLowPct = ((livePrice - orLow) / orLow) * 100;

  let signal: OrbSignal = "upper_half";
  if (seed.status !== "forming" && livePrice > orHigh) {
    signal = "breakout_high";
  } else if (seed.status !== "forming" && livePrice < orLow) {
    signal = "breakdown_low";
  } else if (livePrice >= orMid) {
    signal = "upper_half";
  } else {
    signal = "lower_half";
  }

  return {
    orHigh,
    orLow,
    orMid,
    orRangePct,
    distOrHighPct,
    distOrMidPct,
    distOrLowPct,
    status: seed.status,
    anchorDateKey: seed.anchorDateKey,
    orbMinutes: seed.orbMinutes,
    signal,
  };
}

