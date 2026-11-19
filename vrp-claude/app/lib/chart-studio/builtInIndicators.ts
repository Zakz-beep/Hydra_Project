import type { Bar, Parameter, Plot, Study, StudyResult } from './types';
import { getLastCapture, generateFallbackGexCapture, resolveOptionsTicker } from './optionsMap';

export interface BuiltInIndicatorDef {
  id: string;
  name: string;
  shortName: string;
  description: string;
  defaultParams: Record<string, number>;
  inputs: Parameter[];
  calculate: (bars: Bar[], params: Record<string, number>, context?: string) => {
    plots: Plot[];
    fills?: { upperId: string; lowerId: string; color: string; opacity?: number }[];
    summary?: Record<string, any>;
  };
}

// ─── Mathematical Engines ──────────────────────────────────────────────────

/** Exponential Moving Average (EMA) */
export function calcEMA(
  bars: Bar[],
  period: number = 20
): { time: number; value: number }[] {
  if (bars.length === 0) return [];
  const k = 2 / (period + 1);
  const result: { time: number; value: number }[] = [];
  let ema = bars[0].close;
  result.push({ time: bars[0].time, value: ema });

  for (let i = 1; i < bars.length; i++) {
    ema = bars[i].close * k + ema * (1 - k);
    result.push({ time: bars[i].time, value: ema });
  }
  return result;
}

/** Simple Moving Average (SMA) */
export function calcSMA(
  bars: Bar[],
  period: number = 20
): { time: number; value: number }[] {
  const result: { time: number; value: number }[] = [];
  if (bars.length < period) return result;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += bars[i].close;
  }
  result.push({ time: bars[period - 1].time, value: sum / period });

  for (let i = period; i < bars.length; i++) {
    sum += bars[i].close - bars[i - period].close;
    result.push({ time: bars[i].time, value: sum / period });
  }
  return result;
}

/** Average True Range (ATR) */
export function calcATR(
  bars: Bar[],
  period: number = 14
): { time: number; value: number }[] {
  if (bars.length === 0) return [];
  const trValues: number[] = [bars[0].high - bars[0].low];

  for (let i = 1; i < bars.length; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    const prevC = bars[i - 1].close;
    const tr = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    trValues.push(tr);
  }

  const k = 2 / (period + 1);
  const result: { time: number; value: number }[] = [];
  let atr = trValues[0];
  result.push({ time: bars[0].time, value: atr });

  for (let i = 1; i < bars.length; i++) {
    atr = trValues[i] * k + atr * (1 - k);
    result.push({ time: bars[i].time, value: atr });
  }
  return result;
}

/** Relative Strength Index (RSI - Wilder's Smoothing) */
export function calcRSI(
  bars: Bar[],
  period: number = 14
): { time: number; value: number }[] {
  if (bars.length <= period) return [];
  const result: { time: number; value: number }[] = [];

  let sumGain = 0;
  let sumLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    if (diff >= 0) sumGain += diff;
    else sumLoss += -diff;
  }

  let avgGain = sumGain / period;
  let avgLoss = sumLoss / period;
  let rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  let rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
  result.push({ time: bars[period].time, value: rsi });

  for (let i = period + 1; i < bars.length; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
    result.push({ time: bars[i].time, value: rsi });
  }
  return result;
}

/** Keltner Channel (KC) */
export function calcKeltner(
  bars: Bar[],
  length: number = 20,
  multiplier: number = 2.0,
  atrLength: number = 10
): {
  middle: { time: number; value: number }[];
  upper: { time: number; value: number }[];
  lower: { time: number; value: number }[];
} {
  if (bars.length === 0) return { middle: [], upper: [], lower: [] };

  // 1. Calculate EMA of Close for middle line
  const emaK = 2 / (length + 1);
  const emaValues: number[] = [];
  let ema = bars[0].close;
  emaValues.push(ema);
  for (let i = 1; i < bars.length; i++) {
    ema = bars[i].close * emaK + ema * (1 - emaK);
    emaValues.push(ema);
  }

  // 2. Calculate True Range (TR)
  const trValues: number[] = [];
  trValues.push(bars[0].high - bars[0].low);
  for (let i = 1; i < bars.length; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    const prevC = bars[i - 1].close;
    const tr = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    trValues.push(tr);
  }

  // 3. Calculate EMA of TR (ATR)
  const atrK = 2 / (atrLength + 1);
  const atrValues: number[] = [];
  let atr = trValues[0];
  atrValues.push(atr);
  for (let i = 1; i < trValues.length; i++) {
    atr = trValues[i] * atrK + atr * (1 - atrK);
    atrValues.push(atr);
  }

  // 4. Assemble middle, upper, lower bands
  const middle: { time: number; value: number }[] = [];
  const upper: { time: number; value: number }[] = [];
  const lower: { time: number; value: number }[] = [];

  for (let i = 0; i < bars.length; i++) {
    const t = bars[i].time;
    const mid = emaValues[i];
    const band = multiplier * atrValues[i];
    middle.push({ time: t, value: mid });
    upper.push({ time: t, value: mid + band });
    lower.push({ time: t, value: mid - band });
  }

  return { middle, upper, lower };
}

/** Volume Weighted Average Price (VWAP) */
export function calcVWAP(bars: Bar[]): { time: number; value: number }[] {
  const result: { time: number; value: number }[] = [];
  let cumVol = 0;
  let cumTypical = 0;
  let lastDay = -1;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const date = new Date(bar.time * 1000);
    const day = date.getUTCDate();
    if (day !== lastDay) {
      cumVol = 0;
      cumTypical = 0;
      lastDay = day;
    }
    const typical = (bar.high + bar.low + bar.close) / 3;
    const vol = Math.max(bar.volume, 1);
    cumVol += vol;
    cumTypical += typical * vol;
    const vwap = cumVol > 0 ? cumTypical / cumVol : typical;
    result.push({ time: bar.time, value: vwap });
  }
  return result;
}

const nyFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/**
 * Converts unix timestamp in seconds to New York time details (minute of day 0..1439 and date string).
 * Eastern Time is UTC-5 (EST) or UTC-4 (EDT).
 */
