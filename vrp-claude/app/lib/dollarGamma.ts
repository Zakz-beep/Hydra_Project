import type { GreeksSnapshot } from "./greeks";
import { expiryLabel } from "./optionExpiries";

export type DollarGammaBasis = "1pct" | "1dollar" | "pnl_1pct";
export type DollarGammaSignMode = "dealer" | "gross";
export type DollarGammaWeightMode = "oi" | "volume";
export type DollarGammaSideFilter = "all" | "call" | "put";
export type DollarGammaSortKey =
  | "absDollarGamma"
  | "perContractDollarGamma"
  | "gammaPerDollarPremium"
  | "absDollarVanna"
  | "perContractDollarVanna"
  | "oi"
  | "volume"
  | "strike";

export interface DollarGammaFilters {
  basis: DollarGammaBasis;
  signMode: DollarGammaSignMode;
  weightMode: DollarGammaWeightMode;
  expiry: string;
  rangePct: number | "all";
  side: DollarGammaSideFilter;
  minOi: number;
}

export interface DollarGammaContractRow {
  contractSymbol: string;
  expiry: string;
  dte: number;
  bucket: string;
  strike: number;
  optionType: "call" | "put";
  oi: number;
  volume: number | null;
  midPrice: number;
  ivPct: number;
  delta: number;
  gamma: number;
  theta: number;
  vanna: number;
  perContract1Pct: number;
  perContract1Dollar: number;
  perContractPnl1Pct: number;
  perContractDollarGamma: number;
  perContractDollarVanna: number;
  dg1Pct: number;
  dg1Dollar: number;
  dgPnl1Pct: number;
  dollarGamma: number;
  dollarVanna: number;
  dollarTheta: number;
  gammaPerDollarPremium: number | null;
  distPct: number;
}

export interface DollarGammaStrikeBin {
  strike: number;
  call: number;
  put: number;
  net: number;
  gross: number;
  cumulativeNet: number;
  callVanna: number;
  putVanna: number;
  netVanna: number;
  grossVanna: number;
  cumulativeNetVanna: number;
  callOI: number;
  putOI: number;
  callVolume: number;
  putVolume: number;
  distPct: number;
}

export interface DollarGammaExpiryBin {
  expiry: string;
  label: string;
  dte: number;
  bucket: string;
  call: number;
  put: number;
  net: number;
  gross: number;
  shareOfGrossPct: number;
  callVanna: number;
  putVanna: number;
  netVanna: number;
  grossVanna: number;
  contractsCount: number;
  topStrike: number | null;
  topVannaStrike: number | null;
}

export interface DollarGammaScenarioPoint {
  movePct: number;
  targetSpot: number;
  hedgeFlowUsd: number;
  convexityPnlUsd: number;
}

export interface DollarVannaScenarioPoint {
  ivShockPts: number;
  optionDeltaChangeUsd: number;
  dealerHedgeFlowUsd: number;
}

export interface DollarGammaReport {
  spot: number;
  basis: DollarGammaBasis;
  signMode: DollarGammaSignMode;
  weightMode: DollarGammaWeightMode;
  netDollarGamma: number;
  grossDollarGamma: number;
  callDollarGamma: number;
  putDollarGamma: number;
  callPutRatio: number | null;
  netDollarGamma1Pct: number;
  netDollarGamma1Dollar: number;
  netCashGammaPnl1Pct: number;
  totalDollarTheta: number;
  gammaThetaRatio: number | null;
  netDollarVanna: number;
  grossDollarVanna: number;
  callDollarVanna: number;
  putDollarVanna: number;
  peakVannaCallWall: number | null;
  peakVannaPutWall: number | null;
  peakNetVannaStrike: number | null;
  vannaFlipStrike: number | null;
  vannaHedgeFlowDrop1Vol: number;
  peakCallWall: number | null;
  peakPutWall: number | null;
  peakNetStrike: number | null;
  gammaFlipStrike: number | null;
  top5ConcentrationPct: number;
  zeroToOneDteSharePct: number;
  availableExpiries: string[];
  totalEligibleContracts: number;
  filteredContractsCount: number;
  contractsWithVolume: number;
  byStrike: DollarGammaStrikeBin[];
  byExpiry: DollarGammaExpiryBin[];
  scenarios: DollarGammaScenarioPoint[];
  vannaScenarios: DollarVannaScenarioPoint[];
  contracts: DollarGammaContractRow[];
}

