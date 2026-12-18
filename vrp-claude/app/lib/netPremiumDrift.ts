import type { GreeksSnapshot } from "./greeks";
import { expiryLabel } from "./optionExpiries";

export type PremiumSideFilter = "all" | "call" | "put";
export type PremiumSortKey =
  | "grossPremium"
  | "deltaAdjPremium"
  | "volOiRatio"
  | "volume"
  | "strike";
export type DriftViewMode = "directional_drift" | "raw_call_put";

export type PremiumRegime =
  | "STRONG_CALL_FLOW"
  | "CALL_LEANING"
  | "BALANCED_TWO_WAY"
  | "PUT_LEANING"
  | "STRONG_PUT_FLOW"
  | "UNAVAILABLE";

export interface NetPremiumFilters {
  expiry: string;
  rangePct: number | "all";
  side: PremiumSideFilter;
  minVolOi: number;
  minPremiumUsd: number;
}

export interface NetPremiumContractRow {
  contractSymbol: string;
  expiry: string;
  dte: number;
  bucket: string;
  strike: number;
  optionType: "call" | "put";
  volume: number;
  oi: number;
  volOiRatio: number | null;
  midPrice: number;
  ivPct: number;
  delta: number;
  grossPremium: number;
  deltaAdjPremium: number;
  isOpeningFlow: boolean;
  distPct: number;
}

export interface NetPremiumStrikeBin {
  strike: number;
  callPremium: number;
  putPremium: number;
  putPremiumAbs: number;
  netPremium: number;
  cumulativeNetPremium: number;
  deltaAdjNetPremium: number;
  callVol: number;
  putVol: number;
  distPct: number;
}

export interface NetPremiumExpiryBin {
  expiry: string;
  label: string;
  dte: number;
  bucket: string;
  callPremium: number;
  putPremium: number;
  netPremium: number;
  deltaAdjNetPremium: number;
  callVol: number;
  putVol: number;
  openingSharePct: number;
  contractsCount: number;
}

export interface NetPremiumReport {
  ticker: string;
  spot: number;
  hasVolumeData: boolean;
  totalEligibleContracts: number;
  contractsWithVolume: number;
  callPremiumUsd: number;
  putPremiumUsd: number;
  netPremiumUsd: number;
  callDeltaAdjUsd: number;
  putDeltaAdjUsd: number;
  netDeltaAdjUsd: number;
  callVolume: number;
  putVolume: number;
  pcPremiumRatio: number | null;
  openingFlowUsd: number;
  openingFlowSharePct: number;
  peakCallPremiumStrike: number | null;
  peakPutPremiumStrike: number | null;
  regime: PremiumRegime;
  regimeLabel: string;
  structureNote: string;
  availableExpiries: string[];
  byStrike: NetPremiumStrikeBin[];
  byExpiry: NetPremiumExpiryBin[];
  contracts: NetPremiumContractRow[];
}

export interface IntradayDriftPoint {
  timestamp: string;
  time_label: string;
  spot: number | null;
  bar_call_premium: number;
  bar_put_premium: number;
  bar_volume: number;
  net_call_drift: number;
  net_put_drift: number;
  net_directional_drift: number;
  raw_call_put_drift: number;
}

export interface IntradayDriftResponse {
  ticker: string;
  available: boolean;
  timeframe: "5Min" | "15Min";
  expiry: string;
  session_date: string | null;
  tracked_calls: number;
  tracked_puts: number;
  coverage_pct: number;
  series: IntradayDriftPoint[];
  reason?: string | null;
  basis_note?: string;
}

const CONTRACT_MULTIPLIER = 100;