export function getNewYorkTime(unixSec: number): { minuteOfDay: number; dateStr: string; isRTH: boolean } {
  const d = new Date(unixSec * 1000);
  const parts = nyFormatter.formatToParts(d);
  let y = '', m = '', day = '', h = 0, min = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === 'year') y = p.value;
    else if (p.type === 'month') m = p.value;
    else if (p.type === 'day') day = p.value;
    else if (p.type === 'hour') h = parseInt(p.value, 10);
    else if (p.type === 'minute') min = parseInt(p.value, 10);
  }
  const minuteOfDay = (h % 24) * 60 + min;
  // RTH: 09:30 (570) to 16:00 (960)
  const isRTH = minuteOfDay >= 570 && minuteOfDay < 960;
  return { minuteOfDay, dateStr: `${y}-${m}-${day}`, isRTH };
}

/** RTH VWAP (Regular Trading Hours 09:30 - 16:00 ET) with standard deviation bands */
export function calcRthVWAP(
  bars: Bar[],
  mult1: number = 1.0,
  mult2: number = 2.0
): {
  vwap: { time: number; value: number }[];
  upper1: { time: number; value: number }[];
  lower1: { time: number; value: number }[];
  upper2: { time: number; value: number }[];
  lower2: { time: number; value: number }[];
} {
  const vwap: { time: number; value: number }[] = [];
  const upper1: { time: number; value: number }[] = [];
  const lower1: { time: number; value: number }[] = [];
  const upper2: { time: number; value: number }[] = [];
  const lower2: { time: number; value: number }[] = [];

  if (bars.length === 0) return { vwap, upper1, lower1, upper2, lower2 };

  let cumVol = 0;
  let cumTypical = 0;
  let cumVolDev = 0;
  let lastSessionDate = '';
  let lastVwap = bars[0].close;
  let lastStd = 0;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const { dateStr, isRTH } = getNewYorkTime(bar.time);

    if (dateStr !== lastSessionDate) {
      lastSessionDate = dateStr;
      cumVol = 0;
      cumTypical = 0;
      cumVolDev = 0;
    }

    if (isRTH) {
      const typical = (bar.high + bar.low + bar.close) / 3;
      const vol = Math.max(bar.volume, 1);
      cumVol += vol;
      cumTypical += typical * vol;
      lastVwap = cumTypical / cumVol;

      cumVolDev += vol * Math.pow(typical - lastVwap, 2);
      lastStd = Math.sqrt(Math.max(0, cumVolDev / cumVol));
    }

    vwap.push({ time: bar.time, value: lastVwap });
    upper1.push({ time: bar.time, value: lastVwap + mult1 * lastStd });
    lower1.push({ time: bar.time, value: lastVwap - mult1 * lastStd });
    upper2.push({ time: bar.time, value: lastVwap + mult2 * lastStd });
    lower2.push({ time: bar.time, value: lastVwap - mult2 * lastStd });
  }

  return { vwap, upper1, lower1, upper2, lower2 };
}

/** Global 24H VWAP (resets at 00:00 UTC) with standard deviation envelopes */
export function calcGlobalVWAP(
  bars: Bar[],
  mult1: number = 1.0,
  mult2: number = 2.0
): {
  vwap: { time: number; value: number }[];
  upper1: { time: number; value: number }[];
  lower1: { time: number; value: number }[];
  upper2: { time: number; value: number }[];
  lower2: { time: number; value: number }[];
} {
  const vwap: { time: number; value: number }[] = [];
  const upper1: { time: number; value: number }[] = [];
  const lower1: { time: number; value: number }[] = [];
  const upper2: { time: number; value: number }[] = [];
  const lower2: { time: number; value: number }[] = [];

  if (bars.length === 0) return { vwap, upper1, lower1, upper2, lower2 };

  let cumVol = 0;
  let cumTypical = 0;
  let cumVolDev = 0;
  let lastDay = -1;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const date = new Date(bar.time * 1000);
    const day = date.getUTCDate();

    if (day !== lastDay) {
      cumVol = 0;
      cumTypical = 0;
      cumVolDev = 0;
      lastDay = day;
    }

    const typical = (bar.high + bar.low + bar.close) / 3;
    const vol = Math.max(bar.volume, 1);
    cumVol += vol;
    cumTypical += typical * vol;
    const curVwap = cumVol > 0 ? cumTypical / cumVol : typical;

    cumVolDev += vol * Math.pow(typical - curVwap, 2);
    const std = Math.sqrt(Math.max(0, cumVolDev / cumVol));

    vwap.push({ time: bar.time, value: curVwap });
    upper1.push({ time: bar.time, value: curVwap + mult1 * std });
    lower1.push({ time: bar.time, value: curVwap - mult1 * std });
    upper2.push({ time: bar.time, value: curVwap + mult2 * std });
    lower2.push({ time: bar.time, value: curVwap - mult2 * std });
  }

  return { vwap, upper1, lower1, upper2, lower2 };
}

