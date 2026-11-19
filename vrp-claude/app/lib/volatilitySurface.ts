import {
  calibrateEssviSurface,
  calibrateSsviSurface,
  calibrateSviSlice,
  checkCalendarArbitrage,
  compareSviBranches,
  evalSviTotalVariance,
  expiryTimeYears,
  type SsviGlobalParams,
  type SsviSurfaceResult,
  type SviBranch,
  type SviBranchComparison,
  type SviSliceFit,
  type SviSliceInput,
} from "./svi";

// Minimal renderer input shared by live captures and historical reconstructions.
// Historical adapters must provide DTE relative to their reference session.
export interface VolatilitySurfaceInput {
  ticker: string;
  timestamp: string;
  spot: number;
  data_source: string;
  provenance?: {
    provider?: string;
    feed?: string;
    quote_newest?: string;
    spot_timestamp?: string;
    oi_dates?: string[];
  };
  by_expiry?: Record<
    string,
    {
      strikes?: {
        strike: number;
        iv: number;
        oi: number;
        dte: number;
        expiry: string;
        option_type: string;
        quote_bid?: number;
        quote_ask?: number;
        quote_timestamp?: string;
      }[];
    }
  >;
}
type SurfaceStrike = NonNullable<
  NonNullable<VolatilitySurfaceInput["by_expiry"]>[string]["strikes"]
>[number];

export type IvQualityMode = "screened" | "raw";
export type IvQualityReport = {
  input: VolatilitySurfaceInput;
  available: boolean;
  total: number;
  kept: number;
  wideSpread: number;
  oldQuote: number;
  missingQuote: number;
  isolatedSpike: number;
};

// Screen only the IV visualization. Exposure, walls and archived histories keep
// their original eligible universe. Compare quote age to the newest option
// quote in this capture so a completed/closed session does not fail merely
// because the user opened the page hours later.
export function screenLiveIvInput(data: VolatilitySurfaceInput, mode: IvQualityMode): IvQualityReport {
  const buckets = Object.entries(data.by_expiry || {});
  const total = buckets.reduce((n, [, bucket]) => n + (bucket.strikes?.length || 0), 0);
  const raw = {
    input: data,
    available: false,
    total,
    kept: total,
    wideSpread: 0,
    oldQuote: 0,
    missingQuote: 0,
    isolatedSpike: 0,
  };
  if (mode === "raw" || data.data_source !== "live" || data.provenance?.provider !== "alpaca") return raw;
  const newest = Date.parse(data.provenance.quote_newest || "");
  const hasQuoteFields = buckets.some(([, bucket]) =>
    bucket.strikes?.some((s) => s.quote_bid !== undefined && s.quote_ask !== undefined),
  );
  if (!Number.isFinite(newest) || !hasQuoteFields) return raw;
  let kept = 0,
    wideSpread = 0,
    oldQuote = 0,
    missingQuote = 0,
    isolatedSpike = 0;
  const by_expiry = Object.fromEntries(
    buckets.map(([key, bucket]) => [
      key,
      {
        ...bucket,
        strikes: (bucket.strikes || []).filter((s) => {
          const bid = s.quote_bid,
            ask = s.quote_ask;
          const quoteTime = Date.parse(s.quote_timestamp || "");
          if (
            bid === undefined ||
            ask === undefined ||
            !Number.isFinite(bid) ||
            !Number.isFinite(ask) ||
            bid <= 0 ||
            ask < bid ||
            !Number.isFinite(quoteTime) ||
            quoteTime > newest + 60_000
          ) {
            missingQuote++;
            return false;
          }
          if (newest - quoteTime > 30 * 60_000) {
            oldQuote++;
            return false;
          }
          if ((ask - bid) / ((ask + bid) / 2) > 0.3) {
            wideSpread++;
            return false;
          }
          return true;
        }),
      },
    ]),
  );
  // Only isolated local discontinuities are screened. Broad skew and expiry
  // structure are legitimate, so compare within the same expiry and side and
  // require valid close neighbors on both sides of the strike.
  const groups = new Map<string, SurfaceStrike[]>();
  for (const bucket of Object.values(by_expiry) as (typeof buckets)[number][1][])
    for (const s of bucket.strikes || []) {
      const key = `${s.expiry}:${s.option_type}`;
      const group = groups.get(key) || [];
      group.push(s);
      groups.set(key, group);
    }
  const spikes = new Set<object>();
  for (const group of Array.from(groups.values())) {
    const sorted = group.filter((s) => Number.isFinite(s.iv)).sort((a, b) => a.strike - b.strike);
    for (let i = 1; i < sorted.length - 1; i++) {
      const left = sorted[i - 1],
        point = sorted[i],
        right = sorted[i + 1];
      if (
        left.strike === point.strike ||
        point.strike === right.strike ||
        point.strike - left.strike > data.spot * 0.025 ||
        right.strike - point.strike > data.spot * 0.025
      )
        continue;
      const neighbors = (left.iv + right.iv) / 2;
      if (
        Math.abs(left.iv - right.iv) <= Math.max(0.06, neighbors * 0.25) &&
        Math.abs(point.iv - neighbors) > Math.max(0.1, neighbors * 0.4) &&
        ((point.iv > left.iv && point.iv > right.iv) || (point.iv < left.iv && point.iv < right.iv))
      )
        spikes.add(point);
    }
  }
  for (const bucket of Object.values(by_expiry) as (typeof buckets)[number][1][]) {
    bucket.strikes = (bucket.strikes || []).filter((s) => {
      if (spikes.has(s)) {
        isolatedSpike++;
        return false;
      }
      kept++;
      return true;
    });
  }
  return {
    input: { ...data, by_expiry },
    available: true,
    total,
    kept,
    wideSpread,
    oldQuote,
    missingQuote,
    isolatedSpike,
  };
}

