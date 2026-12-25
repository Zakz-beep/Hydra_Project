import type { GreeksSnapshot, StrikeGreeks } from "./greeks";
import { expiryLabel } from "./optionExpiries";
import {
  screenLiveIvInput,
  type IvQualityMode,
  type IvQualityReport,
} from "./volatilitySurface";

export type VayCollateralBasis = "secured" | "spot" | "margin_20";
export type VayPriceMode = "mid" | "bid";
export type VaySideFilter = "all" | "put" | "call";
export type VaySortKey =
  | "vayScore"
  | "volAdjYield"
  | "vaySharpe"
  | "realizedAdjYield"
  | "annualizedYieldPct"
  | "yieldPerSigmaPct"
  | "thetaPerVega"
  | "breakevenPct"
  | "popApproxPct"
  | "oi";

export type VayRegime =
  | "RICH_VRP_INCOME"
  | "ATTRACTIVE_YIELD"
  | "FAIR_EQUILIBRIUM"
  | "THIN_YIELD_HIGH_VOL"
  | "UNAVAILABLE";

export interface RealizedVolSnapshot {
  ticker: string;
  yahooSymbol: string;
  rv20Pct: number | null;
  rv60Pct: number | null;
  sampleDays20: number;
  sampleDays60: number;
  asOfDate: string | null;
}

export interface VayFilters {
  side: VaySideFilter;
  collateralBasis: VayCollateralBasis;
  priceMode: VayPriceMode;
  ivQuality: IvQualityMode;
  expiry: string;
  minDte: number;
  maxDte: number;
  minDelta: number;
  maxDelta: number;
  minOi: number;
  otmOnly: boolean;
  riskFreePct: number;
  rvPct: number | null;
  maxSpreadPct: number;
}

export interface VayContractRow {
  contractSymbol: string;
  expiry: string;
  label: string;
  dte: number;
  tEffDays: number;
  strike: number;
  optionType: "call" | "put";
  oi: number;
  volume: number | null;
  midPrice: number;
  bidPrice: number | null;
  askPrice: number | null;
  spreadPct: number | null;
  creditUsed: number;
  creditSource: "mid" | "bid";
  collateralPerShare: number;
  collateralUsd: number;
  ivPct: number;
  delta: number;
  absDelta: number;
  gamma: number;
  theta: number;
  vega: number;
  premiumYieldPct: number;
  annualizedYieldPct: number;
  excessAnnYieldPct: number;
  totalWithRfAnnPct: number;
  volAdjYield: number;
  vaySharpe: number;
  realizedAdjYield: number | null;
  ivRvSpreadPts: number | null;
  ivRvRatio: number | null;
  expectedMove1Sigma: number;
  yieldPerSigmaPct: number;
  thetaPerVega: number | null;
  dailyThetaYieldPct: number;
  otmDistancePct: number;
  breakevenPrice: number;
  breakevenPct: number;
  popApproxPct: number;
  vayScore: number;
}

export interface VayExpirySummary {
  expiry: string;
  label: string;
  dte: number;
  contractsCount: number;
  atmIvPct: number | null;
  medianAnnYieldPct: number | null;
  medianVolAdjYield: number | null;
  bestVolAdjYield: number | null;
  put25AnnYieldPct: number | null;
  put25Vay: number | null;
  call25AnnYieldPct: number | null;
  call25Vay: number | null;
  avgThetaPerVega: number | null;
}

export interface VayStrikeCurvePoint {
  strike: number;
  optionType: "call" | "put";
  absDelta: number;
  annualizedYieldPct: number;
  volAdjYield: number;
  vaySharpe: number;
  breakevenPct: number;
  popApproxPct: number;
  ivPct: number;
}