/** Realized Volatility Z-Score (RV Z-Score) */
export function calcRVZScore(
  bars: Bar[],
  length: number = 20,
  baseline: number = 100
): {
  zscore: { time: number; value: number }[];
  rv: { time: number; value: number }[];
  currentZ: number;
  currentRV: number;
  meanRV: number;
} {
  const zscore: { time: number; value: number }[] = [];
  const rv: { time: number; value: number }[] = [];
  if (bars.length < 2) return { zscore, rv, currentZ: 0, currentRV: 0, meanRV: 0 };

  const N = Math.max(2, length);
  const M = Math.max(N, baseline);

  // 1. Calculate log returns: ln(Close_i / Close_{i-1})
  const logReturns: number[] = [0];
  for (let i = 1; i < bars.length; i++) {
    const prevC = bars[i - 1].close;
    const c = bars[i].close;
    const r = prevC > 0 && c > 0 ? Math.log(c / prevC) : 0;
    logReturns.push(r);
  }

  // 2. Rolling Realized Volatility: sqrt(sum(r^2) / N) * sqrt(252) * 100
  const rvValues: number[] = [];
  let sumSq = 0;

  for (let i = 0; i < bars.length; i++) {
    sumSq += Math.pow(logReturns[i], 2);
    if (i >= N) {
      sumSq -= Math.pow(logReturns[i - N], 2);
    }
    const count = Math.min(i + 1, N);
    const meanSq = sumSq / count;
    const annRV = Math.sqrt(Math.max(0, meanSq)) * Math.sqrt(252) * 100;
    rvValues.push(annRV);
    rv.push({ time: bars[i].time, value: annRV });
  }

  // 3. Rolling Z-Score over baseline M
  let sumRV = 0;
  let sumRVSq = 0;

  for (let i = 0; i < rvValues.length; i++) {
    const val = rvValues[i];
    sumRV += val;
    sumRVSq += val * val;

    if (i >= M) {
      const oldVal = rvValues[i - M];
      sumRV -= oldVal;
      sumRVSq -= oldVal * oldVal;
    }

    const windowSize = Math.min(i + 1, M);
    const mean = sumRV / windowSize;
    const variance = Math.max(0, sumRVSq / windowSize - mean * mean);
    const std = Math.sqrt(variance);

    const z = std > 1e-4 ? (val - mean) / std : 0;
    zscore.push({ time: bars[i].time, value: z });
  }

  const currentZ = zscore.at(-1)?.value ?? 0;
  const currentRV = rv.at(-1)?.value ?? 0;
  const meanRV = rvValues.length > 0 ? sumRV / Math.min(rvValues.length, M) : 0;

  return { zscore, rv, currentZ, currentRV, meanRV };
}

/** Helper to extract ticker from context */
export function extractTickerFromContext(context?: string): string {
  if (!context) return 'SPY';
  const parts = context.split(':');
  if (parts.length >= 2 && parts[1]) {
    return parts[1];
  }
  return context;
}

/** GEX Indicator Key Levels (Call Wall, Put Wall, Gamma Flip, Key Gamma) */
export function calcGexLevels(
  bars: Bar[],
  params: Record<string, number>,
  context: string = ''
): {
  callWall: number;
  putWall: number;
  gammaFlip: number;
  keyGamma: number;
  spot: number;
  ticker: string;
  scope: string;
  source: string;
} {
  const lastClose = bars.at(-1)?.close ?? 150;
  const rawTicker = extractTickerFromContext(context);
  const cleanTicker = resolveOptionsTicker(rawTicker);
  const scope = params.expiry_scope === 1 ? '0dte' : 'all';

  const capture = getLastCapture(cleanTicker, scope) || generateFallbackGexCapture(cleanTicker, scope);

  let callWall = capture.call_wall ?? Math.round(lastClose * 1.04);
  let putWall = capture.put_wall ?? Math.round(lastClose * 0.96);
  let gammaFlip = capture.gamma_flip ?? Math.round(lastClose * 0.985);
  let keyGamma = capture.key_gamma ?? callWall;

  if (capture.source.includes('fallback') && Math.abs(lastClose - capture.spot) / capture.spot > 0.15) {
    const step = lastClose >= 500 ? 10 : lastClose >= 100 ? 5 : 2.5;
    callWall = Math.ceil((lastClose * 1.04) / step) * step;
    putWall = Math.floor((lastClose * 0.96) / step) * step;
    gammaFlip = Math.round((lastClose * 0.985) / step) * step;
    keyGamma = callWall;
  }

  if (params.custom_call_wall && params.custom_call_wall > 0) callWall = params.custom_call_wall;
  if (params.custom_put_wall && params.custom_put_wall > 0) putWall = params.custom_put_wall;
  if (params.custom_gamma_flip && params.custom_gamma_flip > 0) gammaFlip = params.custom_gamma_flip;

  return {
    callWall,
    putWall,
    gammaFlip,
    keyGamma,
    spot: lastClose,
    ticker: cleanTicker,
    scope,
    source: capture.source || 'Alpaca Options API',
  };
}

/** Bollinger Bands (BB) */
export function calcBollinger(
  bars: Bar[],
  length: number = 20,
  deviations: number = 2.0
): {
  middle: { time: number; value: number }[];
  upper: { time: number; value: number }[];
  lower: { time: number; value: number }[];
} {
  const middle: { time: number; value: number }[] = [];
  const upper: { time: number; value: number }[] = [];
  const lower: { time: number; value: number }[] = [];
  if (bars.length < length) return { middle, upper, lower };

  for (let i = length - 1; i < bars.length; i++) {
    const slice = bars.slice(i - length + 1, i + 1);
    const mean = slice.reduce((acc, b) => acc + b.close, 0) / length;
    const variance = slice.reduce((acc, b) => acc + Math.pow(b.close - mean, 2), 0) / length;
    const std = Math.sqrt(variance);

    middle.push({ time: bars[i].time, value: mean });
    upper.push({ time: bars[i].time, value: mean + deviations * std });
    lower.push({ time: bars[i].time, value: mean - deviations * std });
  }
  return { middle, upper, lower };
}

/**
 * Opening Range Breakout (ORB) with Pine Script box.new(), line.new(), and label markers
 */
