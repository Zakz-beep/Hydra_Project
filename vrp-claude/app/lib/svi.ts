// Gatheral Raw SVI calibration and static no-arbitrage diagnostics.
// Parameterization in log-moneyness k = ln(K / S) and total implied variance w(k) = iv^2 * T:
//   w(k) = a + b * (rho * (k - m) + sqrt((k - m)^2 + sigma^2))

export type SviBranch = "raw_svi" | "ssvi" | "essvi";

export interface SviParameters {
  a: number;
  b: number;
  rho: number;
  m: number;
  sigma: number;
}

export interface SsviGlobalParams {
  rho: number;
  eta: number;
  gamma: number;
}

export interface SsviSliceParams {
  theta: number;
  phi: number;
  psi: number;
  rho: number;
}

export interface SviObservation {
  strike: number;
  k: number;
  ivPct: number;
  oi?: number;
}

export interface SviSliceInput {
  expiry: string;
  dte: number;
  points: SviObservation[];
}

export interface SviPointFit {
  strike: number;
  logMoneyness: number;
  observedIv: number;
  fittedIv: number;
  residualPp: number;
  oi: number;
}

export type SviStatus = "calibrated" | "underdetermined" | "fallback";

export interface SviSliceFit {
  expiry: string;
  dte: number;
  t: number;
  params: SviParameters;
  branch?: SviBranch;
  ssviParams?: SsviSliceParams;
  status: SviStatus;
  rmseVolPp: number;
  maeVolPp: number;
  maxAbsVolPp: number;
  atmVolPct: number;
  atmSkew: number;
  minTotalVariance: number;
  leeSlope: number;
  butterflyFree: boolean;
  minDensityG: number;
  pointsCount: number;
  points: SviPointFit[];
}

export interface CalendarArbitrageReport {
  calendarFree: boolean;
  crossingCount: number;
  worstViolationVar: number;
  violatingPairs: [string, string][];
}

export interface SsviSurfaceResult {
  branch: "ssvi";
  global: SsviGlobalParams;
  slices: SviSliceFit[];
  calendar: CalendarArbitrageReport;
  theoremConditions: {
    maxThetaPhi: number;
    maxThetaPhiSq: number;
    butterflyTheoremOk: boolean;
    calendarMonotoneTheta: boolean;
    calendarTheoremOk: boolean;
  };
}

export interface EssviSurfaceResult {
  branch: "essvi";
  slices: SviSliceFit[];
  calendar: CalendarArbitrageReport;
  wingMonotonicityOk: boolean;
  butterflyTheoremOk: boolean;
  minSliceCalendarGap: number;
}

export interface SviBranchMetrics {
  branch: SviBranch;
  label: string;
  shortLabel: string;
  paramCount: number;
  avgRmsePp: number | null;
  maxRmsePp: number | null;
  avgMaePp: number | null;
  butterflyFreeCount: number;
  fitSliceCount: number;
  totalSlices: number;
  calendarFree: boolean;
  calendarCrossings: number;
  worstCalendarGap: number;
  slices: SviSliceFit[];
  calendar: CalendarArbitrageReport;
}

export interface SviBranchComparison {
  branches: Record<SviBranch, SviBranchMetrics>;
  ssviGlobal: SsviGlobalParams;
  ssviTheorems: SsviSurfaceResult["theoremConditions"];
  essviTheorems: {
    wingMonotonicityOk: boolean;
    butterflyTheoremOk: boolean;
    minSliceCalendarGap: number;
  };
  lowestRmseBranch: SviBranch | null;
  bestArbFreeBranch: SviBranch | null;
}

const MIN_TIME_YEARS = 0.25 / 365;
const MIN_TOTAL_VAR = 1e-7;
const MAX_LEE_SLOPE = 1.98;
const MAX_ABS_RHO = 0.992;

export function expiryTimeYears(dte: number): number {
  return Math.max(dte, 0.25) / 365;
}

export function evalSviTotalVariance(k: number, p: SviParameters): number {
  const dx = k - p.m;
  return p.a + p.b * (p.rho * dx + Math.hypot(dx, p.sigma));
}

export function evalSviIV(k: number, t: number, p: SviParameters): number {
  const safeT = Math.max(t, MIN_TIME_YEARS);
  const w = Math.max(evalSviTotalVariance(k, p), MIN_TOTAL_VAR);
  return 100 * Math.sqrt(w / safeT);
}

// Analytical total variance derivatives and Gatheral-Jacquier butterfly density factor g(k).
// A slice is butterfly-arbitrage free when g(k) >= 0 across strike space.
export function evalSviDerivatives(
  k: number,
  p: SviParameters,
): { w: number; wp: number; wpp: number; g: number } {
  const dx = k - p.m;
  const r = Math.hypot(dx, p.sigma);
  const w = p.a + p.b * (p.rho * dx + r);
  const wp = p.b * (p.rho + dx / r);
  const wpp = (p.b * p.sigma * p.sigma) / (r * r * r);
  if (w <= 1e-10) return { w, wp, wpp, g: -1 };
  const term1 = 1 - (k * wp) / (2 * w);
  const term2 = ((wp * wp) / 4) * (1 / w + 0.25);
  const g = term1 * term1 - term2 + wpp / 2;
  return { w, wp, wpp, g };
}

export function ssviPhiPowerLaw(theta: number, params: SsviGlobalParams): number {
  const safeTheta = Math.max(theta, MIN_TOTAL_VAR);
  return params.eta / (Math.pow(safeTheta, params.gamma) * Math.pow(1 + safeTheta, 1 - params.gamma));
}

export function evalSsviTotalVariance(k: number, theta: number, rho: number, psi: number): number {
  const safeTheta = Math.max(theta, MIN_TOTAL_VAR);
  const phi = Math.max(psi, 1e-8) / safeTheta;
  const x = phi * k + rho;
  return 0.5 * safeTheta * (1 + rho * phi * k + Math.hypot(x, Math.sqrt(Math.max(1e-8, 1 - rho * rho))));
}

export function ssviSliceToRawParams(theta: number, rho: number, psi: number): SviParameters {
  const safeTheta = Math.max(theta, MIN_TOTAL_VAR);
  const safeRho = Math.min(Math.max(rho, -MAX_ABS_RHO), MAX_ABS_RHO);
  const safePsi = Math.max(psi, 1e-6);
  const phi = safePsi / safeTheta;
  return {
    a: 0.5 * safeTheta * (1 - safeRho * safeRho),
    b: 0.5 * safePsi,
    rho: safeRho,
    m: -safeRho / phi,
    sigma: Math.sqrt(Math.max(1e-8, 1 - safeRho * safeRho)) / phi,
  };
}