const CONTRACT_MULTIPLIER = 100;
const SCENARIO_MOVES_PCT = [-3, -2, -1, -0.5, 0.5, 1, 2, 3];
const VANNA_IV_SHOCK_PTS = [-4, -2, -1, -0.5, 0.5, 1, 2, 4];

function finiteNum(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function selectBasisValue(
  basis: DollarGammaBasis,
  v1Pct: number,
  v1Dollar: number,
  vPnl1Pct: number,
): number {
  if (basis === "1dollar") return v1Dollar;
  if (basis === "pnl_1pct") return vPnl1Pct;
  return v1Pct;
}

/**
 * Compute estimated dealer hedge flow and 2nd-order convexity cash P&L for an arbitrary spot move (%).
 */
export function computeSpotMoveImpact(
  spot: number,
  netDollarGamma1Pct: number,
  netCashGammaPnl1Pct: number,
  movePct: number,
): DollarGammaScenarioPoint {
  return {
    movePct,
    targetSpot: spot > 0 ? spot * (1 + movePct / 100) : 0,
    hedgeFlowUsd: netDollarGamma1Pct * movePct,
    convexityPnlUsd: netCashGammaPnl1Pct * movePct * movePct,
  };
}

/**
 * Compute dealer option delta-notional shift and offsetting equity hedge flow for an IV shock (vol pts).
 * Positive dealerHedgeFlowUsd indicates dealer buying pressure (e.g. Vanna Rally on IV drop when Net $Vanna > 0).
 */
export function computeVannaIvShockImpact(
  netDollarVanna: number,
  ivShockPts: number,
): DollarVannaScenarioPoint {
  return {
    ivShockPts,
    optionDeltaChangeUsd: netDollarVanna * ivShockPts,
    dealerHedgeFlowUsd: -netDollarVanna * ivShockPts,
  };
}

function findNearestZeroCrossing<T extends { strike: number }>(
  rows: T[],
  getVal: (row: T) => number,
  spot: number,
  fallback: number | null,
): number | null {
  if (rows.length < 2) return fallback ?? null;
  const crossings: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1];
    const curr = rows[i];
    const prevVal = getVal(prev);
    const currVal = getVal(curr);
    if (prevVal === 0 && currVal === 0) continue;
    if ((prevVal < 0 && currVal >= 0) || (prevVal > 0 && currVal <= 0)) {
      const denom = currVal - prevVal;
      if (Math.abs(denom) > 1e-12) {
        const ratio = -prevVal / denom;
        crossings.push(prev.strike + ratio * (curr.strike - prev.strike));
      }
    }
  }
  if (!crossings.length) return fallback ?? null;
  if (!(spot > 0)) return crossings[0];
  return crossings.reduce((best, val) =>
    Math.abs(val - spot) < Math.abs(best - spot) ? val : best,
  );
}

/**
 * Build a complete Dollar Gamma analytics report directly from a GreeksSnapshot.
 * Works purely client-side across stocks, ETFs, indices, and proxies without extra API calls.
 */