export function calcORB(
  bars: Bar[],
  rangeMinutes: number = 15
): {
  boxes: {
    sessionStart: number;
    sessionEnd: number;
    high: number;
    low: number;
    mid: number;
  }[];
  highLines: { time: number; value: number }[];
  midLines: { time: number; value: number }[];
  lowLines: { time: number; value: number }[];
  markers: { time: number; text: string; position: 'aboveBar' | 'belowBar'; color: string }[];
  currentStatus: {
    high: number;
    low: number;
    mid: number;
    status: 'Inside Range' | 'Breakout Up' | 'Breakdown Down' | 'Forming Range';
  };
} {
  const boxes: {
    sessionStart: number;
    sessionEnd: number;
    high: number;
    low: number;
    mid: number;
  }[] = [];
  const highLines: { time: number; value: number }[] = [];
  const midLines: { time: number; value: number }[] = [];
  const lowLines: { time: number; value: number }[] = [];
  const markers: { time: number; text: string; position: 'aboveBar' | 'belowBar'; color: string }[] = [];

  let currentStatus = {
    high: 0,
    low: 0,
    mid: 0,
    status: 'Forming Range' as 'Inside Range' | 'Breakout Up' | 'Breakdown Down' | 'Forming Range',
  };

  if (bars.length === 0) return { boxes, highLines, midLines, lowLines, markers, currentStatus };

  const rangeSec = rangeMinutes * 60;

  // Group bars by session day (UTC)
  let dayBars: Bar[] = [];
  let lastDay = -1;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const date = new Date(bar.time * 1000);
    const day = date.getUTCDate();

    if (day !== lastDay) {
      if (dayBars.length > 0) {
        processSession(dayBars);
      }
      dayBars = [bar];
      lastDay = day;
    } else {
      dayBars.push(bar);
    }
  }

  if (dayBars.length > 0) {
    processSession(dayBars);
  }

  function processSession(sBars: Bar[]) {
    if (!sBars.length) return;
    const sessionStart = sBars[0].time;
    const sessionEnd = sessionStart + rangeSec;

    // Opening range window bars
    const rangeBars = sBars.filter((b) => b.time <= sessionEnd);
    if (!rangeBars.length) return;

    let h = -Infinity;
    let l = Infinity;
    for (const b of rangeBars) {
      if (b.high > h) h = b.high;
      if (b.low < l) l = b.low;
    }

    if (!Number.isFinite(h) || !Number.isFinite(l) || h <= l) return;

    const mid = (h + l) / 2;
    boxes.push({ sessionStart, sessionEnd, high: h, low: l, mid });

    let hasBrokenUp = false;
    let hasBrokenDown = false;

    // Extend lines and detect breakout signals
    for (const b of sBars) {
      highLines.push({ time: b.time, value: h });
      midLines.push({ time: b.time, value: mid });
      lowLines.push({ time: b.time, value: l });

      if (b.time > sessionEnd) {
        if (!hasBrokenUp && b.close > h) {
          hasBrokenUp = true;
          markers.push({
            time: b.time,
            text: 'ORB BREAKOUT ↑',
            position: 'belowBar',
            color: '#22c55e',
          });
        } else if (!hasBrokenDown && b.close < l) {
          hasBrokenDown = true;
          markers.push({
            time: b.time,
            text: 'ORB BREAKDOWN ↓',
            position: 'aboveBar',
            color: '#ef4444',
          });
        }
      }
    }

    // Latest session status
    const lastBar = sBars[sBars.length - 1];
    let stat: 'Inside Range' | 'Breakout Up' | 'Breakdown Down' | 'Forming Range' = 'Inside Range';
    if (lastBar.time <= sessionEnd) {
      stat = 'Forming Range';
    } else if (lastBar.close > h) {
      stat = 'Breakout Up';
    } else if (lastBar.close < l) {
      stat = 'Breakdown Down';
    }

    currentStatus = { high: h, low: l, mid, status: stat };
  }

  return { boxes, highLines, midLines, lowLines, markers, currentStatus };
}

// ─── Indicator Definitions Registry ────────────────────────────────────────