function minButterflyG(p: SviParameters, kLow: number, kHigh: number): number {
  const lo = Math.min(kLow - 0.12, -0.4);
  const hi = Math.max(kHigh + 0.12, 0.4);
  const steps = 40;
  let worst = Infinity;
  for (let i = 0; i <= steps; i++) {
    const k = lo + ((hi - lo) * i) / steps;
    const { w, g } = evalSviDerivatives(k, p);
    const val = w <= MIN_TOTAL_VAR ? -1 : g;
    if (val < worst) worst = val;
  }
  return worst;
}

function sanitizeObservations(rawPoints: SviObservation[]): SviObservation[] {
  return rawPoints
    .filter(
      (p) =>
        Number.isFinite(p.k) &&
        Number.isFinite(p.ivPct) &&
        p.ivPct > 0 &&
        Number.isFinite(p.strike) &&
        p.strike > 0,
    )
    .sort((a, b) => a.k - b.k);
}

function computeObsWeights(valid: SviObservation[]): number[] {
  const rawW = valid.map((p) => Math.sqrt(Math.min(Math.max(1, p.oi ?? 1), 10000)));
  const wSum = rawW.reduce((s, v) => s + v, 0) || 1;
  return rawW.map((w) => w / wSum);
}

function buildFallbackSliceFit(
  valid: SviObservation[],
  meta: { expiry: string; dte: number },
  branch: SviBranch,
): SviSliceFit {
  const t = expiryTimeYears(meta.dte);
  const ivFallback = valid.length > 0 ? valid.reduce((s, p) => s + p.ivPct, 0) / valid.length : 20;
  const w0 = (ivFallback / 100) ** 2 * t;
  const params: SviParameters = { a: Math.max(w0 - 1e-4, MIN_TOTAL_VAR), b: 0.001, rho: 0, m: 0, sigma: 0.1 };
  const pts: SviPointFit[] = valid.map((p) => {
    const fittedIv = evalSviIV(p.k, t, params);
    return {
      strike: p.strike,
      logMoneyness: p.k,
      observedIv: p.ivPct,
      fittedIv,
      residualPp: p.ivPct - fittedIv,
      oi: p.oi ?? 0,
    };
  });
  const sqErr = pts.reduce((s, p) => s + p.residualPp * p.residualPp, 0);
  const absErr = pts.reduce((s, p) => s + Math.abs(p.residualPp), 0);
  const maxErr = pts.reduce((m, p) => Math.max(m, Math.abs(p.residualPp)), 0);
  return {
    expiry: meta.expiry,
    dte: meta.dte,
    t,
    params,
    branch,
    ssviParams: branch === "raw_svi" ? undefined : { theta: w0, phi: 0.002 / Math.max(w0, MIN_TOTAL_VAR), psi: 0.002, rho: 0 },
    status: "fallback",
    rmseVolPp: pts.length ? Math.sqrt(sqErr / pts.length) : 0,
    maeVolPp: pts.length ? absErr / pts.length : 0,
    maxAbsVolPp: maxErr,
    atmVolPct: evalSviIV(0, t, params),
    atmSkew: 0,
    minTotalVariance: w0,
    leeSlope: params.b * (1 + Math.abs(params.rho)),
    butterflyFree: true,
    minDensityG: 1,
    pointsCount: pts.length,
    points: pts,
  };
}

function finalizeSliceFit(
  valid: SviObservation[],
  meta: { expiry: string; dte: number },
  params: SviParameters,
  status: SviStatus,
  branch: SviBranch,
  ssviParams?: SsviSliceParams,
): SviSliceFit {
  const t = expiryTimeYears(meta.dte);
  const pts: SviPointFit[] = valid.map((p) => {
    const fittedIv = evalSviIV(p.k, t, params);
    return {
      strike: p.strike,
      logMoneyness: p.k,
      observedIv: p.ivPct,
      fittedIv,
      residualPp: p.ivPct - fittedIv,
      oi: p.oi ?? 0,
    };
  });
  const sqErr = pts.reduce((s, p) => s + p.residualPp * p.residualPp, 0);
  const absErr = pts.reduce((s, p) => s + Math.abs(p.residualPp), 0);
  const maxErr = pts.reduce((m, p) => Math.max(m, Math.abs(p.residualPp)), 0);
  const kMin = valid[0]?.k ?? -0.25;
  const kMax = valid[valid.length - 1]?.k ?? 0.25;
  const atmDeriv = evalSviDerivatives(0, params);
  const atmVolPct = evalSviIV(0, t, params);
  const atmSkew = atmVolPct > 0 ? (10000 * atmDeriv.wp) / (2 * atmVolPct * t) : 0;
  const minG = minButterflyG(params, kMin, kMax);
  const minTotalVariance = params.a + params.b * params.sigma * Math.sqrt(Math.max(0, 1 - params.rho * params.rho));
  const leeSlope = params.b * (1 + Math.abs(params.rho));

  return {
    expiry: meta.expiry,
    dte: meta.dte,
    t,
    params,
    branch,
    ssviParams,
    status,
    rmseVolPp: pts.length ? Math.sqrt(sqErr / pts.length) : 0,
    maeVolPp: pts.length ? absErr / pts.length : 0,
    maxAbsVolPp: maxErr,
    atmVolPct,
    atmSkew,
    minTotalVariance,
    leeSlope,
    butterflyFree: minG >= -1e-4 && leeSlope < 2 && minTotalVariance > 0,
    minDensityG: minG,
    pointsCount: pts.length,
    points: pts,
  };
}

function solveLinear3x3(A: number[][], b: number[]): number[] | null {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-13) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = M[col][col];
    for (let j = col; j < 4; j++) M[col][j] /= diag;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j < 4; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return [M[0][3], M[1][3], M[2][3]];
}

function clampSviParams(raw: SviParameters): SviParameters {
  const sigma = Math.min(Math.max(raw.sigma, 0.008), 1.5);
  const rho = Math.min(Math.max(raw.rho, -MAX_ABS_RHO), MAX_ABS_RHO);
  const maxB = MAX_LEE_SLOPE / (1 + Math.abs(rho));
  const b = Math.min(Math.max(raw.b, 1e-5), maxB);
  const m = Math.min(Math.max(raw.m, -1.5), 1.5);
  const vertexLift = b * sigma * Math.sqrt(Math.max(0, 1 - rho * rho));
  const a = Math.max(raw.a, MIN_TOTAL_VAR - vertexLift);
  return { a, b, rho, m, sigma };
}