function finiteNonNeg(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function classifyPremiumRegime(
  callPrem: number,
  putPrem: number,
  netDeltaAdj: number,
): { regime: PremiumRegime; label: string; note: string } {
  const total = callPrem + putPrem;
  if (!(total > 0)) {
    return {
      regime: "UNAVAILABLE",
      label: "Volume Premium Unavailable",
      note: "Belum ada volume opsi valid pada filter/snapshot ini untuk menghitung Net Premium Drift.",
    };
  }

  const ratio = putPrem > 0 ? callPrem / putPrem : Infinity;
  const invRatio = callPrem > 0 ? putPrem / callPrem : Infinity;

  if (ratio >= 1.35 && netDeltaAdj > 0) {
    return {
      regime: "STRONG_CALL_FLOW",
      label: "Strong Call Flow · Bullish Skew",
      note: "Belanja premi Call mendominasi signifikan (termasuk bobot Delta); aliran uang mengarah ke eksposur naik.",
    };
  }
  if (ratio >= 1.1 || netDeltaAdj > total * 0.05) {
    return {
      regime: "CALL_LEANING",
      label: "Call-Leaning Flow",
      note: "Aliran premi Call unggul tipis di atas Put — minat beli upside lebih aktif.",
    };
  }
  if (invRatio >= 1.35 && netDeltaAdj < 0) {
    return {
      regime: "STRONG_PUT_FLOW",
      label: "Strong Put Flow · Defensive Hedging",
      note: "Belanja premi Put mendominasi berat — pasar sedang membayar proteksi turun atau bertaruh bearish.",
    };
  }
  if (invRatio >= 1.1 || netDeltaAdj < -total * 0.05) {
    return {
      regime: "PUT_LEANING",
      label: "Put-Leaning Flow",
      note: "Aliran premi Put lebih besar dibanding Call — ada bias proteksi / hedging downside.",
    };
  }
  return {
    regime: "BALANCED_TWO_WAY",
    label: "Balanced Two-Way Flow",
    note: "Belanja premi Call dan Put relatif seimbang (two-way positioning / strangle atau spread).",
  };
}

export function buildNetPremiumReport(
  data: GreeksSnapshot,
  filters: NetPremiumFilters,
): NetPremiumReport {
  const spot = Number.isFinite(data.spot) && data.spot > 0 ? data.spot : 0;
  const seen = new Set<string>();
  const expiriesSet = new Set<string>();

  let totalEligibleContracts = 0;
  let contractsWithVolume = 0;
  const rows: NetPremiumContractRow[] = [];

  for (const [bucketKey, bucketObj] of Object.entries(data.by_expiry || {})) {
    for (const s of bucketObj?.strikes || []) {
      if (!Number.isFinite(s.strike) || s.strike <= 0) continue;
      if (s.option_type !== "call" && s.option_type !== "put") continue;

      const dedupeKey = `${s.expiry}:${s.option_type}:${s.strike}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      totalEligibleContracts += 1;
      expiriesSet.add(s.expiry);

      const volVal = finiteNonNeg(s.volume);
      const midVal = finiteNonNeg(s.mid_price);
      if (volVal !== null && volVal > 0 && midVal !== null && midVal > 0) {
        contractsWithVolume += 1;
      }

      if (filters.expiry !== "all" && s.expiry !== filters.expiry) continue;
      if (filters.side !== "all" && s.option_type !== filters.side) continue;
      if (filters.rangePct !== "all" && spot > 0) {
        if (Math.abs(s.strike / spot - 1) > filters.rangePct / 100) continue;
      }
      if (volVal === null || volVal <= 0 || midVal === null || midVal <= 0) continue;

      const oi = Math.max(0, Number.isFinite(s.oi) ? s.oi : 0);
      const volOiRatio = oi > 0 ? volVal / oi : null;
      if (filters.minVolOi > 0 && (volOiRatio === null || volOiRatio < filters.minVolOi)) {
        continue;
      }

      const grossPremium = volVal * midVal * CONTRACT_MULTIPLIER;
      if (grossPremium < filters.minPremiumUsd) continue;

      const deltaVal = Number.isFinite(s.delta) ? s.delta : 0;
      const absDelta = Math.min(1, Math.abs(deltaVal));
      const deltaAdjPremium = grossPremium * absDelta;
      const isOpeningFlow = oi > 0 ? volVal > oi : true;
      const distPct = spot > 0 ? (s.strike / spot - 1) * 100 : 0;

      rows.push({
        contractSymbol:
          s.contract_symbol ||
          `${data.ticker}_${s.expiry}_${s.option_type[0].toUpperCase()}_${s.strike}`,
        expiry: s.expiry,
        dte: Number.isFinite(s.dte) ? s.dte : 0,
        bucket: bucketKey,
        strike: s.strike,
        optionType: s.option_type,
        volume: volVal,
        oi,
        volOiRatio,
        midPrice: midVal,
        ivPct: Number.isFinite(s.iv) ? s.iv * 100 : 0,
        delta: deltaVal,
        grossPremium,
        deltaAdjPremium,
        isOpeningFlow,
        distPct,
      });
    }
  }

  let callPremiumUsd = 0;
  let putPremiumUsd = 0;
  let callDeltaAdjUsd = 0;
  let putDeltaAdjUsd = 0;
  let callVolume = 0;
  let putVolume = 0;
  let openingFlowUsd = 0;

  const strikeMap = new Map<number, NetPremiumStrikeBin>();
  const expiryMap = new Map<
    string,
    NetPremiumExpiryBin & { openingUsd: number }
  >();

  for (const r of rows) {
    if (r.isOpeningFlow) openingFlowUsd += r.grossPremium;

    const sBin = strikeMap.get(r.strike) ?? {
      strike: r.strike,
      callPremium: 0,
      putPremium: 0,
      putPremiumAbs: 0,
      netPremium: 0,
      cumulativeNetPremium: 0,
      deltaAdjNetPremium: 0,
      callVol: 0,
      putVol: 0,
      distPct: r.distPct,
    };

    const eBin = expiryMap.get(r.expiry) ?? {
      expiry: r.expiry,
      label: expiryLabel(r.expiry),
      dte: r.dte,
      bucket: r.bucket,
      callPremium: 0,
      putPremium: 0,
      netPremium: 0,
      deltaAdjNetPremium: 0,
      callVol: 0,
      putVol: 0,
      openingSharePct: 0,
      contractsCount: 0,
      openingUsd: 0,
    };

    if (r.optionType === "call") {
      callPremiumUsd += r.grossPremium;
      callDeltaAdjUsd += r.deltaAdjPremium;
      callVolume += r.volume;

      sBin.callPremium += r.grossPremium;
      sBin.netPremium += r.grossPremium;
      sBin.deltaAdjNetPremium += r.deltaAdjPremium;
      sBin.callVol += r.volume;

      eBin.callPremium += r.grossPremium;
      eBin.netPremium += r.grossPremium;
      eBin.deltaAdjNetPremium += r.deltaAdjPremium;
      eBin.callVol += r.volume;
    } else {
      putPremiumUsd += r.grossPremium;
      putDeltaAdjUsd += r.deltaAdjPremium;
      putVolume += r.volume;

      sBin.putPremium -= r.grossPremium;
      sBin.putPremiumAbs += r.grossPremium;
      sBin.netPremium -= r.grossPremium;
      sBin.deltaAdjNetPremium -= r.deltaAdjPremium;
      sBin.putVol += r.volume;

      eBin.putPremium += r.grossPremium;
      eBin.netPremium -= r.grossPremium;
      eBin.deltaAdjNetPremium -= r.deltaAdjPremium;
      eBin.putVol += r.volume;
    }

    if (r.isOpeningFlow) eBin.openingUsd += r.grossPremium;
    eBin.contractsCount += 1;

    strikeMap.set(r.strike, sBin);
    expiryMap.set(r.expiry, eBin);
  }

  const byStrike = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
  let runningNet = 0;
  let peakCallPremiumStrike: number | null = null;
  let maxCallPrem = 0;
  let peakPutPremiumStrike: number | null = null;
  let maxPutPrem = 0;

  for (const sBin of byStrike) {
    runningNet += sBin.netPremium;
    sBin.cumulativeNetPremium = runningNet;
    if (sBin.callPremium > maxCallPrem) {
      maxCallPrem = sBin.callPremium;
      peakCallPremiumStrike = sBin.strike;
    }
    if (sBin.putPremiumAbs > maxPutPrem) {
      maxPutPrem = sBin.putPremiumAbs;
      peakPutPremiumStrike = sBin.strike;
    }
  }

  const byExpiry: NetPremiumExpiryBin[] = Array.from(expiryMap.values())
    .sort((a, b) => a.expiry.localeCompare(b.expiry))
    .map(({ openingUsd, ...rest }) => {
      const totalExpPrem = rest.callPremium + rest.putPremium;
      return {
        ...rest,
        openingSharePct: totalExpPrem > 0 ? (openingUsd / totalExpPrem) * 100 : 0,
      };
    });

  const netPremiumUsd = callPremiumUsd - putPremiumUsd;
  const netDeltaAdjUsd = callDeltaAdjUsd - putDeltaAdjUsd;
  const totalPrem = callPremiumUsd + putPremiumUsd;
  const pcPremiumRatio = callPremiumUsd > 0 ? putPremiumUsd / callPremiumUsd : null;
  const openingFlowSharePct = totalPrem > 0 ? (openingFlowUsd / totalPrem) * 100 : 0;

  const { regime, label: regimeLabel, note: structureNote } = classifyPremiumRegime(
    callPremiumUsd,
    putPremiumUsd,
    netDeltaAdjUsd,
  );

  return {
    ticker: data.ticker,
    spot,
    hasVolumeData: contractsWithVolume > 0,
    totalEligibleContracts,
    contractsWithVolume,
    callPremiumUsd,
    putPremiumUsd,
    netPremiumUsd,
    callDeltaAdjUsd,
    putDeltaAdjUsd,
    netDeltaAdjUsd,
    callVolume,
    putVolume,
    pcPremiumRatio,
    openingFlowUsd,
    openingFlowSharePct,
    peakCallPremiumStrike,
    peakPutPremiumStrike,
    regime,
    regimeLabel,
    structureNote,
    availableExpiries: Array.from(expiriesSet).sort(),
    byStrike,
    byExpiry,
    contracts: rows,
  };
}

export function sortNetPremiumContracts(
  rows: NetPremiumContractRow[],
  sortKey: PremiumSortKey,
): NetPremiumContractRow[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    switch (sortKey) {
      case "deltaAdjPremium":
        return b.deltaAdjPremium - a.deltaAdjPremium;
      case "volOiRatio":
        return (b.volOiRatio ?? -1) - (a.volOiRatio ?? -1);
      case "volume":
        return b.volume - a.volume;
      case "strike":
        return a.strike - b.strike || a.expiry.localeCompare(b.expiry);
      case "grossPremium":
      default:
        return b.grossPremium - a.grossPremium;
    }
  });
  return copy;
}

export async function loadIntradayNetPremiumDrift(
  params: { ticker: string; timeframe: "5Min" | "15Min"; expiry: string; refresh?: boolean },
  signal?: AbortSignal,
): Promise<IntradayDriftResponse> {
  const qs = new URLSearchParams({
    ticker: params.ticker,
    timeframe: params.timeframe,
    expiry: params.expiry,
    refresh: params.refresh ? "true" : "false",
  });
  const res = await fetch(`/api/greeks/net-premium-drift?${qs.toString()}`, {
    signal,
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (typeof errBody?.detail === "string") detail = errBody.detail;
      else if (typeof errBody?.error === "string") detail = errBody.error;
    } catch {
      // ignore non-json
    }
    throw new Error(detail);
  }
  return res.json();
}

export function netPremiumDriftCsv(
  data: GreeksSnapshot,
  rows: NetPremiumContractRow[],
): string {
  const columns = [
    "ticker",
    "snapshot",
    "spot",
    "contract_symbol",
    "expiry",
    "dte",
    "type",
    "strike",
    "volume",
    "oi",
    "vol_oi_ratio",
    "mid_price",
    "iv_pct",
    "delta",
    "gross_premium_usd",
    "delta_adjusted_premium_usd",
    "opening_flow",
  ];
  const cell = (value: string | number | boolean | null) => {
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
        r.volume,
        r.oi,
        r.volOiRatio !== null ? Number(r.volOiRatio.toFixed(3)) : null,
        r.midPrice,
        Number(r.ivPct.toFixed(2)),
        Number(r.delta.toFixed(4)),
        Number(r.grossPremium.toFixed(2)),
        Number(r.deltaAdjPremium.toFixed(2)),
        r.isOpeningFlow ? "YES" : "NO",
      ]
        .map(cell)
        .join(","),
    ),
  ].join("\r\n");
}