export type SurfaceSide = "otm" | "all" | "call" | "put";
export type SurfaceModel = "raw_svi" | "ssvi" | "essvi" | "interpolated" | "svi";
export type SurfaceAxisMode = "strike" | "moneyness" | "log_moneyness";

export function normalizeSviBranch(model: SurfaceModel): SviBranch | null {
  if (model === "interpolated") return null;
  return model === "svi" ? "raw_svi" : model;
}

export function isSviModel(model: SurfaceModel): boolean {
  return model !== "interpolated";
}
export type SmilePoint = { strike: number; iv: number; oi: number };
export type ExpirySmile = { expiry: string; dte: number; points: SmilePoint[] };

export interface ObservedSurfacePoint {
  x: number;
  y: number;
  z: number;
  strike: number;
  moneynessPct: number;
  logMoneyness: number;
  expiry: string;
  oi: number;
}

export interface SviSurfaceSummary {
  branch: SviBranch;
  slices: SviSliceFit[];
  calibratedCount: number;
  underdeterminedCount: number;
  fallbackCount: number;
  totalSlices: number;
  avgRmsePp: number | null;
  maxRmsePp: number | null;
  butterflyFreeCount: number;
  calendarFree: boolean;
  calendarCrossings: number;
  worstCalendarGap: number;
  violatingPairs: [string, string][];
  ssviGlobal?: SsviGlobalParams;
  ssviTheorems?: SsviSurfaceResult["theoremConditions"];
  essviTheorems?: {
    wingMonotonicityOk: boolean;
    butterflyTheoremOk: boolean;
    minSliceCalendarGap: number;
  };
}

export type SurfaceGrid = {
  x: number[];
  y: number[];
  z: number[][];
  xStrikes: number[];
  smiles: ExpirySmile[];
  observed: number;
  excludedExpiries: number;
  axisMode: SurfaceAxisMode;
  modelUsed: SurfaceModel;
  spot: number;
  svi: SviSurfaceSummary | null;
  observedPoints: ObservedSurfacePoint[];
  reason?: string;
};

export type SurfaceOptions = {
  side: SurfaceSide;
  minOI: number;
  rangePct: number;
  quality: "fast" | "smooth";
  model?: SurfaceModel;
  axisMode?: SurfaceAxisMode;
};

export function coordFromStrike(strike: number, spot: number, axisMode: SurfaceAxisMode): number {
  if (axisMode === "moneyness") return (strike / spot) * 100;
  if (axisMode === "log_moneyness") return Math.log(strike / spot);
  return strike;
}

export function strikeFromCoord(x: number, spot: number, axisMode: SurfaceAxisMode): number {
  if (axisMode === "moneyness") return spot * (x / 100);
  if (axisMode === "log_moneyness") return spot * Math.exp(x);
  return x;
}

export function surfaceAxisTitle(axisMode: SurfaceAxisMode): string {
  if (axisMode === "moneyness") return "Moneyness (K/S %)";
  if (axisMode === "log_moneyness") return "Log-moneyness ln(K/S)";
  return "Strike ($)";
}