export function buildDollarGammaReport(
  data: GreeksSnapshot,
  filters: DollarGammaFilters,
): DollarGammaReport {
  const spot = Number.isFinite(data.spot) && data.spot > 0 ? data.spot : 0;
  const seen = new Set<string>();
  const expiriesSet = new Set<string>();

  let totalEligibleContracts = 0;
  let contractsWithVolume = 0;
  const rows: DollarGammaContractRow[] = [];

  for (const [bucketKey, bucketObj] of Object.entries(data.by_expiry || {})) {
    const strikes = bucketObj?.strikes || [];
    for (const s of strikes) {
      if (!Number.isFinite(s.strike) || s.strike <= 0) continue;
      if (s.option_type !== "call" && s.option_type !== "put") continue;
      if (!Number.isFinite(s.gamma) || s.gamma < 0) continue;

      const dedupeKey = `${s.expiry}:${s.option_type}:${s.strike}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      totalEligibleContracts += 1;
      expiriesSet.add(s.expiry);

      const volVal = finiteNum(s.volume);
      const hasVol = volVal !== null && volVal >= 0;
      if (hasVol) contractsWithVolume += 1;

      if (filters.expiry !== "all" && s.expiry !== filters.expiry) continue;
      if (filters.side !== "all" && s.option_type !== filters.side) continue;
      if (s.oi < filters.minOi) continue;
      if (filters.rangePct !== "all" && spot > 0) {
        if (Math.abs(s.strike / spot - 1) > filters.rangePct / 100) continue;
      }

      if (filters.weightMode === "volume" && !hasVol) {
        // Keep null volume contracts excluded from volume-weighted sums without fabricating zero volume.
        continue;
      }

      const weight = filters.weightMode === "volume" ? (volVal ?? 0) : Math.max(0, s.oi || 0);
      const sign =
        filters.signMode === "gross" ? 1 : s.option_type === "call" ? 1 : -1;

      const perContract1Pct = spot > 0 ? s.gamma * CONTRACT_MULTIPLIER * spot * spot * 0.01 : 0;
      const perContract1Dollar = spot > 0 ? s.gamma * CONTRACT_MULTIPLIER * spot : 0;
      const perContractPnl1Pct =
        spot > 0 ? 0.5 * s.gamma * CONTRACT_MULTIPLIER * (0.01 * spot) * (0.01 * spot) : 0;
      const perContractDollarGamma = selectBasisValue(
        filters.basis,
        perContract1Pct,
        perContract1Dollar,
        perContractPnl1Pct,
      );

      const dg1Pct = sign * perContract1Pct * weight;
      const dg1Dollar = sign * perContract1Dollar * weight;
      const dgPnl1Pct = sign * perContractPnl1Pct * weight;
      const dollarGamma = selectBasisValue(filters.basis, dg1Pct, dg1Dollar, dgPnl1Pct);

      const thetaVal = finiteNum(s.theta) ?? 0;
      const dollarTheta = sign * thetaVal * weight * CONTRACT_MULTIPLIER;

      const vannaVal = finiteNum(s.vanna) ?? 0;
      const perContractDollarVanna =
        spot > 0 ? vannaVal * 0.01 * CONTRACT_MULTIPLIER * spot : 0;
      const dollarVanna =
        filters.signMode === "gross"
          ? Math.abs(perContractDollarVanna) * weight
          : (s.option_type === "call" ? 1 : -1) * perContractDollarVanna * weight;

      const midVal = finiteNum(s.mid_price) ?? 0;
      const gammaPerDollarPremium =
        midVal > 0 && perContract1Pct >= 0
          ? perContract1Pct / (midVal * CONTRACT_MULTIPLIER)
          : null;

      const distPct = spot > 0 ? (s.strike / spot - 1) * 100 : 0;

      rows.push({
        contractSymbol:
          s.contract_symbol || `${data.ticker}_${s.expiry}_${s.option_type[0].toUpperCase()}_${s.strike}`,
        expiry: s.expiry,
        dte: Number.isFinite(s.dte) ? s.dte : 0,
        bucket: bucketKey,
        strike: s.strike,
        optionType: s.option_type,
        oi: s.oi || 0,
        volume: hasVol ? volVal : null,
        midPrice: midVal,
        ivPct: Number.isFinite(s.iv) ? s.iv * 100 : 0,
        delta: Number.isFinite(s.delta) ? s.delta : 0,
        gamma: s.gamma,
        theta: thetaVal,
        vanna: vannaVal,
        perContract1Pct,
        perContract1Dollar,
        perContractPnl1Pct,
        perContractDollarGamma,
        perContractDollarVanna,
        dg1Pct,
        dg1Dollar,
        dgPnl1Pct,
        dollarGamma,
        dollarVanna,
        dollarTheta,
        gammaPerDollarPremium,
        distPct,
      });
    }
  }

  let netDollarGamma = 0;
  let grossDollarGamma = 0;
  let callDollarGamma = 0;
  let putDollarGamma = 0;
  let netDollarGamma1Pct = 0;
  let netDollarGamma1Dollar = 0;
  let netCashGammaPnl1Pct = 0;
  let totalDollarTheta = 0;
  let netDollarVanna = 0;
  let grossDollarVanna = 0;
  let callDollarVanna = 0;
  let putDollarVanna = 0;
  let zeroToOneDteGross = 0;

  const strikeMap = new Map<number, DollarGammaStrikeBin>();
  const expiryMap = new Map<
    string,
    {
      expiry: string;
      dte: number;
      bucket: string;
      call: number;
      put: number;
      net: number;
      gross: number;
      callVanna: number;
      putVanna: number;
      netVanna: number;
      grossVanna: number;
      contractsCount: number;
      strikeAbs: Map<number, number>;
      strikeVannaAbs: Map<number, number>;
    }
  >();

  for (const r of rows) {
    netDollarGamma += r.dollarGamma;
    const absDg = Math.abs(r.dollarGamma);
    grossDollarGamma += absDg;

    if (r.optionType === "call") callDollarGamma += r.dollarGamma;
    else putDollarGamma += r.dollarGamma;

    netDollarVanna += r.dollarVanna;
    const absDv = Math.abs(r.dollarVanna);
    grossDollarVanna += absDv;
    if (r.optionType === "call") callDollarVanna += r.dollarVanna;
    else putDollarVanna += r.dollarVanna;

    netDollarGamma1Pct += r.dg1Pct;
    netDollarGamma1Dollar += r.dg1Dollar;
    netCashGammaPnl1Pct += r.dgPnl1Pct;
    totalDollarTheta += r.dollarTheta;
    if (r.dte <= 1) zeroToOneDteGross += absDg;

    const sBin = strikeMap.get(r.strike) ?? {
      strike: r.strike,
      call: 0,
      put: 0,
      net: 0,
      gross: 0,
      cumulativeNet: 0,
      callVanna: 0,
      putVanna: 0,
      netVanna: 0,
      grossVanna: 0,
      cumulativeNetVanna: 0,
      callOI: 0,
      putOI: 0,
      callVolume: 0,
      putVolume: 0,
      distPct: r.distPct,
    };
    if (r.optionType === "call") {
      sBin.call += r.dollarGamma;
      sBin.callVanna += r.dollarVanna;
      sBin.callOI += r.oi;
      sBin.callVolume += r.volume ?? 0;
    } else {
      sBin.put += r.dollarGamma;
      sBin.putVanna += r.dollarVanna;
      sBin.putOI += r.oi;
      sBin.putVolume += r.volume ?? 0;
    }
    sBin.net += r.dollarGamma;
    sBin.gross += absDg;
    sBin.netVanna += r.dollarVanna;
    sBin.grossVanna += absDv;
    strikeMap.set(r.strike, sBin);

    const eBin = expiryMap.get(r.expiry) ?? {
      expiry: r.expiry,
      dte: r.dte,
      bucket: r.bucket,
      call: 0,
      put: 0,
      net: 0,
      gross: 0,
      callVanna: 0,
      putVanna: 0,
      netVanna: 0,
      grossVanna: 0,
      contractsCount: 0,
      strikeAbs: new Map<number, number>(),
      strikeVannaAbs: new Map<number, number>(),
    };
    if (r.optionType === "call") {
      eBin.call += r.dollarGamma;
      eBin.callVanna += r.dollarVanna;
    } else {
      eBin.put += r.dollarGamma;
      eBin.putVanna += r.dollarVanna;
    }
    eBin.net += r.dollarGamma;
    eBin.gross += absDg;
    eBin.netVanna += r.dollarVanna;
    eBin.grossVanna += absDv;
    eBin.contractsCount += 1;
    eBin.strikeAbs.set(r.strike, (eBin.strikeAbs.get(r.strike) ?? 0) + absDg);
    eBin.strikeVannaAbs.set(r.strike, (eBin.strikeVannaAbs.get(r.strike) ?? 0) + absDv);
    expiryMap.set(r.expiry, eBin);
  }

  const byStrike = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
  let runningNet = 0;
  let runningNetVanna = 0;
  for (const sBin of byStrike) {
    runningNet += sBin.net;
    sBin.cumulativeNet = runningNet;
    runningNetVanna += sBin.netVanna;
    sBin.cumulativeNetVanna = runningNetVanna;
  }

  let peakCallWall: number | null = null;
  let maxCallAbs = 0;
  let peakPutWall: number | null = null;
  let maxPutAbs = 0;
  let peakNetStrike: number | null = null;
  let maxNetAbs = 0;

  let peakVannaCallWall: number | null = null;
  let maxVannaCallAbs = 0;
  let peakVannaPutWall: number | null = null;
  let maxVannaPutAbs = 0;
  let peakNetVannaStrike: number | null = null;
  let maxNetVannaAbs = 0;

  for (const sBin of byStrike) {
    if (Math.abs(sBin.call) > maxCallAbs) {
      maxCallAbs = Math.abs(sBin.call);
      peakCallWall = sBin.strike;
    }
    if (Math.abs(sBin.put) > maxPutAbs) {
      maxPutAbs = Math.abs(sBin.put);
      peakPutWall = sBin.strike;
    }
    if (Math.abs(sBin.net) > maxNetAbs) {
      maxNetAbs = Math.abs(sBin.net);
      peakNetStrike = sBin.strike;
    }
    if (Math.abs(sBin.callVanna) > maxVannaCallAbs) {
      maxVannaCallAbs = Math.abs(sBin.callVanna);
      peakVannaCallWall = sBin.strike;
    }
    if (Math.abs(sBin.putVanna) > maxVannaPutAbs) {
      maxVannaPutAbs = Math.abs(sBin.putVanna);
      peakVannaPutWall = sBin.strike;
    }
    if (Math.abs(sBin.netVanna) > maxNetVannaAbs) {
      maxNetVannaAbs = Math.abs(sBin.netVanna);
      peakNetVannaStrike = sBin.strike;
    }
  }

  const sortedStrikeGross = [...byStrike].sort((a, b) => b.gross - a.gross);
  const top5Gross = sortedStrikeGross.slice(0, 5).reduce((sum, s) => sum + s.gross, 0);
  const top5ConcentrationPct = grossDollarGamma > 0 ? (top5Gross / grossDollarGamma) * 100 : 0;
  const zeroToOneDteSharePct = grossDollarGamma > 0 ? (zeroToOneDteGross / grossDollarGamma) * 100 : 0;

  const gammaFlipStrike =
    filters.signMode === "dealer"
      ? findNearestZeroCrossing(byStrike, (b) => b.net, spot, data.gamma_flip)
      : null;

  const vannaFlipStrike =
    filters.signMode === "dealer"
      ? findNearestZeroCrossing(byStrike, (b) => b.netVanna, spot, null)
      : null;

  const byExpiry: DollarGammaExpiryBin[] = Array.from(expiryMap.values())
    .sort((a, b) => a.expiry.localeCompare(b.expiry))
    .map((e) => {
      let topStrike: number | null = null;
      let topAbs = 0;
      e.strikeAbs.forEach((val, strike) => {
        if (val > topAbs) {
          topAbs = val;
          topStrike = strike;
        }
      });
      let topVannaStrike: number | null = null;
      let topVannaAbs = 0;
      e.strikeVannaAbs.forEach((val, strike) => {
        if (val > topVannaAbs) {
          topVannaAbs = val;
          topVannaStrike = strike;
        }
      });
      return {
        expiry: e.expiry,
        label: expiryLabel(e.expiry),
        dte: e.dte,
        bucket: e.bucket,
        call: e.call,
        put: e.put,
        net: e.net,
        gross: e.gross,
        shareOfGrossPct: grossDollarGamma > 0 ? (e.gross / grossDollarGamma) * 100 : 0,
        callVanna: e.callVanna,
        putVanna: e.putVanna,
        netVanna: e.netVanna,
        grossVanna: e.grossVanna,
        contractsCount: e.contractsCount,
        topStrike,
        topVannaStrike,
      };
    });

  const callPutRatio =
    Math.abs(putDollarGamma) > 1e-6 ? Math.abs(callDollarGamma) / Math.abs(putDollarGamma) : null;

  const gammaThetaRatio =
    Math.abs(totalDollarTheta) > 1e-6
      ? Math.abs(netCashGammaPnl1Pct) / Math.abs(totalDollarTheta)
      : null;

  const scenarios = SCENARIO_MOVES_PCT.map((movePct) =>
    computeSpotMoveImpact(spot, netDollarGamma1Pct, netCashGammaPnl1Pct, movePct),
  );
  const vannaScenarios = VANNA_IV_SHOCK_PTS.map((ivShockPts) =>
    computeVannaIvShockImpact(netDollarVanna, ivShockPts),
  );
  const vannaHedgeFlowDrop1Vol = computeVannaIvShockImpact(netDollarVanna, -1).dealerHedgeFlowUsd;

  return {
    spot,
    basis: filters.basis,
    signMode: filters.signMode,
    weightMode: filters.weightMode,
    netDollarGamma,
    grossDollarGamma,
    callDollarGamma,
    putDollarGamma,
    callPutRatio,
    netDollarGamma1Pct,
    netDollarGamma1Dollar,
    netCashGammaPnl1Pct,
    totalDollarTheta,
    gammaThetaRatio,
    netDollarVanna,
    grossDollarVanna,
    callDollarVanna,
    putDollarVanna,
    peakVannaCallWall,
    peakVannaPutWall,
    peakNetVannaStrike,
    vannaFlipStrike,
    vannaHedgeFlowDrop1Vol,
    peakCallWall,
    peakPutWall,
    peakNetStrike,
    gammaFlipStrike,
    top5ConcentrationPct,
    zeroToOneDteSharePct,
    availableExpiries: Array.from(expiriesSet).sort(),
    totalEligibleContracts,
    filteredContractsCount: rows.length,
    contractsWithVolume,
    byStrike,
    byExpiry,
    scenarios,
    vannaScenarios,
    contracts: rows,
  };
}

export function sortDollarGammaContracts(
  rows: DollarGammaContractRow[],
  sortKey: DollarGammaSortKey,
): DollarGammaContractRow[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    switch (sortKey) {
      case "perContractDollarGamma":
        return Math.abs(b.perContractDollarGamma) - Math.abs(a.perContractDollarGamma);
      case "gammaPerDollarPremium":
        return (b.gammaPerDollarPremium ?? -1) - (a.gammaPerDollarPremium ?? -1);
      case "absDollarVanna":
        return Math.abs(b.dollarVanna) - Math.abs(a.dollarVanna);
      case "perContractDollarVanna":
        return Math.abs(b.perContractDollarVanna) - Math.abs(a.perContractDollarVanna);
      case "oi":
        return b.oi - a.oi;
      case "volume":
        return (b.volume ?? -1) - (a.volume ?? -1);
      case "strike":
        return a.strike - b.strike || a.expiry.localeCompare(b.expiry);
      case "absDollarGamma":
      default:
        return Math.abs(b.dollarGamma) - Math.abs(a.dollarGamma);
    }
  });
  return copy;
}

export function dollarGammaCsv(data: GreeksSnapshot, rows: DollarGammaContractRow[]): string {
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
    "volume",
    "mid_price",
    "iv_pct",
    "gamma",
    "per_contract_dollar_gamma_1pct",
    "per_contract_dollar_gamma_1dollar",
    "dollar_gamma_1pct",
    "dollar_gamma_1dollar",
    "cash_gamma_pnl_1pct",
    "gamma_per_dollar_premium",
    "dollar_theta",
    "vanna",
    "per_contract_dollar_vanna_1v",
    "dollar_vanna_1v",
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
        r.volume,
        r.midPrice,
        Number(r.ivPct.toFixed(4)),
        r.gamma,
        Number(r.perContract1Pct.toFixed(4)),
        Number(r.perContract1Dollar.toFixed(4)),
        Number(r.dg1Pct.toFixed(2)),
        Number(r.dg1Dollar.toFixed(2)),
        Number(r.dgPnl1Pct.toFixed(2)),
        r.gammaPerDollarPremium !== null ? Number(r.gammaPerDollarPremium.toFixed(4)) : null,
        Number(r.dollarTheta.toFixed(2)),
        r.vanna,
        Number(r.perContractDollarVanna.toFixed(4)),
        Number(r.dollarVanna.toFixed(2)),
      ]
        .map(cell)
        .join(","),
    ),
  ].join("\r\n");
}