export interface VayReport {
  ticker: string;
  spot: number;
  riskFreePct: number;
  rvPct: number | null;
  collateralBasis: VayCollateralBasis;
  priceMode: VayPriceMode;
  ivQuality: IvQualityMode;
  qualityReport: IvQualityReport;
  availableExpiries: string[];
  totalEligibleContracts: number;
  filteredContractsCount: number;
  excludedNoBid: number;
  excludedWideSpread: number;
  avgAtmIvPct: number | null;
  ivRvSpreadPts: number | null;
  ivRvRatio: number | null;
  medianAnnYieldPct: number | null;
  medianVolAdjYield: number | null;
  medianVaySharpe: number | null;
  medianRealizedAdjYield: number | null;
  avgThetaPerVega: number | null;
  bestContract: VayContractRow | null;
  bestPutContract: VayContractRow | null;
  bestCallContract: VayContractRow | null;
  strangle25AnnYieldPct: number | null;
  strangle25Vay: number | null;
  bestExpirySweetSpot: VayExpirySummary | null;
  regime: VayRegime;
  regimeLabel: string;
  structureNote: string;
  byExpiry: VayExpirySummary[];
  contracts: VayContractRow[];
}

const CONTRACT_MULTIPLIER = 100;
const DAYS_PER_YEAR = 365;
const TRADING_DAYS_PER_YEAR = 252;

function finitePos(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function finiteNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function yahooProxySymbol(ticker: string): string {
  const upper = ticker.toUpperCase().trim();
  if (upper === "SPX" || upper === "GSPC") return "^GSPC";
  if (upper === "NDX" || upper === "NDQ") return "^NDX";
  if (upper === "VIX") return "^VIX";
  return upper;
}

/**
 * Compute annualized close-to-close realized volatility (20d & 60d) from daily closes.
 */
export function computeRealizedVolFromCloses(
  ticker: string,
  yahooSymbol: string,
  timestamps: Array<number | null | undefined>,
  closes: Array<number | null | undefined>,
): RealizedVolSnapshot {
  const valid: Array<{ ts: number; close: number }> = [];
  const len = Math.min(timestamps.length, closes.length);
  for (let i = 0; i < len; i++) {
    const ts = timestamps[i];
    const c = closes[i];
    if (typeof ts === "number" && Number.isFinite(ts) && typeof c === "number" && Number.isFinite(c) && c > 0) {
      valid.push({ ts, close: c });
    }
  }
  valid.sort((a, b) => a.ts - b.ts);

  const calcWindow = (windowReturns: number): { rvPct: number | null; count: number } => {
    if (valid.length < windowReturns + 1) return { rvPct: null, count: Math.max(0, valid.length - 1) };
    const rets: number[] = [];
    for (let i = valid.length - windowReturns; i < valid.length; i++) {
      const prev = valid[i - 1].close;
      const curr = valid[i].close;
      if (prev > 0 && curr > 0) rets.push(Math.log(curr / prev));
    }
    if (rets.length < Math.min(10, windowReturns)) return { rvPct: null, count: rets.length };
    const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
    const variance = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1);
    const rvPct = Math.sqrt(variance * TRADING_DAYS_PER_YEAR) * 100;
    return { rvPct: Number.isFinite(rvPct) && rvPct > 0 ? rvPct : null, count: rets.length };
  };

  const w20 = calcWindow(20);
  const w60 = calcWindow(60);
  const lastTs = valid.length ? valid[valid.length - 1].ts : null;
  const asOfDate = lastTs !== null ? new Date(lastTs * 1000).toISOString().slice(0, 10) : null;

  return {
    ticker: ticker.toUpperCase(),
    yahooSymbol,
    rv20Pct: w20.rvPct,
    rv60Pct: w60.rvPct,
    sampleDays20: w20.count,
    sampleDays60: w60.count,
    asOfDate,
  };
}

function collateralPerShareFor(
  basis: VayCollateralBasis,
  optionType: "call" | "put",
  strike: number,
  spot: number,
): number {
  if (basis === "spot") return spot;
  if (basis === "margin_20") return Math.max(spot, strike) * 0.2;
  // secured: Cash-Secured Put = strike; Covered Call = spot
  return optionType === "put" ? strike : spot;
}