export const BUILTIN_INDICATORS: BuiltInIndicatorDef[] = [
  {
    id: 'ema',
    name: 'EMA (Exponential Moving Average)',
    shortName: 'EMA',
    description: 'Exponential Moving Average emphasizing recent price action',
    defaultParams: { period: 20 },
    inputs: [{ name: 'period', value: 20, min: 1, max: 500, step: 1 }],
    calculate: (bars, params) => {
      const period = Math.max(1, Math.round(params.period ?? 20));
      const data = calcEMA(bars, period);
      const lastClose = bars.at(-1)?.close ?? 0;
      const lastEma = data.at(-1)?.value ?? 0;
      const isBullish = lastClose >= lastEma;

      return {
        plots: [
          {
            id: 'ema',
            kind: 'line',
            pane: 'price',
            color: '#eab86b',
            title: `EMA ${period}`,
            data,
          },
        ],
        summary: {
          period,
          value: lastEma,
          status: isBullish ? 'Bullish (Above EMA)' : 'Bearish (Below EMA)',
          color: isBullish ? '#22c55e' : '#ef4444',
        },
      };
    },
  },
  {
    id: 'rsi',
    name: 'RSI (Relative Strength Index)',
    shortName: 'RSI',
    description: 'Wilder momentum oscillator with overbought and oversold thresholds',
    defaultParams: { length: 14, upper: 70, lower: 30 },
    inputs: [
      { name: 'length', value: 14, min: 2, max: 200, step: 1 },
      { name: 'upper', value: 70, min: 50, max: 95, step: 1 },
      { name: 'lower', value: 30, min: 5, max: 50, step: 1 },
    ],
    calculate: (bars, params) => {
      const length = Math.max(2, Math.round(params.length ?? 14));
      const upper = params.upper ?? 70;
      const lower = params.lower ?? 30;
      const data = calcRSI(bars, length);
      const currentVal = data.at(-1)?.value ?? 50;

      let rsiStatus = 'Neutral';
      let rsiColor = '#94a3b8';
      if (currentVal >= upper) {
        rsiStatus = 'Overbought (>70)';
        rsiColor = '#ef4444';
      } else if (currentVal <= lower) {
        rsiStatus = 'Oversold (<30)';
        rsiColor = '#22c55e';
      }

      return {
        plots: [
          {
            id: 'rsi',
            kind: 'line',
            pane: 'RSI',
            color: '#a3b8f3',
            title: `RSI ${length}`,
            data,
          },
          {
            id: 'upper',
            kind: 'hline',
            pane: 'RSI',
            color: '#ef4444',
            title: `Overbought (${upper})`,
            value: upper,
            data: [],
          },
          {
            id: 'middle',
            kind: 'hline',
            pane: 'RSI',
            color: '#64748b',
            title: 'Midline (50)',
            value: 50,
            data: [],
          },
          {
            id: 'lower',
            kind: 'hline',
            pane: 'RSI',
            color: '#10b981',
            title: `Oversold (${lower})`,
            value: lower,
            data: [],
          },
        ],
        summary: {
          value: currentVal,
          status: rsiStatus,
          color: rsiColor,
        },
      };
    },
  },
  {
    id: 'keltner',
    name: 'Keltner Channel (KC)',
    shortName: 'KC',
    description: 'Volatility envelope based on EMA centerline and Average True Range (ATR) with cloud fill',
    defaultParams: { length: 20, multiplier: 2.0, atr_length: 10 },
    inputs: [
      { name: 'length', value: 20, min: 2, max: 500, step: 1 },
      { name: 'multiplier', value: 2.0, min: 0.5, max: 10, step: 0.1 },
      { name: 'atr_length', value: 10, min: 1, max: 100, step: 1 },
    ],
    calculate: (bars, params) => {
      const length = Math.max(2, Math.round(params.length ?? 20));
      const multiplier = params.multiplier ?? 2.0;
      const atrLength = Math.max(1, Math.round(params.atr_length ?? 10));
      const { middle, upper, lower } = calcKeltner(bars, length, multiplier, atrLength);

      const lastClose = bars.at(-1)?.close ?? 0;
      const lastUpper = upper.at(-1)?.value ?? 0;
      const lastLower = lower.at(-1)?.value ?? 0;
      const lastMid = middle.at(-1)?.value ?? 0;

      let positionStatus = 'Inside Channel';
      let positionColor = '#38bdf8';
      if (lastClose > lastUpper) {
        positionStatus = 'Above KC Upper (Breakout)';
        positionColor = '#22c55e';
      } else if (lastClose < lastLower) {
        positionStatus = 'Below KC Lower (Oversold)';
        positionColor = '#ef4444';
      }

      return {
        plots: [
          {
            id: 'kc_upper',
            kind: 'line',
            pane: 'price',
            color: '#38bdf8',
            title: `KC Upper (${length}, ${multiplier})`,
            data: upper,
          },
          {
            id: 'kc_middle',
            kind: 'line',
            pane: 'price',
            color: '#f59e0b',
            title: `KC Basis (${length})`,
            data: middle,
          },
          {
            id: 'kc_lower',
            kind: 'line',
            pane: 'price',
            color: '#38bdf8',
            title: `KC Lower (${length}, ${multiplier})`,
            data: lower,
          },
        ],
        fills: [
          {
            upperId: 'kc_upper',
            lowerId: 'kc_lower',
            color: '#38bdf8',
            opacity: 0.08,
          },
        ],
        summary: {
          upper: lastUpper,
          mid: lastMid,
          lower: lastLower,
          status: positionStatus,
          color: positionColor,
        },
      };
    },
  },
  {
    id: 'orb',
    name: 'ORB (Opening Range Breakout Box & Levels)',
    shortName: 'ORB',
    description: 'TradingView box.new() opening boundary box with extended breakout & breakdown levels',
    defaultParams: { range_minutes: 15 },
    inputs: [{ name: 'range_minutes', value: 15, min: 5, max: 120, step: 5 }],
    calculate: (bars, params) => {
      const rangeMin = Math.max(5, Math.round(params.range_minutes ?? 15));
      const { boxes, highLines, midLines, lowLines, markers, currentStatus } = calcORB(bars, rangeMin);

      const plots: Plot[] = [];

      // 1. box.new() Opening Range Boundary Boxes
      for (const box of boxes) {
        plots.push({
          id: `orb_box_${box.sessionStart}`,
          kind: 'box',
          pane: 'price',
          color: '#38bdf8',
          title: `ORB ${rangeMin}m (${box.high.toFixed(2)} - ${box.low.toFixed(2)})`,
          value: box.sessionStart,
          endTime: box.sessionEnd,
          top: box.high,
          bottom: box.low,
          data: [],
        });
      }

      // 2. line.new() Dynamic Extended Breakout Lines
      plots.push({
        id: 'orb_high',
        kind: 'line',
        pane: 'price',
        color: '#22c55e',
        title: `ORB High (${rangeMin}m)`,
        data: highLines,
      });

      plots.push({
        id: 'orb_mid',
        kind: 'line',
        pane: 'price',
        color: '#eab86b',
        title: `ORB Midpoint (${rangeMin}m)`,
        data: midLines,
      });

      plots.push({
        id: 'orb_low',
        kind: 'line',
        pane: 'price',
        color: '#ef4444',
        title: `ORB Low (${rangeMin}m)`,
        data: lowLines,
      });

      // 3. label.new() / marker Breakout Event Markers
      if (markers.length) {
        plots.push({
          id: 'orb_signals',
          kind: 'marker',
          pane: 'price',
          color: '#22c55e',
          title: 'ORB Breakout Signal',
          data: markers.map((m) => ({
            time: m.time,
            value: 1,
            text: m.text,
          })),
        });
      }

      return {
        plots,
        summary: {
          rangeMinutes: rangeMin,
          high: currentStatus.high,
          low: currentStatus.low,
          mid: currentStatus.mid,
          status: currentStatus.status,
          color:
            currentStatus.status === 'Breakout Up'
              ? '#22c55e'
              : currentStatus.status === 'Breakdown Down'
              ? '#ef4444'
              : '#38bdf8',
        },
      };
    },
  },
  {
    id: 'vwap',
    name: 'VWAP (Volume Weighted Average Price)',
    shortName: 'VWAP',
    description: 'Intraday benchmark price weighted by cumulative trading volume',
    defaultParams: {},
    inputs: [],
    calculate: (bars) => {
      const data = calcVWAP(bars);
      const lastClose = bars.at(-1)?.close ?? 0;
      const lastVwap = data.at(-1)?.value ?? 0;
      const isAbove = lastClose >= lastVwap;

      return {
        plots: [
          {
            id: 'vwap',
            kind: 'line',
            pane: 'price',
            color: '#f59e0b',
            title: 'VWAP',
            data,
          },
        ],
        summary: {
          value: lastVwap,
          status: isAbove ? 'Above VWAP (Bullish)' : 'Below VWAP (Bearish)',
          color: isAbove ? '#22c55e' : '#ef4444',
        },
      };
    },
  },
  {
    id: 'vwap_rth',
    name: 'RTH VWAP (Regular Trading Hours US Cash)',
    shortName: 'RTH VWAP',
    description: 'Volume Weighted Average Price anchored to US cash market hours (09:30 - 16:00 ET) with standard deviation bands',
    defaultParams: { mult1: 1.0, mult2: 2.0 },
    inputs: [
      { name: 'mult1', value: 1.0, min: 0.1, max: 10, step: 0.1 },
      { name: 'mult2', value: 2.0, min: 0.1, max: 10, step: 0.1 },
    ],
    calculate: (bars, params) => {
      const mult1 = params.mult1 ?? 1.0;
      const mult2 = params.mult2 ?? 2.0;
      const { vwap, upper1, lower1, upper2, lower2 } = calcRthVWAP(bars, mult1, mult2);
      const lastClose = bars.at(-1)?.close ?? 0;
      const lastVwap = vwap.at(-1)?.value ?? 0;
      const isAbove = lastClose >= lastVwap;

      return {
        plots: [
          {
            id: 'vwap_rth',
            kind: 'line',
            pane: 'price',
            color: '#f59e0b',
            title: 'RTH VWAP',
            data: vwap,
          },
          {
            id: 'vwap_rth_upper1',
            kind: 'line',
            pane: 'price',
            color: '#38bdf8',
            title: `RTH Upper 1 (+${mult1}σ)`,
            data: upper1,
          },
          {
            id: 'vwap_rth_lower1',
            kind: 'line',
            pane: 'price',
            color: '#38bdf8',
            title: `RTH Lower 1 (-${mult1}σ)`,
            data: lower1,
          },
          {
            id: 'vwap_rth_upper2',
            kind: 'line',
            pane: 'price',
            color: '#818cf8',
            title: `RTH Upper 2 (+${mult2}σ)`,
            data: upper2,
          },
          {
            id: 'vwap_rth_lower2',
            kind: 'line',
            pane: 'price',
            color: '#818cf8',
            title: `RTH Lower 2 (-${mult2}σ)`,
            data: lower2,
          },
        ],
        fills: [
          {
            upperId: 'vwap_rth_upper1',
            lowerId: 'vwap_rth_lower1',
            color: '#f59e0b',
            opacity: 0.06,
          },
        ],
        summary: {
          value: lastVwap,
          status: isAbove ? 'Above RTH VWAP (Bullish Institutional)' : 'Below RTH VWAP (Bearish Institutional)',
          color: isAbove ? '#22c55e' : '#ef4444',
        },
      };
    },
  },
  {
    id: 'vwap_global',
    name: 'Global VWAP (24H Continuous Session)',
    shortName: 'Global VWAP',
    description: 'Continuous 24-hour VWAP resetting at 00:00 UTC with standard deviation envelopes',
    defaultParams: { mult1: 1.0, mult2: 2.0 },
    inputs: [
      { name: 'mult1', value: 1.0, min: 0.1, max: 10, step: 0.1 },
      { name: 'mult2', value: 2.0, min: 0.1, max: 10, step: 0.1 },
    ],
    calculate: (bars, params) => {
      const mult1 = params.mult1 ?? 1.0;
      const mult2 = params.mult2 ?? 2.0;
      const { vwap, upper1, lower1, upper2, lower2 } = calcGlobalVWAP(bars, mult1, mult2);
      const lastClose = bars.at(-1)?.close ?? 0;
      const lastVwap = vwap.at(-1)?.value ?? 0;
      const isAbove = lastClose >= lastVwap;

      return {
        plots: [
          {
            id: 'vwap_global',
            kind: 'line',
            pane: 'price',
            color: '#06b6d4',
            title: 'Global VWAP',
            data: vwap,
          },
          {
            id: 'vwap_global_upper1',
            kind: 'line',
            pane: 'price',
            color: '#38bdf8',
            title: `Global Upper 1 (+${mult1}σ)`,
            data: upper1,
          },
          {
            id: 'vwap_global_lower1',
            kind: 'line',
            pane: 'price',
            color: '#38bdf8',
            title: `Global Lower 1 (-${mult1}σ)`,
            data: lower1,
          },
          {
            id: 'vwap_global_upper2',
            kind: 'line',
            pane: 'price',
            color: '#6366f1',
            title: `Global Upper 2 (+${mult2}σ)`,
            data: upper2,
          },
          {
            id: 'vwap_global_lower2',
            kind: 'line',
            pane: 'price',
            color: '#6366f1',
            title: `Global Lower 2 (-${mult2}σ)`,
            data: lower2,
          },
        ],
        fills: [
          {
            upperId: 'vwap_global_upper1',
            lowerId: 'vwap_global_lower1',
            color: '#06b6d4',
            opacity: 0.06,
          },
        ],
        summary: {
          value: lastVwap,
          status: isAbove ? 'Above Global VWAP (Bullish 24H)' : 'Below Global VWAP (Bearish 24H)',
          color: isAbove ? '#22c55e' : '#ef4444',
        },
      };
    },
  },
  {
    id: 'vwap_dual',
    name: 'Dual VWAP (RTH vs Global Flow Divergence)',
    shortName: 'Dual VWAP',
    description: 'Displays both RTH US cash session VWAP and 24-hour Global continuous VWAP on one chart to detect institutional flow divergence',
    defaultParams: { mult1: 1.0, mult2: 2.0 },
    inputs: [
      { name: 'mult1', value: 1.0, min: 0.1, max: 10, step: 0.1 },
      { name: 'mult2', value: 2.0, min: 0.1, max: 10, step: 0.1 },
    ],
    calculate: (bars, params) => {
      const mult1 = params.mult1 ?? 1.0;
      const mult2 = params.mult2 ?? 2.0;
      const rth = calcRthVWAP(bars, mult1, mult2);
      const global = calcGlobalVWAP(bars, mult1, mult2);

      const lastRth = rth.vwap.at(-1)?.value ?? 0;
      const lastGlobal = global.vwap.at(-1)?.value ?? 0;
      const spread = lastRth - lastGlobal;

      return {
        plots: [
          {
            id: 'vwap_rth',
            kind: 'line',
            pane: 'price',
            color: '#f59e0b',
            title: 'RTH VWAP (US Cash)',
            data: rth.vwap,
          },
          {
            id: 'vwap_global',
            kind: 'line',
            pane: 'price',
            color: '#06b6d4',
            title: 'Global VWAP (24H)',
            data: global.vwap,
          },
          {
            id: 'vwap_rth_u1',
            kind: 'line',
            pane: 'price',
            color: '#f59e0b',
            title: 'RTH +1σ',
            data: rth.upper1,
          },
          {
            id: 'vwap_rth_l1',
            kind: 'line',
            pane: 'price',
            color: '#f59e0b',
            title: 'RTH -1σ',
            data: rth.lower1,
          },
          {
            id: 'vwap_global_u1',
            kind: 'line',
            pane: 'price',
            color: '#06b6d4',
            title: 'Global +1σ',
            data: global.upper1,
          },
          {
            id: 'vwap_global_l1',
            kind: 'line',
            pane: 'price',
            color: '#06b6d4',
            title: 'Global -1σ',
            data: global.lower1,
          },
        ],
        summary: {
          rth: lastRth,
          global: lastGlobal,
          spread,
          status:
            spread >= 0
              ? 'RTH Premium (Institutional Cash Inflow)'
              : 'Global Premium (Crypto / Off-Hours Inflow)',
          color: spread >= 0 ? '#f59e0b' : '#06b6d4',
        },
      };
    },
  },
  {
    id: 'rv_zscore',
    name: 'RV Z-Score (Realized Volatility Z-Score)',
    shortName: 'RV Z-Score',
    description: 'Rolling Realized Volatility normalized against historical baseline mean & standard deviation into a Z-Score oscillator',
    defaultParams: { length: 20, baseline: 100 },
    inputs: [
      { name: 'length', value: 20, min: 2, max: 100, step: 1 },
      { name: 'baseline', value: 100, min: 10, max: 500, step: 5 },
    ],
    calculate: (bars, params) => {
      const length = Math.max(2, Math.round(params.length ?? 20));
      const baseline = Math.max(length, Math.round(params.baseline ?? 100));
      const { zscore, rv, currentZ, currentRV, meanRV } = calcRVZScore(bars, length, baseline);

      let status = 'Normal Volatility Range';
      let color = '#ec4899';
      if (currentZ >= 2.0) {
        status = 'Vol Spike / High Expansion (+2σ)';
        color = '#ef4444';
      } else if (currentZ <= -2.0) {
        status = 'Extreme Squeeze Compression (-2σ)';
        color = '#22c55e';
      } else if (currentZ >= 1.0) {
        status = 'Elevated Volatility (+1σ)';
        color = '#f97316';
      } else if (currentZ <= -1.0) {
        status = 'Compressed Volatility (-1σ)';
        color = '#3b82f6';
      }

      return {
        plots: [
          {
            id: 'rv_zscore',
            kind: 'line',
            pane: 'rv_zscore',
            color: '#ec4899',
            title: `RV Z-Score (${length}, ${baseline})`,
            data: zscore,
          },
          {
            id: 'upper_spike',
            kind: 'hline',
            pane: 'rv_zscore',
            color: '#ef4444',
            title: 'Vol Spike (+2.0σ)',
            value: 2.0,
            data: [],
          },
          {
            id: 'upper_elevated',
            kind: 'hline',
            pane: 'rv_zscore',
            color: '#f97316',
            title: 'Elevated (+1.0σ)',
            value: 1.0,
            data: [],
          },
          {
            id: 'zero_line',
            kind: 'hline',
            pane: 'rv_zscore',
            color: '#64748b',
            title: 'Baseline Mean (0.0σ)',
            value: 0.0,
            data: [],
          },
          {
            id: 'lower_compressed',
            kind: 'hline',
            pane: 'rv_zscore',
            color: '#3b82f6',
            title: 'Compressed (-1.0σ)',
            value: -1.0,
            data: [],
          },
          {
            id: 'lower_squeeze',
            kind: 'hline',
            pane: 'rv_zscore',
            color: '#22c55e',
            title: 'Extreme Squeeze (-2.0σ)',
            value: -2.0,
            data: [],
          },
        ],
        summary: {
          zscore: currentZ,
          rv: currentRV,
          mean_rv: meanRV,
          status,
          color,
        },
      };
    },
  },
  {
    id: 'gex_levels',
    name: 'GEX Key Levels (Alpaca Options Gamma Exposure)',
    shortName: 'GEX Levels',
    description: 'Major Call Wall, Put Wall, Gamma Flip, and Key Gamma strikes resolved from Alpaca options data (supports Hyperliquid perpetual stock mappings)',
    defaultParams: { expiry_scope: 0, custom_call_wall: 0, custom_put_wall: 0, custom_gamma_flip: 0 },
    inputs: [
      { name: 'expiry_scope', value: 0, min: 0, max: 1, step: 1 },
      { name: 'custom_call_wall', value: 0, min: 0, max: 100000, step: 1 },
      { name: 'custom_put_wall', value: 0, min: 0, max: 100000, step: 1 },
      { name: 'custom_gamma_flip', value: 0, min: 0, max: 100000, step: 1 },
    ],
    calculate: (bars, params, context = '') => {
      const { callWall, putWall, gammaFlip, keyGamma, spot, ticker, scope, source } = calcGexLevels(
        bars,
        params,
        context
      );

      const isPositiveGamma = spot >= gammaFlip;

      return {
        plots: [
          {
            id: 'call_wall',
            kind: 'hline',
            pane: 'price',
            color: '#45c9b0',
            title: `Call Wall (${callWall})`,
            value: callWall,
            data: [],
          },
          {
            id: 'put_wall',
            kind: 'hline',
            pane: 'price',
            color: '#ed8095',
            title: `Put Wall (${putWall})`,
            value: putWall,
            data: [],
          },
          {
            id: 'gamma_flip',
            kind: 'hline',
            pane: 'price',
            color: '#eab86b',
            title: `Gamma Flip (${gammaFlip})`,
            value: gammaFlip,
            data: [],
          },
          {
            id: 'key_gamma',
            kind: 'hline',
            pane: 'price',
            color: '#95a8ff',
            title: `Key Gamma Strike (${keyGamma})`,
            value: keyGamma,
            data: [],
          },
          {
            id: 'call_wall_line',
            kind: 'line',
            pane: 'price',
            color: '#45c9b0',
            title: 'Call Wall Level',
            data: bars.map((b) => ({ time: b.time, value: callWall })),
          },
          {
            id: 'put_wall_line',
            kind: 'line',
            pane: 'price',
            color: '#ed8095',
            title: 'Put Wall Level',
            data: bars.map((b) => ({ time: b.time, value: putWall })),
          },
          {
            id: 'gamma_flip_line',
            kind: 'line',
            pane: 'price',
            color: '#eab86b',
            title: 'Gamma Flip Level',
            data: bars.map((b) => ({ time: b.time, value: gammaFlip })),
          },
        ],
        summary: {
          ticker: `${ticker} (${scope === '0dte' ? '0DTE' : 'All Expiries'})`,
          source,
          call_wall: callWall,
          put_wall: putWall,
          gamma_flip: gammaFlip,
          key_gamma: keyGamma,
          spot,
          status: isPositiveGamma
            ? 'Positive Gamma Regime (+GEX Pinning / Low Volatility)'
            : 'Negative Gamma Regime (-GEX High Volatility / Trending)',
          color: isPositiveGamma ? '#45c9b0' : '#ed8095',
        },
      };
    },
  },
  {
    id: 'bollinger',
    name: 'Bollinger Bands (BB)',
    shortName: 'BB',
    description: 'Standard deviation envelopes around a simple moving average with cloud fill',
    defaultParams: { length: 20, deviations: 2.0 },
    inputs: [
      { name: 'length', value: 20, min: 2, max: 500, step: 1 },
      { name: 'deviations', value: 2.0, min: 0.1, max: 10, step: 0.1 },
    ],
    calculate: (bars, params) => {
      const length = Math.max(2, Math.round(params.length ?? 20));
      const deviations = params.deviations ?? 2.0;
      const { middle, upper, lower } = calcBollinger(bars, length, deviations);

      return {
        plots: [
          {
            id: 'bb_upper',
            kind: 'line',
            pane: 'price',
            color: '#7ca6e8',
            title: `BB Upper (${length}, ${deviations})`,
            data: upper,
          },
          {
            id: 'bb_middle',
            kind: 'line',
            pane: 'price',
            color: '#eab86b',
            title: `BB Basis (${length})`,
            data: middle,
          },
          {
            id: 'bb_lower',
            kind: 'line',
            pane: 'price',
            color: '#7ca6e8',
            title: `BB Lower (${length}, ${deviations})`,
            data: lower,
          },
        ],
        fills: [
          {
            upperId: 'bb_upper',
            lowerId: 'bb_lower',
            color: '#7ca6e8',
            opacity: 0.08,
          },
        ],
      };
    },
  },
  {
    id: 'sma',
    name: 'SMA (Simple Moving Average)',
    shortName: 'SMA',
    description: 'Arithmetic moving average of closing prices',
    defaultParams: { period: 20 },
    inputs: [{ name: 'period', value: 20, min: 1, max: 500, step: 1 }],
    calculate: (bars, params) => {
      const period = Math.max(1, Math.round(params.period ?? 20));
      const data = calcSMA(bars, period);
      return {
        plots: [
          {
            id: 'sma',
            kind: 'line',
            pane: 'price',
            color: '#3b82f6',
            title: `SMA ${period}`,
            data,
          },
        ],
      };
    },
  },
];