function fitQuasiExplicitAdc(
  ks: number[],
  ws: number[],
  weights: number[],
  m: number,
  sigma: number,
  ridge: number,
): SviParameters {
  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const rhs = [0, 0, 0];
  for (let i = 0; i < ks.length; i++) {
    const y = (ks[i] - m) / sigma;
    const z = Math.hypot(y, 1);
    const w = weights[i];
    const basis = [1, y, z];
    for (let r = 0; r < 3; r++) {
      rhs[r] += w * basis[r] * ws[i];
      for (let c = 0; c < 3; c++) A[r][c] += w * basis[r] * basis[c];
    }
  }
  A[0][0] += 1e-10;
  A[1][1] += ridge;
  A[2][2] += ridge;

  const sol = solveLinear3x3(A, rhs);
  if (!sol) {
    const wMean = ws.reduce((acc, v, idx) => acc + v * weights[idx], 0);
    return clampSviParams({ a: wMean, b: 0.01, rho: 0, m, sigma });
  }

  let [a, d, c] = sol;
  c = Math.max(c, 1e-6);
  const rho = Math.min(Math.max(d / c, -MAX_ABS_RHO), MAX_ABS_RHO);
  const maxB = MAX_LEE_SLOPE / (1 + Math.abs(rho));
  const b = Math.min(Math.max(c / sigma, 1e-5), maxB);

  // Refit intercept `a` after any projection to eliminate level bias in weighted variance.
  let weightedResidual = 0;
  for (let i = 0; i < ks.length; i++) {
    const dx = ks[i] - m;
    weightedResidual += weights[i] * (ws[i] - b * (rho * dx + Math.hypot(dx, sigma)));
  }
  a = weightedResidual;
  return clampSviParams({ a, b, rho, m, sigma });
}

function nelderMead(
  start: number[],
  steps: number[],
  costFn: (v: number[]) => number,
  maxIter: number,
): number[] {
  const dim = start.length;
  const simplex: { x: number[]; f: number }[] = [{ x: [...start], f: costFn(start) }];
  for (let i = 0; i < dim; i++) {
    const x = [...start];
    x[i] += steps[i];
    simplex.push({ x, f: costFn(x) });
  }

  for (let iter = 0; iter < maxIter; iter++) {
    simplex.sort((u, v) => u.f - v.f);
    const best = simplex[0];
    const secondWorst = simplex[dim - 1];
    const worst = simplex[dim];

    let spread = 0;
    for (let j = 0; j < dim; j++) spread += Math.abs(worst.x[j] - best.x[j]);
    if (spread < 1e-8) break;

    const centroid = Array<number>(dim).fill(0);
    for (let i = 0; i < dim; i++) {
      for (let j = 0; j < dim; j++) centroid[j] += simplex[i].x[j];
    }
    for (let j = 0; j < dim; j++) centroid[j] /= dim;

    const refl = centroid.map((c, j) => c + (c - worst.x[j]));
    const fRefl = costFn(refl);

    if (fRefl < best.f) {
      const exp = centroid.map((c, j) => c + 2 * (refl[j] - c));
      const fExp = costFn(exp);
      simplex[dim] = fExp < fRefl ? { x: exp, f: fExp } : { x: refl, f: fRefl };
    } else if (fRefl < secondWorst.f) {
      simplex[dim] = { x: refl, f: fRefl };
    } else {
      const useRefl = fRefl < worst.f;
      const base = useRefl ? refl : worst.x;
      const fBase = useRefl ? fRefl : worst.f;
      const cont = centroid.map((c, j) => c + 0.5 * (base[j] - c));
      const fCont = costFn(cont);
      if (fCont < fBase) {
        simplex[dim] = { x: cont, f: fCont };
      } else {
        for (let i = 1; i <= dim; i++) {
          const sx = best.x.map((b, j) => b + 0.5 * (simplex[i].x[j] - b));
          simplex[i] = { x: sx, f: costFn(sx) };
        }
      }
    }
  }
  simplex.sort((u, v) => u.f - v.f);
  return simplex[0].x;
}