export function classifyVayRegime(
  medianVaySharpe: number | null,
  medianVolAdjYield: number | null,
  ivRvRatio: number | null,
  count: number,
): { regime: VayRegime; label: string; note: string } {
  if (!count || medianVolAdjYield === null) {
    return {
      regime: "UNAVAILABLE",
      label: "Yield Unavailable",
      note: "Tidak ada kontrak opsi yang lolos filter untuk menghitung Volatility-Adjusted Yield.",
    };
  }

  const sharpe = medianVaySharpe ?? medianVolAdjYield;
  if (ivRvRatio !== null && ivRvRatio >= 1.2 && sharpe >= 0.35) {
    return {
      regime: "RICH_VRP_INCOME",
      label: "Rich VRP · Prime Selling Yield",
      note: "Implied Vol jauh di atas Realized Vol dan imbal hasil per unit risiko tinggi — kondisi historis kondusif untuk penjual opsi (CSP/CC/Strangle).",
    };
  }
  if (sharpe >= 0.55 || medianVolAdjYield >= 0.75) {
    return {
      regime: "ATTRACTIVE_YIELD",
      label: "Attractive Vol-Adj Yield",
      note: "Rasio imbal hasil tahunan terhadap risiko volatilitas tergolong tinggi; tetap cek jarak breakeven dan likuiditas spread.",
    };
  }
  if (sharpe >= 0.2 || medianVolAdjYield >= 0.45) {
    return {
      regime: "FAIR_EQUILIBRIUM",
      label: "Fair / Equilibrium Yield",
      note: "Imbal hasil sepadan dengan tingkat volatilitas yang ditanggung — fokus pada pemilihan DTE sweet spot (biasanya 21–45 DTE).",
    };
  }
  return {
    regime: "THIN_YIELD_HIGH_VOL",
    label: "Thin Yield vs Risk",
    note: "Premi relatif tipis dibandingkan risiko volatilitas dan bebas risiko (T-bill). Waspada menjual opsi terlalu murah di area ini.",
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function pickNearestDeltaContract(
  rows: VayContractRow[],
  targetAbsDelta: number,
  tolerance = 0.1,
): VayContractRow | null {
  let best: VayContractRow | null = null;
  let bestDiff = Infinity;
  for (const r of rows) {
    const diff = Math.abs(r.absDelta - targetAbsDelta);
    if (diff < bestDiff && diff <= tolerance) {
      bestDiff = diff;
      best = r;
    }
  }
  return best;
}

export function buildVolatilityAdjustedYieldReport(
  data: GreeksSnapshot,
  filters: VayFilters,
): VayReport {
  const spot = Number.isFinite(data.spot) && data.spot > 0 ? data.spot : 0;
  const riskFreePct = Number.isFinite(filters.riskFreePct) ? filters.riskFreePct : 4.5;
  const rvPct = finitePos(filters.rvPct);

  const qualityReport = screenLiveIvInput(data, filters.ivQuality);

  // Deduplicate strikes across expiry buckets by expiry:option_type:strike
  const dedup = new Map<string, StrikeGreeks>();
  for (const bucketObj of Object.values(qualityReport.input.by_expiry || {})) {
    for (const raw of (bucketObj?.strikes || []) as StrikeGreeks[]) {
      const side = raw.option_type?.toLowerCase();
      if (side !== "call" && side !== "put") continue;
      if (!Number.isFinite(raw.strike) || raw.strike <= 0) continue;
      const key = `${raw.expiry}:${side}:${raw.strike}`;
      const prev = dedup.get(key);
      if (
        !prev ||
        (raw.oi || 0) > (prev.oi || 0) ||
        ((raw.oi || 0) === (prev.oi || 0) && (raw.volume || 0) > (prev.volume || 0))
      ) {
        dedup.set(key, raw);
      }
    }
  }

  const expiriesSet = new Set<string>();
  const atmIvByExpiry = new Map<string, number[]>();
  const allAtmIvs: number[] = [];

  let totalEligibleContracts = 0;
  let excludedNoBid = 0;
  let excludedWideSpread = 0;
  const rawRows: Omit<VayContractRow, "vayScore">[] = [];

  for (const s of Array.from(dedup.values())) {
    const optionType = s.option_type.toLowerCase() as "call" | "put";
    const iv = finitePos(s.iv);
    const delta = finiteNum(s.delta);
    const dte = Number.isFinite(s.dte) ? s.dte : 0;

    if (!iv || iv > 5.0 || delta === null) continue;
    if (optionType === "call" && delta <= 0) continue;
    if (optionType === "put" && delta >= 0) continue;

    expiriesSet.add(s.expiry);
    totalEligibleContracts += 1;

    // Collect ATM IV across full expiry universe for accurate VRP/term structure reference
    const absDelta = Math.min(0.999, Math.abs(delta));
    if (spot > 0 && Math.abs(s.strike / spot - 1) <= 0.03) {
      const arr = atmIvByExpiry.get(s.expiry) ?? [];
      arr.push(iv * 100);
      atmIvByExpiry.set(s.expiry, arr);
      allAtmIvs.push(iv * 100);
    }

    if (filters.expiry !== "all" && s.expiry !== filters.expiry) continue;
    if (filters.side !== "all" && optionType !== filters.side) continue;
    if (dte < filters.minDte || dte > filters.maxDte) continue;
    if ((s.oi || 0) < filters.minOi) continue;
    if (absDelta < filters.minDelta || absDelta > filters.maxDelta) continue;
    if (filters.otmOnly && spot > 0) {
      if (optionType === "put" && s.strike >= spot) continue;
      if (optionType === "call" && s.strike <= spot) continue;
    }

    const bid = finitePos(s.quote_bid);
    const ask = finitePos(s.quote_ask);
    const mid = finitePos(s.mid_price);
    const spreadPct =
      bid !== null && ask !== null && ask >= bid && (bid + ask) / 2 > 0
        ? ((ask - bid) / ((bid + ask) / 2)) * 100
        : null;

    if (spreadPct !== null && filters.maxSpreadPct > 0 && spreadPct > filters.maxSpreadPct) {
      excludedWideSpread += 1;
      continue;
    }

    let creditUsed: number | null = null;
    let creditSource: "mid" | "bid" = "mid";
    if (filters.priceMode === "bid") {
      if (bid !== null) {
        creditUsed = bid;
        creditSource = "bid";
      } else {
        excludedNoBid += 1;
        continue;
      }
    } else {
      creditUsed = mid ?? (bid !== null && ask !== null && ask >= bid ? (bid + ask) / 2 : null);
      creditSource = "mid";
    }

    if (creditUsed === null || !(creditUsed > 0) || !(spot > 0)) continue;

    const collateralPerShare = collateralPerShareFor(
      filters.collateralBasis,
      optionType,
      s.strike,
      spot,
    );
    if (!(collateralPerShare > 0)) continue;

    const tEffDays = Math.max(0.5, dte);
    const ivPct = iv * 100;
    const premiumYieldPct = (creditUsed / collateralPerShare) * 100;
    const annualizedYieldPct = premiumYieldPct * (DAYS_PER_YEAR / tEffDays);
    const excessAnnYieldPct = annualizedYieldPct - riskFreePct;
    const totalWithRfAnnPct = annualizedYieldPct + riskFreePct;

    const volAdjYield = annualizedYieldPct / ivPct;
    const vaySharpe = excessAnnYieldPct / ivPct;
    const realizedAdjYield = rvPct !== null ? annualizedYieldPct / rvPct : null;
    const ivRvSpreadPts = rvPct !== null ? ivPct - rvPct : null;
    const ivRvRatio = rvPct !== null ? ivPct / rvPct : null;

    const expectedMove1Sigma = spot * iv * Math.sqrt(tEffDays / DAYS_PER_YEAR);
    const yieldPerSigmaPct =
      expectedMove1Sigma > 0 ? (creditUsed / expectedMove1Sigma) * 100 : 0;

    const theta = finiteNum(s.theta) ?? 0;
    const vega = finiteNum(s.vega) ?? 0;
    const gamma = finiteNum(s.gamma) ?? 0;
    const thetaPerVega = vega > 1e-6 ? Math.abs(theta) / vega : null;
    const dailyThetaYieldPct = (Math.abs(theta) / collateralPerShare) * 100;

    const otmDistancePct =
      optionType === "put"
        ? ((spot - s.strike) / spot) * 100
        : ((s.strike - spot) / spot) * 100;
    const breakevenPrice =
      optionType === "put" ? s.strike - creditUsed : s.strike + creditUsed;
    const breakevenPct =
      optionType === "put"
        ? ((spot - breakevenPrice) / spot) * 100
        : ((breakevenPrice - spot) / spot) * 100;
    const popApproxPct = Math.max(0, Math.min(100, (1 - absDelta) * 100));

    rawRows.push({
      contractSymbol:
        s.contract_symbol ||
        `${data.ticker}_${s.expiry}_${optionType[0].toUpperCase()}_${s.strike}`,
      expiry: s.expiry,
      label: expiryLabel(s.expiry),
      dte,
      tEffDays,
      strike: s.strike,
      optionType,
      oi: Math.max(0, s.oi || 0),
      volume: finiteNum(s.volume),
      midPrice: mid ?? creditUsed,
      bidPrice: bid,
      askPrice: ask,
      spreadPct,
      creditUsed,
      creditSource,
      collateralPerShare,
      collateralUsd: collateralPerShare * CONTRACT_MULTIPLIER,
      ivPct,
      delta,
      absDelta,
      gamma,
      theta,
      vega,
      premiumYieldPct,
      annualizedYieldPct,
      excessAnnYieldPct,
      totalWithRfAnnPct,
      volAdjYield,
      vaySharpe,
      realizedAdjYield,
      ivRvSpreadPts,
      ivRvRatio,
      expectedMove1Sigma,
      yieldPerSigmaPct,
      thetaPerVega,
      dailyThetaYieldPct,
      otmDistancePct,
      breakevenPrice,
      breakevenPct,
      popApproxPct,
    });
  }

  // Transparent composite score (0-100) normalized against the active filtered cohort
  const maxVay = Math.max(0.5, ...rawRows.map((r) => Math.max(0, r.volAdjYield)));
  const maxTv = Math.max(0.5, ...rawRows.map((r) => Math.max(0, r.thetaPerVega ?? 0)));
  const maxSigma = Math.max(10, ...rawRows.map((r) => Math.max(0, r.yieldPerSigmaPct)));

  const contracts: VayContractRow[] = rawRows.map((r) => {
    const vayPart = clamp01(r.volAdjYield / maxVay) * 40;
    const sigmaPart = clamp01(r.yieldPerSigmaPct / maxSigma) * 20;
    const tvPart = clamp01((r.thetaPerVega ?? 0) / maxTv) * 15;
    const vrpPart =
      r.ivRvRatio !== null
        ? clamp01((r.ivRvRatio - 0.75) / 0.85) * 15
        : clamp01((r.vaySharpe + 0.1) / 0.9) * 15;
    const spreadPenalty =
      r.spreadPct !== null ? clamp01(1 - r.spreadPct / 40) * 10 : 5;
    const vayScore = Math.round(
      Math.max(0, Math.min(100, vayPart + sigmaPart + tvPart + vrpPart + spreadPenalty)),
    );
    return { ...r, vayScore };
  });

  // Expiry summaries
  const expiryGroups = new Map<string, VayContractRow[]>();
  for (const r of contracts) {
    const group = expiryGroups.get(r.expiry) ?? [];
    group.push(r);
    expiryGroups.set(r.expiry, group);
  }

  const byExpiry: VayExpirySummary[] = Array.from(expiryGroups.entries())
    .sort((a, b) => a[1][0].dte - b[1][0].dte || a[0].localeCompare(b[0]))
    .map(([exp, list]) => {
      const puts = list.filter((c) => c.optionType === "put");
      const calls = list.filter((c) => c.optionType === "call");
      const p25 = pickNearestDeltaContract(puts, 0.25);
      const c25 = pickNearestDeltaContract(calls, 0.25);
      const tvList = list
        .map((c) => c.thetaPerVega)
        .filter((v): v is number => v !== null && Number.isFinite(v));
      const atmList = atmIvByExpiry.get(exp) ?? [];
      return {
        expiry: exp,
        label: expiryLabel(exp),
        dte: list[0].dte,
        contractsCount: list.length,
        atmIvPct: atmList.length ? atmList.reduce((s, v) => s + v, 0) / atmList.length : null,
        medianAnnYieldPct: median(list.map((c) => c.annualizedYieldPct)),
        medianVolAdjYield: median(list.map((c) => c.volAdjYield)),
        bestVolAdjYield: list.length ? Math.max(...list.map((c) => c.volAdjYield)) : null,
        put25AnnYieldPct: p25 ? p25.annualizedYieldPct : null,
        put25Vay: p25 ? p25.volAdjYield : null,
        call25AnnYieldPct: c25 ? c25.annualizedYieldPct : null,
        call25Vay: c25 ? c25.volAdjYield : null,
        avgThetaPerVega: tvList.length ? tvList.reduce((s, v) => s + v, 0) / tvList.length : null,
      };
    });

  const sortedByVay = [...contracts].sort((a, b) => b.volAdjYield - a.volAdjYield);
  const bestContract = sortedByVay[0] ?? null;
  const bestPutContract = sortedByVay.find((c) => c.optionType === "put") ?? null;
  const bestCallContract = sortedByVay.find((c) => c.optionType === "call") ?? null;

  // Benchmark 25Δ Strangle Yield on the expiry closest to 30 DTE
  let strangle25AnnYieldPct: number | null = null;
  let strangle25Vay: number | null = null;
  let bestExpirySweetSpot: VayExpirySummary | null = null;
  if (byExpiry.length) {
    const sweetCandidates = byExpiry.filter((e) => e.medianVolAdjYield !== null);
    if (sweetCandidates.length) {
      bestExpirySweetSpot = [...sweetCandidates].sort(
        (a, b) => (b.medianVolAdjYield ?? -Infinity) - (a.medianVolAdjYield ?? -Infinity),
      )[0];
    }
    const benchExp = [...byExpiry].sort(
      (a, b) => Math.abs(a.dte - 30) - Math.abs(b.dte - 30),
    )[0];
    const expContracts = expiryGroups.get(benchExp.expiry) ?? [];
    const p25 = pickNearestDeltaContract(
      expContracts.filter((c) => c.optionType === "put"),
      0.25,
    );
    const c25 = pickNearestDeltaContract(
      expContracts.filter((c) => c.optionType === "call"),
      0.25,
    );
    if (p25 && c25 && spot > 0) {
      const combinedCredit = p25.creditUsed + c25.creditUsed;
      const strangleCollat = Math.max(p25.strike, spot);
      const tEff = Math.max(0.5, benchExp.dte);
      const avgIv = (p25.ivPct + c25.ivPct) / 2;
      strangle25AnnYieldPct = (combinedCredit / strangleCollat) * 100 * (DAYS_PER_YEAR / tEff);
      strangle25Vay = avgIv > 0 ? strangle25AnnYieldPct / avgIv : null;
    }
  }

  const avgAtmIvPct = allAtmIvs.length
    ? allAtmIvs.reduce((s, v) => s + v, 0) / allAtmIvs.length
    : null;
  const ivRvSpreadPts =
    avgAtmIvPct !== null && rvPct !== null ? avgAtmIvPct - rvPct : null;
  const ivRvRatio =
    avgAtmIvPct !== null && rvPct !== null ? avgAtmIvPct / rvPct : null;

  const medianAnnYieldPct = median(contracts.map((c) => c.annualizedYieldPct));
  const medianVolAdjYield = median(contracts.map((c) => c.volAdjYield));
  const medianVaySharpe = median(contracts.map((c) => c.vaySharpe));
  const medianRealizedAdjYield = median(
    contracts
      .map((c) => c.realizedAdjYield)
      .filter((v): v is number => v !== null && Number.isFinite(v)),
  );
  const tvAll = contracts
    .map((c) => c.thetaPerVega)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgThetaPerVega = tvAll.length
    ? tvAll.reduce((s, v) => s + v, 0) / tvAll.length
    : null;

  const { regime, label: regimeLabel, note: structureNote } = classifyVayRegime(
    medianVaySharpe,
    medianVolAdjYield,
    ivRvRatio,
    contracts.length,
  );

  return {
    ticker: data.ticker,
    spot,
    riskFreePct,
    rvPct,
    collateralBasis: filters.collateralBasis,
    priceMode: filters.priceMode,
    ivQuality: filters.ivQuality,
    qualityReport,
    availableExpiries: Array.from(expiriesSet).sort(),
    totalEligibleContracts,
    filteredContractsCount: contracts.length,
    excludedNoBid,
    excludedWideSpread,
    avgAtmIvPct,
    ivRvSpreadPts,
    ivRvRatio,
    medianAnnYieldPct,
    medianVolAdjYield,
    medianVaySharpe,
    medianRealizedAdjYield,
    avgThetaPerVega,
    bestContract,
    bestPutContract,
    bestCallContract,
    strangle25AnnYieldPct,
    strangle25Vay,
    bestExpirySweetSpot,
    regime,
    regimeLabel,
    structureNote,
    byExpiry,
    contracts,
  };
}

export function sortVayContracts(
  rows: VayContractRow[],
  sortKey: VaySortKey,
): VayContractRow[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    switch (sortKey) {
      case "volAdjYield":
        return b.volAdjYield - a.volAdjYield;
      case "vaySharpe":
        return b.vaySharpe - a.vaySharpe;
      case "realizedAdjYield":
        return (b.realizedAdjYield ?? -Infinity) - (a.realizedAdjYield ?? -Infinity);
      case "annualizedYieldPct":
        return b.annualizedYieldPct - a.annualizedYieldPct;
      case "yieldPerSigmaPct":
        return b.yieldPerSigmaPct - a.yieldPerSigmaPct;
      case "thetaPerVega":
        return (b.thetaPerVega ?? -Infinity) - (a.thetaPerVega ?? -Infinity);
      case "breakevenPct":
        return b.breakevenPct - a.breakevenPct;
      case "popApproxPct":
        return b.popApproxPct - a.popApproxPct;
      case "oi":
        return b.oi - a.oi;
      case "vayScore":
      default:
        return b.vayScore - a.vayScore || b.volAdjYield - a.volAdjYield;
    }
  });
  return copy;
}