export function formatSurfaceCoord(x: number, axisMode: SurfaceAxisMode): string {
  if (axisMode === "moneyness") return `${x.toFixed(1)}%`;
  if (axisMode === "log_moneyness") return `${x >= 0 ? "+" : ""}${x.toFixed(3)}`;
  return `$${x.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

// Shape-preserving cubic Hermite interpolation. Sorted, unique x coordinates;
// never extrapolate beyond observed support or overshoot adjacent observations.
export function interpolateSmile(x: number[], y: number[]): (value: number) => number | null {
  const n = x.length;
  if (
    n < 2 ||
    y.length !== n ||
    x.some((v, i) => !Number.isFinite(v) || (i > 0 && v <= x[i - 1])) ||
    y.some((v) => !Number.isFinite(v))
  )
    return () => null;
  const h = x.slice(1).map((v, i) => v - x[i]);
  const delta = h.map((v, i) => (y[i + 1] - y[i]) / v);
  const slopes = Array<number>(n).fill(0);
  const edge = (h0: number, h1: number, d0: number, d1: number) => {
    const slope = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (Math.sign(slope) !== Math.sign(d0)) return 0;
    return Math.sign(d0) !== Math.sign(d1) && Math.abs(slope) > 3 * Math.abs(d0) ? 3 * d0 : slope;
  };
  slopes[0] = n === 2 ? delta[0] : edge(h[0], h[1], delta[0], delta[1]);
  slopes[n - 1] = n === 2 ? delta[0] : edge(h[n - 2], h[n - 3], delta[n - 2], delta[n - 3]);
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) continue;
    const w1 = 2 * h[i] + h[i - 1],
      w2 = h[i] + 2 * h[i - 1];
    slopes[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
  }
  return (value) => {
    if (!Number.isFinite(value) || value < x[0] || value > x[n - 1]) return null;
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (x[mid] <= value) lo = mid;
      else hi = mid;
    }
    const t = (value - x[lo]) / h[lo];
    const result =
      (2 * t ** 3 - 3 * t ** 2 + 1) * y[lo] +
      (t ** 3 - 2 * t ** 2 + t) * h[lo] * slopes[lo] +
      (-2 * t ** 3 + 3 * t ** 2) * y[lo + 1] +
      (t ** 3 - t ** 2) * h[lo] * slopes[lo + 1];
    return Math.max(Math.min(y[lo], y[lo + 1]), Math.min(Math.max(y[lo], y[lo + 1]), result));
  };
}

export function collectExpirySmiles(
  data: VolatilitySurfaceInput,
  side: SurfaceSide,
  minOI: number,
): ExpirySmile[] {
  const groups = new Map<
    string,
    { dte: number; strikes: Map<number, { weightedIV: number; oi: number; count: number }> }
  >();
  const seen = new Set<string>();
  for (const bucket of Object.values(data.by_expiry || {}))
    for (const s of bucket.strikes || []) {
      if (
        !Number.isFinite(s.strike) ||
        s.strike <= 0 ||
        !Number.isFinite(s.iv) ||
        s.iv <= 0 ||
        !Number.isFinite(s.oi) ||
        s.oi < minOI ||
        !Number.isFinite(s.dte) ||
        s.dte < 0 ||
        !s.expiry ||
        !["call", "put"].includes(s.option_type)
      )
        continue;
      if ((side === "call" || side === "put") && side !== s.option_type) continue;
      if (
        side === "otm" &&
        ((s.strike < data.spot && s.option_type !== "put") ||
          (s.strike > data.spot && s.option_type !== "call"))
      )
        continue;
      const key = `${s.expiry}:${s.strike}:${s.option_type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const group = groups.get(s.expiry) ?? { dte: s.dte, strikes: new Map() };
      const point = group.strikes.get(s.strike) ?? { weightedIV: 0, oi: 0, count: 0 };
      // Zero-OI contracts may be explicitly included; equal unit weight then.
      const weight = Math.max(1, s.oi);
      point.weightedIV += s.iv * 100 * weight;
      point.oi += s.oi;
      point.count += weight;
      group.strikes.set(s.strike, point);
      groups.set(s.expiry, group);
    }
  return Array.from(groups, ([expiry, group]) => ({
    expiry,
    dte: group.dte,
    points: Array.from(group.strikes, ([strike, value]) => ({
      strike,
      iv: value.weightedIV / value.count,
      oi: value.oi,
    })).sort((a, b) => a.strike - b.strike),
  })).sort((a, b) => a.dte - b.dte || a.expiry.localeCompare(b.expiry));
}

export function smileIV(smile: ExpirySmile, strike: number): number | null {
  return interpolateSmile(
    smile.points.map((p) => p.strike),
    smile.points.map((p) => p.iv),
  )(strike);
}