export function calibrateSviSlice(
  rawPoints: SviObservation[],
  meta: { expiry: string; dte: number },
): SviSliceFit {
  const t = expiryTimeYears(meta.dte);
  const valid = sanitizeObservations(rawPoints);
  if (valid.length < 3) return buildFallbackSliceFit(valid, meta, "raw_svi");

  const ks = valid.map((p) => p.k);
  const ivs = valid.map((p) => p.ivPct);
  const ws = ivs.map((iv) => (iv / 100) ** 2 * t);
  const weights = computeObsWeights(valid);

  const kMin = ks[0];
  const kMax = ks[ks.length - 1];
  const kSpan = Math.max(0.05, kMax - kMin);
  const underdetermined = valid.length < 5;
  const ridge = underdetermined ? 1e-6 : 1e-10;

  const evalParamsCost = (p: SviParameters, checkArbitrage: boolean): number => {
    let mse = 0;
    for (let i = 0; i < ks.length; i++) {
      const predIv = evalSviIV(ks[i], t, p);
      const diff = predIv - ivs[i];
      mse += weights[i] * diff * diff;
    }
    if (checkArbitrage && !underdetermined) {
      const minG = minButterflyG(p, kMin, kMax);
      if (minG < 0) mse += 400 * minG * minG + 0.5 * -minG;
    }
    return mse;
  };

  // Stage 1: Zeliade 2D grid scan over (m, sigma) with exact 3x3 linear solve for (a, d, c).
  const mGrid = Array.from({ length: 9 }, (_, i) => kMin - 0.1 * kSpan + ((1.2 * kSpan) * i) / 8);
  if (!mGrid.includes(0)) mGrid.push(0);
  const sigmaGrid = [0.035, 0.075, 0.13, 0.22, 0.36];

  const seeds: { m: number; sigma: number; params: SviParameters; cost: number }[] = [];
  for (const m0 of mGrid) {
    for (const s0 of sigmaGrid) {
      const params = fitQuasiExplicitAdc(ks, ws, weights, m0, s0, ridge);
      const cost = evalParamsCost(params, true);
      seeds.push({ m: m0, sigma: s0, params, cost });
    }
  }
  seeds.sort((a, b) => a.cost - b.cost);

  // Stage 2: 2D Nelder-Mead over (m, sigma) refining top 2 seeds.
  let bestParams = seeds[0].params;
  let bestCost = seeds[0].cost;
  for (let s = 0; s < Math.min(2, seeds.length); s++) {
    const seed = seeds[s];
    const opt2d = nelderMead(
      [seed.m, seed.sigma],
      [Math.max(0.04, 0.15 * kSpan), Math.max(0.02, 0.3 * seed.sigma)],
      ([m, sigma]) => {
        if (sigma <= 0.006 || sigma > 1.5 || Math.abs(m) > 1.5) return 1e9;
        const p = fitQuasiExplicitAdc(ks, ws, weights, m, sigma, ridge);
        return evalParamsCost(p, true) + (underdetermined ? 0.01 * (m * m) : 0);
      },
      38,
    );
    const refined = fitQuasiExplicitAdc(
      ks,
      ws,
      weights,
      Math.min(Math.max(opt2d[0], -1.5), 1.5),
      Math.min(Math.max(opt2d[1], 0.008), 1.5),
      ridge,
    );
    const c = evalParamsCost(refined, true);
    if (c < bestCost) {
      bestCost = c;
      bestParams = refined;
    }
  }

  // Stage 3: Full 5D constrained polish directly minimizing IV-space weighted MSE + no-arbitrage.
  if (!underdetermined) {
    const start5 = [bestParams.a, bestParams.b, bestParams.rho, bestParams.m, bestParams.sigma];
    const step5 = [
      Math.max(Math.abs(bestParams.a) * 0.15, 1e-4),
      Math.max(bestParams.b * 0.15, 0.005),
      0.08,
      0.03,
      Math.max(bestParams.sigma * 0.15, 0.01),
    ];
    const opt5 = nelderMead(
      start5,
      step5,
      ([a, b, rho, m, sigma]) => {
        if (
          !Number.isFinite(a) ||
          !Number.isFinite(b) ||
          !Number.isFinite(rho) ||
          !Number.isFinite(m) ||
          !Number.isFinite(sigma)
        ) {
          return 1e9;
        }
        if (b < 0 || Math.abs(rho) >= MAX_ABS_RHO || sigma <= 0.006 || sigma > 1.5 || Math.abs(m) > 1.5) {
          return 1e9;
        }
        if (b * (1 + Math.abs(rho)) >= MAX_LEE_SLOPE) return 1e9;
        const vertex = a + b * sigma * Math.sqrt(Math.max(0, 1 - rho * rho));
        if (vertex <= MIN_TOTAL_VAR) return 1e9;
        return evalParamsCost({ a, b, rho, m, sigma }, true);
      },
      140,
    );
    const candidate = clampSviParams({
      a: opt5[0],
      b: opt5[1],
      rho: opt5[2],
      m: opt5[3],
      sigma: opt5[4],
    });
    const c5 = evalParamsCost(candidate, true);
    if (c5 < bestCost) {
      bestCost = c5;
      bestParams = candidate;
    }
  }

  return finalizeSliceFit(
    valid,
    meta,
    bestParams,
    underdetermined ? "underdetermined" : "calibrated",
    "raw_svi",
  );
}

export function checkCalendarArbitrage(
  slices: Pick<SviSliceFit, "expiry" | "dte" | "t" | "params" | "status">[],
  kRange: [number, number] = [-0.25, 0.25],
): CalendarArbitrageReport {
  const ordered = [...slices]
    .filter((s) => s.status !== "fallback")
    .sort((a, b) => a.t - b.t);
  if (ordered.length < 2) {
    return { calendarFree: true, crossingCount: 0, worstViolationVar: 0, violatingPairs: [] };
  }

  const [kMin, kMax] = kRange;
  const nSamples = 33;
  const eps = 1e-6;
  let crossingCount = 0;
  let worstViolationVar = 0;
  const violatingPairs: [string, string][] = [];

  for (let i = 0; i < ordered.length - 1; i++) {
    const front = ordered[i];
    const back = ordered[i + 1];
    if (back.t <= front.t) continue;
    let pairViolated = false;
    for (let j = 0; j < nSamples; j++) {
      const k = kMin + ((kMax - kMin) * j) / (nSamples - 1);
      const diff = evalSviTotalVariance(k, back.params) - evalSviTotalVariance(k, front.params);
      if (diff < -eps) {
        crossingCount++;
        pairViolated = true;
        if (diff < worstViolationVar) worstViolationVar = diff;
      }
    }
    if (pairViolated) violatingPairs.push([front.expiry, back.expiry]);
  }

  return {
    calendarFree: crossingCount === 0,
    crossingCount,
    worstViolationVar,
    violatingPairs,
  };
}

// Weighted Pool Adjacent Violators (PAVA) projecting values onto a non-decreasing sequence.
function pavaNonDecreasing(values: number[], weights?: number[]): number[] {
  if (!values.length) return [];
  const blocks: { sumW: number; sumVW: number; count: number }[] = [];
  for (let i = 0; i < values.length; i++) {
    const w = weights?.[i] ?? 1;
    blocks.push({ sumW: w, sumVW: values[i] * w, count: 1 });
    while (blocks.length >= 2) {
      const last = blocks[blocks.length - 1];
      const prev = blocks[blocks.length - 2];
      if (prev.sumVW / prev.sumW <= last.sumVW / last.sumW) break;
      blocks.pop();
      prev.sumW += last.sumW;
      prev.sumVW += last.sumVW;
      prev.count += last.count;
    }
  }
  const out: number[] = [];
  for (const b of blocks) {
    const avg = b.sumVW / b.sumW;
    for (let k = 0; k < b.count; k++) out.push(avg);
  }
  return out;
}

function enforceStrictIncreasing(values: number[], times: number[], minGap: number): number[] {
  const out = [...values];
  for (let i = 1; i < out.length; i++) {
    if (times[i] > times[i - 1] && out[i] <= out[i - 1] + minGap) {
      out[i] = out[i - 1] + minGap;
    }
  }
  return out;
}

function estimateInitialTheta(valid: SviObservation[], t: number): number {
  if (!valid.length) return (0.2) ** 2 * t;
  const near = [...valid].sort((a, b) => Math.abs(a.k) - Math.abs(b.k));
  const below = valid.filter((p) => p.k <= 0).at(-1);
  const above = valid.find((p) => p.k >= 0);
  let atmIv = near[0].ivPct;
  if (below && above) {
    if (Math.abs(above.k - below.k) < 1e-8) {
      atmIv = below.ivPct;
    } else {
      const alpha = (0 - below.k) / (above.k - below.k);
      atmIv = below.ivPct + alpha * (above.ivPct - below.ivPct);
    }
  }
  return Math.max((atmIv / 100) ** 2 * t, MIN_TOTAL_VAR * 2);
}

interface PreparedSlice {
  expiry: string;
  dte: number;
  t: number;
  valid: SviObservation[];
  ks: number[];
  ivs: number[];
  weights: number[];
  initTheta: number;
  kMin: number;
  kMax: number;
}