/**
 * Identify matching built-in indicator definition for a study.
 */
export function findIndicatorDef(study: Study): BuiltInIndicatorDef | undefined {
  const code = (study.code || '').toLowerCase();
  const name = (study.name || '').toLowerCase();

  if (code.includes('gex') || name.includes('gex') || code.includes('gamma') || name.includes('gamma')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'gex_levels');
  }
  if (code.includes('rv_zscore') || code.includes('zscore') || name.includes('z-score') || name.includes('realized vol')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'rv_zscore');
  }
  if (code.includes('vwap_dual') || name.includes('dual vwap') || code.includes('dual_vwap')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'vwap_dual');
  }
  if (code.includes('vwap_rth') || name.includes('rth vwap') || code.includes('rth')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'vwap_rth');
  }
  if (code.includes('vwap_global') || name.includes('global vwap') || code.includes('global')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'vwap_global');
  }
  if (code.includes('orb') || name.includes('orb') || code.includes('built_in:orb')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'orb');
  }
  if (code.includes('keltner') || name.includes('keltner') || code.includes('built_in:keltner')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'keltner');
  }
  if (code.includes('rsi') || name.includes('rsi') || code.includes('built_in:rsi')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'rsi');
  }
  if (code.includes('vwap') || name.includes('vwap') || code.includes('built_in:vwap')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'vwap');
  }
  if (code.includes('bollinger') || name.includes('bollinger') || code.includes('built_in:bollinger')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'bollinger');
  }
  if (code.includes('sma') || name.includes('sma') || code.includes('built_in:sma')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'sma');
  }
  if (code.includes('ema') || name.includes('ema') || code.includes('built_in:ema')) {
    return BUILTIN_INDICATORS.find((i) => i.id === 'ema');
  }
  if (study.id === 'ema-initial') {
    return BUILTIN_INDICATORS.find((i) => i.id === 'ema');
  }

  return undefined;
}

/**
 * Execute native calculation for a built-in study.
 */
export function calculateBuiltInStudy(
  study: Study,
  bars: Bar[],
  context: string = ''
): StudyResult {
  const startTime = performance.now();
  const def = findIndicatorDef(study) || BUILTIN_INDICATORS[0];

  const params = { ...def.defaultParams, ...study.params };
  const calcOutput = def.calculate(bars, params, context);
  const duration = Math.round(performance.now() - startTime);

  return {
    plots: calcOutput.plots,
    inputs: def.inputs,
    duration,
    logs: [`Calculated ${def.name} with ${bars.length} bars (${duration}ms)`],
    context,
    code: study.code,
    params,
    fills: calcOutput.fills,
    summary: calcOutput.summary,
  };
}