export function vayCsv(data: GreeksSnapshot, rows: VayContractRow[]): string {
  const columns = [
    "ticker",
    "snapshot",
    "spot",
    "contract_symbol",
    "expiry",
    "dte",
    "type",
    "strike",
    "oi",
    "credit_used",
    "credit_source",
    "collateral_usd",
    "iv_pct",
    "abs_delta",
    "premium_yield_pct",
    "annualized_yield_pct",
    "excess_ann_yield_pct",
    "vol_adj_yield_ratio",
    "vay_sharpe_ratio",
    "realized_adj_yield",
    "yield_per_1sigma_pct",
    "theta_per_vega",
    "breakeven_price",
    "breakeven_cushion_pct",
    "pop_approx_pct",
    "vay_score",
  ];
  const cell = (value: string | number | null) => {
    const text = String(value ?? "");
    const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return [
    columns.join(","),
    ...rows.map((r) =>
      [
        data.ticker,
        data.timestamp,
        data.spot,
        r.contractSymbol,
        r.expiry,
        r.dte,
        r.optionType,
        r.strike,
        r.oi,
        Number(r.creditUsed.toFixed(4)),
        r.creditSource,
        Number(r.collateralUsd.toFixed(2)),
        Number(r.ivPct.toFixed(2)),
        Number(r.absDelta.toFixed(4)),
        Number(r.premiumYieldPct.toFixed(4)),
        Number(r.annualizedYieldPct.toFixed(2)),
        Number(r.excessAnnYieldPct.toFixed(2)),
        Number(r.volAdjYield.toFixed(4)),
        Number(r.vaySharpe.toFixed(4)),
        r.realizedAdjYield !== null ? Number(r.realizedAdjYield.toFixed(4)) : null,
        Number(r.yieldPerSigmaPct.toFixed(2)),
        r.thetaPerVega !== null ? Number(r.thetaPerVega.toFixed(4)) : null,
        Number(r.breakevenPrice.toFixed(2)),
        Number(r.breakevenPct.toFixed(2)),
        Number(r.popApproxPct.toFixed(1)),
        r.vayScore,
      ]
        .map(cell)
        .join(","),
    ),
  ].join("\r\n");
}