function prepareOrderedSlices(slicesInput: SviSliceInput[]): PreparedSlice[] {
  return [...slicesInput]
    .sort((a, b) => a.dte - b.dte || a.expiry.localeCompare(b.expiry))
    .map((s) => {
      const t = expiryTimeYears(s.dte);
      const valid = sanitizeObservations(s.points);
      return {
        expiry: s.expiry,
        dte: s.dte,
        t,
        valid,
        ks: valid.map((p) => p.k),
        ivs: valid.map((p) => p.ivPct),
        weights: computeObsWeights(valid),
        initTheta: estimateInitialTheta(valid, t),
        kMin: valid[0]?.k ?? -0.25,
        kMax: valid[valid.length - 1]?.k ?? 0.25,
      };
    });
}

function pairMinCalendarGap(
  front: { theta: number; rho: number; psi: number },
  back: { theta: number; rho: number; psi: number },
  kLo = -0.65,
  kHi = 0.65,
): number {
  let minGap = Infinity;
  const lo = Math.min(kLo, -0.6);
  const hi = Math.max(kHi, 0.6);
  const steps = 65;
  for (let i = 0; i < steps; i++) {
    const k = lo + ((hi - lo) * i) / (steps - 1);
    const gap =
      evalSsviTotalVariance(k, back.theta, back.rho, back.psi) -
      evalSsviTotalVariance(k, front.theta, front.rho, front.psi);
    if (gap < minGap) minGap = gap;
  }
  return minGap;
}

// Gatheral-Jacquier (2014) Power-Law SSVI calibration across the full term structure.
export function calibrateSsviSurface(slicesInput: SviSliceInput[]): SsviSurfaceResult {
  const prepared = prepareOrderedSlices(slicesInput);
  const active = prepared.filter((s) => s.valid.length >= 2);

  if (active.length === 0) {
    return {
      branch: "ssvi",
      global: { rho: 0, eta: 0.5, gamma: 0.4 },
      slices: prepared.map((s) => buildFallbackSliceFit(s.valid, { expiry: s.expiry, dte: s.dte }, "ssvi")),
      calendar: { calendarFree: true, crossingCount: 0, worstViolationVar: 0, violatingPairs: [] },
      theoremConditions: {
        maxThetaPhi: 0,
        maxThetaPhiSq: 0,
        butterflyTheoremOk: true,
        calendarMonotoneTheta: true,
        calendarTheoremOk: true,
      },
    };
  }

  let thetas = enforceStrictIncreasing(
    pavaNonDecreasing(active.map((s) => s.initTheta)),
    active.map((s) => s.t),
    1e-7,
  );
  const kLo = Math.min(...active.map((s) => s.kMin), -0.35);
  const kHi = Math.max(...active.map((s) => s.kMax), 0.35);

  const evalGlobalCost = (rho: number, eta: number, gamma: number, curThetas: number[]): number => {
    if (
      !Number.isFinite(rho) ||
      !Number.isFinite(eta) ||
      !Number.isFinite(gamma) ||
      Math.abs(rho) >= MAX_ABS_RHO ||
      eta <= 1e-4 ||
      eta > 5 ||
      gamma <= 0.01 ||
      gamma >= 0.96
    ) {
      return 1e9;
    }

    const gp: SsviGlobalParams = { rho, eta, gamma };
    let totalMse = 0;
    let penalty = 0;
    for (let j = 0; j < active.length; j++) {
      const sl = active[j];
      const th = Math.max(curThetas[j], MIN_TOTAL_VAR);
      const phi = ssviPhiPowerLaw(th, gp);
      const psi = th * phi;
      let sliceMse = 0;
      for (let i = 0; i < sl.ks.length; i++) {
        const w = Math.max(evalSsviTotalVariance(sl.ks[i], th, rho, psi), MIN_TOTAL_VAR);
        const predIv = 100 * Math.sqrt(w / sl.t);
        const diff = predIv - sl.ivs[i];
        sliceMse += sl.weights[i] * diff * diff;
      }
      totalMse += sliceMse;

      const c1 = psi * (1 + Math.abs(rho));
      const c2 = th * phi * phi * (1 + Math.abs(rho));
      if (c1 >= 3.96) penalty += 200 * (c1 - 3.95) ** 2 + 5;
      if (c2 > 4.0) penalty += 20 * (c2 - 4.0) ** 2 + 0.2 * (c2 - 4.0);
    }
    return totalMse / active.length + penalty;
  };

  // Stage 1: Grid scan over (rho, gamma, eta)
  const rhoGrid = [-0.8, -0.58, -0.35, -0.1, 0.15];
  const gammaGrid = [0.16, 0.34, 0.48, 0.66];
  const etaGrid = [0.28, 0.65, 1.1, 1.65];
  const seeds: { x: number[]; cost: number }[] = [];
  for (const r of rhoGrid) {
    for (const g of gammaGrid) {
      for (const e of etaGrid) {
        const c = evalGlobalCost(r, e, g, thetas);
        seeds.push({ x: [r, e, g], cost: c });
      }
    }
  }
  seeds.sort((a, b) => a.cost - b.cost);

  // Stage 2: Refine top 2 seeds with 3D Nelder-Mead on (rho, eta, gamma)
  let bestGlobal = seeds[0].x;
  let bestCost = seeds[0].cost;
  for (let s = 0; s < Math.min(2, seeds.length); s++) {
    const cand = nelderMead(
      seeds[s].x,
      [0.09, 0.16, 0.08],
      ([r, e, g]) => evalGlobalCost(r, e, g, thetas),
      80,
    );
    const c = evalGlobalCost(cand[0], cand[1], cand[2], thetas);
    if (c < bestCost) {
      bestCost = c;
      bestGlobal = cand;
    }
  }

  // Stage 3: Jointly coordinate-refine monotone theta_j and re-polish (rho, eta, gamma)
  const [rhoMid, etaMid, gammaMid] = bestGlobal;
  const midParams: SsviGlobalParams = { rho: rhoMid, eta: etaMid, gamma: gammaMid };
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let j = 0; j < active.length; j++) {
      const sl = active[j];
      const thLo = j > 0 ? thetas[j - 1] + 1e-7 : MIN_TOTAL_VAR;
      const thHi = j + 1 < active.length ? Math.max(thLo + 1e-7, thetas[j + 1] - 1e-7) : thetas[j] * 2.5 + 1e-3;
      const cur = Math.min(Math.max(thetas[j], thLo), thHi);
      const optTh = nelderMead(
        [cur],
        [Math.max(cur * 0.08, 1e-5)],
        ([th]) => {
          if (!Number.isFinite(th) || th < thLo || th > thHi) return 1e9;
          const phi = ssviPhiPowerLaw(th, midParams);
          const psi = th * phi;
          if (psi * (1 + Math.abs(midParams.rho)) >= 3.98) return 1e9;
          let mse = 0;
          for (let i = 0; i < sl.ks.length; i++) {
            const w = Math.max(evalSsviTotalVariance(sl.ks[i], th, midParams.rho, psi), MIN_TOTAL_VAR);
            const predIv = 100 * Math.sqrt(w / sl.t);
            const diff = predIv - sl.ivs[i];
            mse += sl.weights[i] * diff * diff;
          }
          return mse;
        },
        32,
      );
      thetas[j] = Math.min(Math.max(optTh[0], thLo), thHi);
    }
  }

  const finalOpt = nelderMead(
    bestGlobal,
    [0.05, 0.08, 0.05],
    ([r, e, g]) => evalGlobalCost(r, e, g, thetas),
    90,
  );
  if (evalGlobalCost(finalOpt[0], finalOpt[1], finalOpt[2], thetas) < evalGlobalCost(bestGlobal[0], bestGlobal[1], bestGlobal[2], thetas)) {
    bestGlobal = finalOpt;
  }

  const finalGlobal: SsviGlobalParams = {
    rho: Math.min(Math.max(bestGlobal[0], -MAX_ABS_RHO), MAX_ABS_RHO),
    eta: Math.min(Math.max(bestGlobal[1], 1e-4), 5),
    gamma: Math.min(Math.max(bestGlobal[2], 0.01), 0.95),
  };

  let activeIdx = 0;
  let maxThetaPhi = 0;
  let maxThetaPhiSq = 0;
  const slices: SviSliceFit[] = prepared.map((sl) => {
    if (sl.valid.length < 2) return buildFallbackSliceFit(sl.valid, { expiry: sl.expiry, dte: sl.dte }, "ssvi");
    const th = thetas[activeIdx++];
    const phi = ssviPhiPowerLaw(th, finalGlobal);
    const psi = th * phi;
    maxThetaPhi = Math.max(maxThetaPhi, psi * (1 + Math.abs(finalGlobal.rho)));
    maxThetaPhiSq = Math.max(maxThetaPhiSq, th * phi * phi * (1 + Math.abs(finalGlobal.rho)));
    const rawParams = ssviSliceToRawParams(th, finalGlobal.rho, psi);
    return finalizeSliceFit(
      sl.valid,
      { expiry: sl.expiry, dte: sl.dte },
      rawParams,
      sl.valid.length < 3 ? "underdetermined" : "calibrated",
      "ssvi",
      { theta: th, phi, psi, rho: finalGlobal.rho },
    );
  });

  const calendar = checkCalendarArbitrage(slices, [kLo, kHi]);
  const fitOnly = slices.filter((s) => s.status !== "fallback");
  const calendarMonotoneTheta = fitOnly.every((s, i) => i === 0 || (s.ssviParams?.theta ?? 0) >= (fitOnly[i - 1].ssviParams?.theta ?? 0) - 1e-9);
  const butterflyTheoremOk = maxThetaPhi < 4 && maxThetaPhiSq <= 4 && fitOnly.every((s) => s.butterflyFree);

  return {
    branch: "ssvi",
    global: finalGlobal,
    slices,
    calendar,
    theoremConditions: {
      maxThetaPhi,
      maxThetaPhiSq,
      butterflyTheoremOk,
      calendarMonotoneTheta,
      calendarTheoremOk: calendarMonotoneTheta && calendar.calendarFree,
    },
  };
}