export function smilesToSviInputs(smiles: ExpirySmile[], spot: number): SviSliceInput[] {
  if (!Number.isFinite(spot) || spot <= 0) return [];
  return smiles.map((s) => ({
    expiry: s.expiry,
    dte: s.dte,
    points: s.points.map((p) => ({
      strike: p.strike,
      k: Math.log(p.strike / spot),
      ivPct: p.iv,
      oi: p.oi,
    })),
  }));
}

export function buildSviBranchComparison(
  smiles: ExpirySmile[],
  spot: number,
  rangePct = 15,
): SviBranchComparison | null {
  if (!Number.isFinite(spot) || spot <= 0 || smiles.length === 0) return null;
  const inputs = smilesToSviInputs(smiles, spot);
  const kLim = Math.log(1 + Math.max(5, rangePct) / 100);
  const loK = Math.log(Math.max(0.4, 1 - Math.max(5, rangePct) / 100));
  return compareSviBranches(inputs, [loK, kLim]);
}

export function buildVolatilitySurface(
  data: VolatilitySurfaceInput,
  options: SurfaceOptions,
): SurfaceGrid {
  const modelUsed: SurfaceModel = options.model ?? "interpolated";
  const sviBranch = normalizeSviBranch(modelUsed);
  const useSvi = sviBranch !== null;
  const axisMode: SurfaceAxisMode = options.axisMode ?? "strike";
  const all = collectExpirySmiles(data, options.side, options.minOI);
  const smiles = all.filter((s) => s.points.length >= 2);
  const base: SurfaceGrid = {
    x: [],
    y: [],
    z: [],
    xStrikes: [],
    smiles,
    observed: smiles.reduce((n, s) => n + s.points.length, 0),
    excludedExpiries: all.length - smiles.length,
    axisMode,
    modelUsed,
    spot: data.spot,
    svi: null,
    observedPoints: [],
  };
  if (!Number.isFinite(data.spot) || data.spot <= 0 || smiles.length < 2)
    return {
      ...base,
      reason:
        smiles.length === 1
          ? "Only one eligible expiry. Select more expiries for a time surface; the individual smile remains available below."
          : "Need at least two expiries with two valid strikes each. Lower the OI filter or change the option side.",
    };
  if (smiles.some((s, i) => i > 0 && s.dte <= smiles[i - 1].dte))
    return {
      ...base,
      reason:
        "Expiry times overlap in this snapshot. A reliable time surface is unavailable; individual expiry slices remain available.",
    };

  const lowK = useSvi
    ? Math.max(
        data.spot * (1 - options.rangePct / 100),
        Math.min(...smiles.map((s) => s.points[0].strike)),
      )
    : Math.max(
        data.spot * (1 - options.rangePct / 100),
        ...smiles.map((s) => s.points[0].strike),
      );
  const highK = useSvi
    ? Math.min(
        data.spot * (1 + options.rangePct / 100),
        Math.max(...smiles.map((s) => s.points[s.points.length - 1].strike)),
      )
    : Math.min(
        data.spot * (1 + options.rangePct / 100),
        ...smiles.map((s) => s.points[s.points.length - 1].strike),
      );

  if (lowK >= highK)
    return {
      ...base,
      reason: "No shared strike coverage across these expiries. Widen the range or lower the OI filter.",
    };

  const nx = options.quality === "smooth" ? 96 : 48,
    ny = options.quality === "smooth" ? 48 : 24;
  const makeGrid = (from: number, to: number, n: number) =>
    Array.from({ length: n }, (_, i) => (i === n - 1 ? to : from + ((to - from) * i) / (n - 1)));

  const lowX = coordFromStrike(lowK, data.spot, axisMode);
  const highX = coordFromStrike(highK, data.spot, axisMode);
  const x = makeGrid(lowX, highX, nx);
  const xStrikes = x.map((coord) => strikeFromCoord(coord, data.spot, axisMode));
  const y = makeGrid(smiles[0].dte, smiles[smiles.length - 1].dte, ny);

  const observedPoints: ObservedSurfacePoint[] = [];
  for (const s of smiles) {
    for (const p of s.points) {
      if (p.strike < lowK || p.strike > highK) continue;
      observedPoints.push({
        x: coordFromStrike(p.strike, data.spot, axisMode),
        y: s.dte,
        z: p.iv,
        strike: p.strike,
        moneynessPct: (p.strike / data.spot) * 100,
        logMoneyness: Math.log(p.strike / data.spot),
        expiry: s.expiry,
        oi: p.oi,
      });
    }
  }

  if (sviBranch) {
    const inputs = smilesToSviInputs(smiles, data.spot);
    const kLow = Math.log(lowK / data.spot);
    const kHigh = Math.log(highK / data.spot);

    let slices: SviSliceFit[];
    let calendar;
    let ssviGlobal: SsviGlobalParams | undefined;
    let ssviTheorems: SsviSurfaceResult["theoremConditions"] | undefined;
    let essviTheorems: SviSurfaceSummary["essviTheorems"];

    if (sviBranch === "ssvi") {
      const res = calibrateSsviSurface(inputs);
      slices = res.slices;
      calendar = checkCalendarArbitrage(slices, [kLow, kHigh]);
      ssviGlobal = res.global;
      ssviTheorems = res.theoremConditions;
    } else if (sviBranch === "essvi") {
      const res = calibrateEssviSurface(inputs);
      slices = res.slices;
      calendar = checkCalendarArbitrage(slices, [kLow, kHigh]);
      essviTheorems = {
        wingMonotonicityOk: res.wingMonotonicityOk,
        butterflyTheoremOk: res.butterflyTheoremOk,
        minSliceCalendarGap: res.minSliceCalendarGap,
      };
    } else {
      slices = inputs.map((inp) => calibrateSviSlice(inp.points, { expiry: inp.expiry, dte: inp.dte }));
      calendar = checkCalendarArbitrage(slices, [kLow, kHigh]);
    }

    const sliceTs = slices.map((sl) => sl.t);
    const hermiteFallbacks = smiles.map((s) =>
      interpolateSmile(
        s.points.map((p) => p.strike),
        s.points.map((p) => p.iv),
      ),
    );

    // Evaluate total variance w(k, T_j) on each expiry slice, then interpolate w across T
    // to preserve calendar monotonicity across the term structure.
    const sliceVars: number[][] = slices.map((slice, idx) => {
      if (slice.status !== "fallback") {
        return xStrikes.map((strike) => {
          const k = Math.log(strike / data.spot);
          return Math.max(evalSviTotalVariance(k, slice.params), 1e-7);
        });
      }
      const interp = hermiteFallbacks[idx];
      const fallbackIv =
        smiles[idx].points.reduce((acc, p) => acc + p.iv, 0) / smiles[idx].points.length;
      return xStrikes.map((strike) => {
        const iv = interp(strike) ?? fallbackIv;
        return Math.max((iv / 100) ** 2 * slice.t, 1e-7);
      });
    });

    const z = y.map(() => Array<number>(nx));
    const yTimes = y.map((dte) => expiryTimeYears(dte));
    for (let col = 0; col < nx; col++) {
      const colVars = sliceVars.map((row) => row[col]);
      const sampleVar = interpolateSmile(sliceTs, colVars);
      yTimes.forEach((tRow, row) => {
        const w = Math.max(sampleVar(tRow) ?? colVars[0], 1e-7);
        z[row][col] = 100 * Math.sqrt(w / tRow);
      });
    }

    const fitSlices = slices.filter((s) => s.status !== "fallback");
    const sviSummary: SviSurfaceSummary = {
      branch: sviBranch,
      slices,
      calibratedCount: slices.filter((s) => s.status === "calibrated").length,
      underdeterminedCount: slices.filter((s) => s.status === "underdetermined").length,
      fallbackCount: slices.filter((s) => s.status === "fallback").length,
      totalSlices: slices.length,
      avgRmsePp: fitSlices.length
        ? fitSlices.reduce((acc, s) => acc + s.rmseVolPp, 0) / fitSlices.length
        : null,
      maxRmsePp: fitSlices.length
        ? fitSlices.reduce((mx, s) => Math.max(mx, s.rmseVolPp), 0)
        : null,
      butterflyFreeCount: fitSlices.filter((s) => s.butterflyFree).length,
      calendarFree: calendar.calendarFree,
      calendarCrossings: calendar.crossingCount,
      worstCalendarGap: calendar.worstViolationVar,
      violatingPairs: calendar.violatingPairs,
      ssviGlobal,
      ssviTheorems,
      essviTheorems,
    };

    return { ...base, x, y, z, xStrikes, svi: sviSummary, observedPoints };
  }

  // Hermite interpolation mode (preserves exact coordinate evaluation in Strike / Moneyness)
  const sampled = smiles.map((s) => {
    const sample = interpolateSmile(
      s.points.map((p) => p.strike),
      s.points.map((p) => p.iv),
    );
    return xStrikes.map((strike) => sample(strike)!);
  });
  const z = y.map(() => Array<number>(nx));
  for (let col = 0; col < nx; col++) {
    const sample = interpolateSmile(
      smiles.map((s) => s.dte),
      sampled.map((row) => row[col]),
    );
    y.forEach((dte, row) => {
      z[row][col] = sample(dte)!;
    });
  }
  return { ...base, x, y, z, xStrikes, observedPoints };
}