// Hendriks & Martini (2017) Extended SSVI (eSSVI) calibration with per-expiry rho_t & exact calendar wing constraints.
export function calibrateEssviSurface(
  slicesInput: SviSliceInput[],
  precomputedSsvi?: SsviSurfaceResult,
): EssviSurfaceResult {
  const ssvi = precomputedSsvi ?? calibrateSsviSurface(slicesInput);
  const prepared = prepareOrderedSlices(slicesInput);
  const activeIndices = prepared.map((s, idx) => (s.valid.length >= 2 ? idx : -1)).filter((idx) => idx >= 0);

  if (activeIndices.length === 0) {
    return {
      branch: "essvi",
      slices: prepared.map((s) => buildFallbackSliceFit(s.valid, { expiry: s.expiry, dte: s.dte }, "essvi")),
      calendar: { calendarFree: true, crossingCount: 0, worstViolationVar: 0, violatingPairs: [] },
      wingMonotonicityOk: true,
      butterflyTheoremOk: true,
      minSliceCalendarGap: 0,
    };
  }

  const kLo = Math.min(...activeIndices.map((idx) => prepared[idx].kMin), -0.35);
  const kHi = Math.max(...activeIndices.map((idx) => prepared[idx].kMax), 0.35);

  const toEssviState = (th: number, al: number, ar: number) => {
    const psi = 0.5 * (al + ar);
    const rho = Math.min(Math.max((ar - al) / Math.max(al + ar, 1e-8), -MAX_ABS_RHO), MAX_ABS_RHO);
    return { theta: th, al, ar, psi, rho };
  };

  // Seed 0: Calendar-safe global SSVI state in (theta, A_L, A_R) coordinates
  const ssviStates = activeIndices.map((idx) => {
    const sp = ssvi.slices[idx].ssviParams ?? {
      theta: prepared[idx].initTheta,
      phi: 1,
      psi: prepared[idx].initTheta,
      rho: 0,
    };
    const al = Math.max(1e-4, sp.psi * (1 - sp.rho));
    const ar = Math.max(1e-4, sp.psi * (1 + sp.rho));
    return { theta: sp.theta, al, ar };
  });

  // Step 1: Unconstrained 3-param slice eSSVI fit for every active expiry
  const unconstrained = activeIndices.map((idx, aIdx) => {
    const sl = prepared[idx];
    const seedS = ssviStates[aIdx];
    const sliceCost = (th: number, al: number, ar: number): number => {
      if (!Number.isFinite(th) || !Number.isFinite(al) || !Number.isFinite(ar)) return 1e9;
      if (th <= MIN_TOTAL_VAR || al <= 1e-5 || ar <= 1e-5) return 1e9;
      const st = toEssviState(th, al, ar);
      if (Math.max(al, ar) >= 3.96) return 1e9;
      let mse = 0;
      for (let i = 0; i < sl.ks.length; i++) {
        const w = Math.max(evalSsviTotalVariance(sl.ks[i], st.theta, st.rho, st.psi), MIN_TOTAL_VAR);
        const predIv = 100 * Math.sqrt(w / sl.t);
        const diff = predIv - sl.ivs[i];
        mse += sl.weights[i] * diff * diff;
      }
      const rawP = ssviSliceToRawParams(st.theta, st.rho, st.psi);
      const minG = minButterflyG(rawP, sl.kMin, sl.kMax);
      if (minG < 0) mse += 300 * minG * minG + 0.5 * -minG;
      return mse;
    };

    let best = [seedS.theta, seedS.al, seedS.ar];
    let bestCost = sliceCost(best[0], best[1], best[2]);

    const rhoTrials = [-0.72, -0.45, -0.15, 0.15];
    const basePsi = Math.max(0.005, 0.5 * (seedS.al + seedS.ar));
    const psiTrials = [basePsi * 0.7, basePsi, basePsi * 1.4];
    const localSeeds: number[][] = [best];
    for (const r of rhoTrials) {
      for (const psi of psiTrials) {
        const al = Math.min(3.5, Math.max(1e-4, psi * (1 - r)));
        const ar = Math.min(3.5, Math.max(1e-4, psi * (1 + r)));
        localSeeds.push([sl.initTheta, al, ar]);
      }
    }
    localSeeds.sort((u, v) => sliceCost(u[0], u[1], u[2]) - sliceCost(v[0], v[1], v[2]));

    for (let s = 0; s < Math.min(2, localSeeds.length); s++) {
      const start = localSeeds[s];
      const opt = nelderMead(
        start,
        [Math.max(start[0] * 0.12, 1e-5), Math.max(start[1] * 0.25, 0.002), Math.max(start[2] * 0.25, 0.002)],
        ([th, al, ar]) => sliceCost(th, al, ar),
        65,
      );
      const c = sliceCost(opt[0], opt[1], opt[2]);
      if (c < bestCost) {
        bestCost = c;
        best = opt;
      }
    }
    return { theta: best[0], al: best[1], ar: best[2] };
  });

  // Step 2: Project onto non-decreasing (theta, A_L, A_R) cone and blend cleanly from calendar-free SSVI if needed
  const times = activeIndices.map((idx) => prepared[idx].t);
  const pavaTheta = enforceStrictIncreasing(
    pavaNonDecreasing(unconstrained.map((u) => u.theta)),
    times,
    1e-7,
  );
  const pavaAl = pavaNonDecreasing(unconstrained.map((u) => u.al));
  const pavaAr = pavaNonDecreasing(unconstrained.map((u) => u.ar));

  const isAllPairsCalendarClean = (cand: { theta: number; al: number; ar: number }[]): boolean => {
    for (let i = 1; i < cand.length; i++) {
      const f = toEssviState(cand[i - 1].theta, cand[i - 1].al, cand[i - 1].ar);
      const b = toEssviState(cand[i].theta, cand[i].al, cand[i].ar);
      if (b.theta <= f.theta && times[i] > times[i - 1]) return false;
      if (b.al < f.al || b.ar < f.ar) return false;
      if (pairMinCalendarGap(f, b, kLo - 0.1, kHi + 0.1) < 0) return false;
    }
    return true;
  };

  let cur = activeIndices.map((_, j) => ({ theta: pavaTheta[j], al: pavaAl[j], ar: pavaAr[j] }));
  if (!isAllPairsCalendarClean(cur)) {
    let loAlpha = 0;
    let hiAlpha = 1;
    for (let it = 0; it < 16; it++) {
      const mid = 0.5 * (loAlpha + hiAlpha);
      const blend = ssviStates.map((s, j) => ({
        theta: s.theta + mid * (pavaTheta[j] - s.theta),
        al: s.al + mid * (pavaAl[j] - s.al),
        ar: s.ar + mid * (pavaAr[j] - s.ar),
      }));
      if (isAllPairsCalendarClean(blend)) loAlpha = mid;
      else hiAlpha = mid;
    }
    cur = ssviStates.map((s, j) => ({
      theta: s.theta + loAlpha * (pavaTheta[j] - s.theta),
      al: s.al + loAlpha * (pavaAl[j] - s.al),
      ar: s.ar + loAlpha * (pavaAr[j] - s.ar),
    }));
  }

  // Step 3: Forward-backward Gauss-Seidel refinement respecting neighbor calendar & butterfly bounds
  const N = cur.length;
  for (let sweep = 0; sweep < 3; sweep++) {
    const order = sweep % 2 === 0 ? Array.from({ length: N }, (_, i) => i) : Array.from({ length: N }, (_, i) => N - 1 - i);
    for (const j of order) {
      const sl = prepared[activeIndices[j]];
      const prev = j > 0 ? toEssviState(cur[j - 1].theta, cur[j - 1].al, cur[j - 1].ar) : null;
      const next = j + 1 < N ? toEssviState(cur[j + 1].theta, cur[j + 1].al, cur[j + 1].ar) : null;

      const thLo = prev ? prev.theta + 1e-7 : MIN_TOTAL_VAR;
      const thHi = next ? next.theta - 1e-7 : cur[j].theta * 2.5 + 1e-3;
      const alLo = prev ? prev.al : 1e-4;
      const alHi = next ? Math.min(3.96, next.al) : 3.96;
      const arLo = prev ? prev.ar : 1e-4;
      const arHi = next ? Math.min(3.96, next.ar) : 3.96;
      if (thHi <= thLo || alHi < alLo || arHi < arLo) continue;

      const start = [
        Math.min(Math.max(cur[j].theta, thLo), thHi),
        Math.min(Math.max(cur[j].al, alLo), alHi),
        Math.min(Math.max(cur[j].ar, arLo), arHi),
      ];

      const evalConstrained = (th: number, al: number, ar: number): number => {
        if (!Number.isFinite(th) || !Number.isFinite(al) || !Number.isFinite(ar)) return 1e9;
        if (th < thLo || th > thHi || al < alLo || al > alHi || ar < arLo || ar > arHi) return 1e9;
        const st = toEssviState(th, al, ar);
        if (prev && pairMinCalendarGap(prev, st, kLo - 0.1, kHi + 0.1) < 0) return 1e9;
        if (next && pairMinCalendarGap(st, next, kLo - 0.1, kHi + 0.1) < 0) return 1e9;
        const rawP = ssviSliceToRawParams(st.theta, st.rho, st.psi);
        const minG = minButterflyG(rawP, sl.kMin, sl.kMax);
        if (minG < -1e-4) return 1e9;

        let mse = 0;
        for (let i = 0; i < sl.ks.length; i++) {
          const w = Math.max(evalSsviTotalVariance(sl.ks[i], st.theta, st.rho, st.psi), MIN_TOTAL_VAR);
          const predIv = 100 * Math.sqrt(w / sl.t);
          const diff = predIv - sl.ivs[i];
          mse += sl.weights[i] * diff * diff;
        }
        return mse;
      };

      const step = [
        Math.min(Math.max(start[0] * 0.08, 1e-5), 0.25 * (thHi - thLo)),
        Math.min(Math.max(start[1] * 0.18, 0.002), Math.max(1e-4, 0.25 * (alHi - alLo))),
        Math.min(Math.max(start[2] * 0.18, 0.002), Math.max(1e-4, 0.25 * (arHi - arLo))),
      ];
      const baseCost = evalConstrained(start[0], start[1], start[2]);
      const opt = nelderMead(start, step, ([th, al, ar]) => evalConstrained(th, al, ar), 65);
      if (evalConstrained(opt[0], opt[1], opt[2]) < baseCost) {
        cur[j] = { theta: opt[0], al: opt[1], ar: opt[2] };
      }
    }
  }

  let aPtr = 0;
  const activeSet = new Set(activeIndices);
  const slices: SviSliceFit[] = prepared.map((sl, idx) => {
    if (!activeSet.has(idx)) {
      return buildFallbackSliceFit(sl.valid, { expiry: sl.expiry, dte: sl.dte }, "essvi");
    }
    const s = cur[aPtr++];
    const st = toEssviState(s.theta, s.al, s.ar);
    const phi = st.psi / Math.max(st.theta, MIN_TOTAL_VAR);
    const rawParams = ssviSliceToRawParams(st.theta, st.rho, st.psi);
    return finalizeSliceFit(
      sl.valid,
      { expiry: sl.expiry, dte: sl.dte },
      rawParams,
      sl.valid.length < 3 ? "underdetermined" : "calibrated",
      "essvi",
      { theta: st.theta, phi, psi: st.psi, rho: st.rho },
    );
  });

  const calendar = checkCalendarArbitrage(slices, [kLo, kHi]);
  let minSliceCalendarGap = Infinity;
  let wingMonotonicityOk = true;
  for (let i = 1; i < cur.length; i++) {
    const f = toEssviState(cur[i - 1].theta, cur[i - 1].al, cur[i - 1].ar);
    const b = toEssviState(cur[i].theta, cur[i].al, cur[i].ar);
    if (b.al < f.al - 1e-6 || b.ar < f.ar - 1e-6 || b.theta < f.theta - 1e-8) {
      wingMonotonicityOk = false;
    }
    minSliceCalendarGap = Math.min(minSliceCalendarGap, pairMinCalendarGap(f, b, kLo, kHi));
  }
  if (!Number.isFinite(minSliceCalendarGap)) minSliceCalendarGap = 0;

  return {
    branch: "essvi",
    slices,
    calendar,
    wingMonotonicityOk,
    butterflyTheoremOk: slices.filter((s) => s.status !== "fallback").every((s) => s.butterflyFree),
    minSliceCalendarGap,
  };
}

function summarizeBranch(
  branch: SviBranch,
  label: string,
  shortLabel: string,
  slices: SviSliceFit[],
  calendar: CalendarArbitrageReport,
  paramCount: number,
): SviBranchMetrics {
  const fit = slices.filter((s) => s.status !== "fallback");
  return {
    branch,
    label,
    shortLabel,
    paramCount,
    avgRmsePp: fit.length ? fit.reduce((a, s) => a + s.rmseVolPp, 0) / fit.length : null,
    maxRmsePp: fit.length ? fit.reduce((m, s) => Math.max(m, s.rmseVolPp), 0) : null,
    avgMaePp: fit.length ? fit.reduce((a, s) => a + s.maeVolPp, 0) / fit.length : null,
    butterflyFreeCount: fit.filter((s) => s.butterflyFree).length,
    fitSliceCount: fit.length,
    totalSlices: slices.length,
    calendarFree: calendar.calendarFree,
    calendarCrossings: calendar.crossingCount,
    worstCalendarGap: calendar.worstViolationVar,
    slices,
    calendar,
  };
}

export function compareSviBranches(
  slicesInput: SviSliceInput[],
  kRange: [number, number] = [-0.25, 0.25],
): SviBranchComparison {
  const orderedInput = [...slicesInput].sort((a, b) => a.dte - b.dte || a.expiry.localeCompare(b.expiry));
  const rawSlices = orderedInput.map((s) => calibrateSviSlice(s.points, { expiry: s.expiry, dte: s.dte }));
  const rawCal = checkCalendarArbitrage(rawSlices, kRange);

  const ssviRes = calibrateSsviSurface(orderedInput);
  const essviRes = calibrateEssviSurface(orderedInput, ssviRes);

  const nRaw = rawSlices.filter((s) => s.status !== "fallback").length;
  const nSsvi = ssviRes.slices.filter((s) => s.status !== "fallback").length;
  const nEssvi = essviRes.slices.filter((s) => s.status !== "fallback").length;

  const branches: Record<SviBranch, SviBranchMetrics> = {
    raw_svi: summarizeBranch("raw_svi", "Gatheral Raw SVI", "Raw SVI", rawSlices, rawCal, nRaw * 5),
    ssvi: summarizeBranch("ssvi", "Gatheral-Jacquier SSVI", "SSVI", ssviRes.slices, ssviRes.calendar, nSsvi + 3),
    essvi: summarizeBranch("essvi", "Hendriks-Martini eSSVI", "eSSVI", essviRes.slices, essviRes.calendar, nEssvi * 3),
  };

  const candidates = Object.values(branches).filter((b) => b.avgRmsePp !== null);
  const lowestRmseBranch =
    candidates.sort((a, b) => (a.avgRmsePp ?? Infinity) - (b.avgRmsePp ?? Infinity))[0]?.branch ?? null;
  const arbFreeCandidates = candidates.filter(
    (b) => b.calendarFree && b.butterflyFreeCount === b.fitSliceCount,
  );
  const bestArbFreeBranch =
    arbFreeCandidates.sort((a, b) => (a.avgRmsePp ?? Infinity) - (b.avgRmsePp ?? Infinity))[0]?.branch ??
    lowestRmseBranch;

  return {
    branches,
    ssviGlobal: ssviRes.global,
    ssviTheorems: ssviRes.theoremConditions,
    essviTheorems: {
      wingMonotonicityOk: essviRes.wingMonotonicityOk,
      butterflyTheoremOk: essviRes.butterflyTheoremOk,
      minSliceCalendarGap: essviRes.minSliceCalendarGap,
    },
    lowestRmseBranch,
    bestArbFreeBranch,
  };
}

