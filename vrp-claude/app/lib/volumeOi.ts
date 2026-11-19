import type { GreeksSnapshot } from "./greeks";
import { expiryWeekday } from "./optionExpiries";

export type VolumeSideFilter = "all" | "call" | "put";
export type VolumeSortKey = "volOiRatio" | "volume" | "oi" | "notionalProxy";

export interface VolumeFilterOptions {
  expiry: string;
  rangePct: number | "all";
  side: VolumeSideFilter;
  minVolume: number;
  minVolOi: number;
  hotThreshold?: number;
}

export interface ContractVolOiRow {
  contractSymbol: string;
  expiry: string;
  dte: number;
  bucket: string;
  strike: number;
  optionType: "call" | "put";
  volume: number;
  oi: number;
  volOiRatio: number | null;
  notionalProxy: number;
  ivPct: number;
  delta: number;
  midPrice: number;
  oiDate: string | null;
  distPct: number;
}

export interface StrikeVolOiBin {
  strike: number;
  callVolume: number;
  putVolume: number;
  totalVolume: number;
  callOI: number;
  putOI: number;
  totalOI: number;
  callVolOiRatio: number | null;
  putVolOiRatio: number | null;
  volOiRatio: number | null;
  notionalProxy: number;
}

export interface ExpiryVolOiSummary {
  expiry: string;
  label: string;
  dte: number;
  bucket: string;
  totalContracts: number;
  contractsWithVolume: number;
  callVolume: number;
  putVolume: number;
  totalVolume: number;
  callOI: number;
  putOI: number;
  totalOI: number;
  callVolOiRatio: number | null;
  putVolOiRatio: number | null;
  volOiRatio: number | null;
  pcVolumeRatio: number | null;
  notionalProxy: number;
}

export interface VolumeOiReport {
  hasAlpacaSource: boolean;
  providerLabel: string;
  volumeDate: string | null;
  oiDates: string[];
  totalEligibleContracts: number;
  contractsWithVolume: number;
  missingVolumeCount: number;
  contractsWithRatio: number;
  hotContractsCount: number;
  totalCallVolume: number;
  totalPutVolume: number;
  totalVolume: number;
  totalCallOI: number;
  totalPutOI: number;
  totalOI: number;
  overallVolOi: number | null;
  callVolOi: number | null;
  putVolOi: number | null;
  pcVolumeRatio: number | null;
  totalNotionalProxy: number;
  topRatioContract: ContractVolOiRow | null;
  topVolumeStrike: StrikeVolOiBin | null;
  topRatioStrike: StrikeVolOiBin | null;
  availableExpiries: string[];
  byStrike: StrikeVolOiBin[];
  byExpiry: ExpiryVolOiSummary[];
  contracts: ContractVolOiRow[];
}

function finiteNonNeg(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Aggregates Alpaca option contract volume, dated open interest, and Vol/OI turnover ratios
 * from a live or historical GreeksSnapshot without treating missing volume coverage as zero.
 */
export function buildVolumeOiReport(
  data: GreeksSnapshot,
  filters: VolumeFilterOptions,
): VolumeOiReport {
  const spot = Number.isFinite(data.spot) && data.spot > 0 ? data.spot : 0;
  const hotThreshold = filters.hotThreshold ?? 1.5;
  const provider = data.provenance?.provider ?? "";
  const feed = data.provenance?.feed ?? "";
  const hasAlpacaSource = data.data_source === "live" && provider === "alpaca";
  const providerLabel = hasAlpacaSource
    ? `Alpaca · ${feed || "options"}`
    : data.data_source === "mixed"
      ? "Mixed provider + synthetic"
      : "Synthetic / non-Alpaca snapshot";

  const expirySet = new Set<string>();
  let totalEligibleContracts = 0;
  let contractsWithVolume = 0;
  let missingVolumeCount = 0;
  let contractsWithRatio = 0;
  let hotContractsCount = 0;

  let totalCallVolume = 0;
  let totalPutVolume = 0;
  let totalCallOI = 0;
  let totalPutOI = 0;
  let totalNotionalProxy = 0;

  const strikeMap = new Map<number, StrikeVolOiBin>();
  const expiryMap = new Map<string, ExpiryVolOiSummary>();
  const contracts: ContractVolOiRow[] = [];

  for (const [bucketKey, bucket] of Object.entries(data.by_expiry || {})) {
    for (const strikeRow of bucket.strikes || []) {
      const optionType = strikeRow.option_type === "put" ? "put" : "call";
      if (strikeRow.expiry) expirySet.add(strikeRow.expiry);

      if (filters.expiry !== "all" && strikeRow.expiry !== filters.expiry) continue;
      if (filters.side !== "all" && optionType !== filters.side) continue;
      if (
        filters.rangePct !== "all" &&
        spot > 0 &&
        Math.abs(strikeRow.strike / spot - 1) * 100 > filters.rangePct
      ) {
        continue;
      }

      totalEligibleContracts += 1;

      const expiryKey = strikeRow.expiry || `${bucket.dte_bucket}DTE`;
      let expBin = expiryMap.get(expiryKey);
      if (!expBin) {
        const wd = expiryWeekday(expiryKey);
        expBin = {
          expiry: expiryKey,
          label: wd ? `${expiryKey} (${wd.slice(0, 3)})` : expiryKey,
          dte: strikeRow.dte,
          bucket: bucketKey,
          totalContracts: 0,
          contractsWithVolume: 0,
          callVolume: 0,
          putVolume: 0,
          totalVolume: 0,
          callOI: 0,
          putOI: 0,
          totalOI: 0,
          callVolOiRatio: null,
          putVolOiRatio: null,
          volOiRatio: null,
          pcVolumeRatio: null,
          notionalProxy: 0,
        };
        expiryMap.set(expiryKey, expBin);
      }
      expBin.totalContracts += 1;

      const vol = finiteNonNeg(strikeRow.volume);
      if (vol === null) {
        missingVolumeCount += 1;
        continue;
      }

      contractsWithVolume += 1;
      const oi = finiteNonNeg(strikeRow.oi) ?? 0;
      const volOiRatio = oi > 0 ? vol / oi : null;

      if (vol < filters.minVolume) continue;
      if (filters.minVolOi > 0 && (volOiRatio === null || volOiRatio < filters.minVolOi)) {
        continue;
      }

      if (volOiRatio !== null) {
        contractsWithRatio += 1;
        if (volOiRatio >= hotThreshold) hotContractsCount += 1;
      }

      const midPrice =
        typeof strikeRow.mid_price === "number" &&
        Number.isFinite(strikeRow.mid_price) &&
        strikeRow.mid_price > 0
          ? strikeRow.mid_price
          : 0;
      const notionalProxy = vol * 100 * midPrice;
      const distPct = spot > 0 ? (strikeRow.strike / spot - 1) * 100 : 0;

      totalNotionalProxy += notionalProxy;
      if (optionType === "call") {
        totalCallVolume += vol;
        totalCallOI += oi;
      } else {
        totalPutVolume += vol;
        totalPutOI += oi;
      }

      expBin.contractsWithVolume += 1;
      expBin.notionalProxy += notionalProxy;
      expBin.totalVolume += vol;
      expBin.totalOI += oi;
      if (optionType === "call") {
        expBin.callVolume += vol;
        expBin.callOI += oi;
      } else {
        expBin.putVolume += vol;
        expBin.putOI += oi;
      }

      let sBin = strikeMap.get(strikeRow.strike);
      if (!sBin) {
        sBin = {
          strike: strikeRow.strike,
          callVolume: 0,
          putVolume: 0,
          totalVolume: 0,
          callOI: 0,
          putOI: 0,
          totalOI: 0,
          callVolOiRatio: null,
          putVolOiRatio: null,
          volOiRatio: null,
          notionalProxy: 0,
        };
        strikeMap.set(strikeRow.strike, sBin);
      }
      sBin.totalVolume += vol;
      sBin.totalOI += oi;
      sBin.notionalProxy += notionalProxy;
      if (optionType === "call") {
        sBin.callVolume += vol;
        sBin.callOI += oi;
      } else {
        sBin.putVolume += vol;
        sBin.putOI += oi;
      }

      contracts.push({
        contractSymbol:
          strikeRow.contract_symbol ||
          `${data.ticker}-${expiryKey}-${optionType[0].toUpperCase()}-${strikeRow.strike}`,
        expiry: expiryKey,
        dte: strikeRow.dte,
        bucket: bucketKey,
        strike: strikeRow.strike,
        optionType,
        volume: vol,
        oi,
        volOiRatio,
        notionalProxy,
        ivPct: Number.isFinite(strikeRow.iv) ? strikeRow.iv * 100 : 0,
        delta: Number.isFinite(strikeRow.delta) ? strikeRow.delta : 0,
        midPrice,
        oiDate: strikeRow.oi_date ?? null,
        distPct,
      });
    }
  }

  const byStrike = Array.from(strikeMap.values())
    .map((b) => ({
      ...b,
      callVolOiRatio: b.callOI > 0 ? b.callVolume / b.callOI : null,
      putVolOiRatio: b.putOI > 0 ? b.putVolume / b.putOI : null,
      volOiRatio: b.totalOI > 0 ? b.totalVolume / b.totalOI : null,
    }))
    .sort((a, b) => a.strike - b.strike);

  const byExpiry = Array.from(expiryMap.values())
    .map((b) => ({
      ...b,
      callVolOiRatio: b.callOI > 0 ? b.callVolume / b.callOI : null,
      putVolOiRatio: b.putOI > 0 ? b.putVolume / b.putOI : null,
      volOiRatio: b.totalOI > 0 ? b.totalVolume / b.totalOI : null,
      pcVolumeRatio: b.callVolume > 0 ? b.putVolume / b.callVolume : null,
    }))
    .sort((a, b) => a.expiry.localeCompare(b.expiry) || a.dte - b.dte);

  contracts.sort((a, b) => {
    const ar = a.volOiRatio ?? -1;
    const br = b.volOiRatio ?? -1;
    if (br !== ar) return br - ar;
    return b.volume - a.volume || a.strike - b.strike;
  });

  const totalVolume = totalCallVolume + totalPutVolume;
  const totalOI = totalCallOI + totalPutOI;
  const topRatioContract =
    contracts.find((c) => c.volOiRatio !== null) ?? contracts[0] ?? null;
  const topVolumeStrike =
    byStrike.reduce<StrikeVolOiBin | null>(
      (best, cur) => (!best || cur.totalVolume > best.totalVolume ? cur : best),
      null,
    );
  const topRatioStrike =
    byStrike
      .filter((b) => b.volOiRatio !== null && b.totalVolume > 0)
      .reduce<StrikeVolOiBin | null>(
        (best, cur) => (!best || (cur.volOiRatio ?? -1) > (best.volOiRatio ?? -1) ? cur : best),
        null,
      );

  return {
    hasAlpacaSource,
    providerLabel,
    volumeDate: data.provenance?.volume_date ?? null,
    oiDates: data.provenance?.oi_dates ?? [],
    totalEligibleContracts,
    contractsWithVolume,
    missingVolumeCount,
    contractsWithRatio,
    hotContractsCount,
    totalCallVolume,
    totalPutVolume,
    totalVolume,
    totalCallOI,
    totalPutOI,
    totalOI,
    overallVolOi: totalOI > 0 ? totalVolume / totalOI : null,
    callVolOi: totalCallOI > 0 ? totalCallVolume / totalCallOI : null,
    putVolOi: totalPutOI > 0 ? totalPutVolume / totalPutOI : null,
    pcVolumeRatio: totalCallVolume > 0 ? totalPutVolume / totalCallVolume : null,
    totalNotionalProxy,
    topRatioContract,
    topVolumeStrike,
    topRatioStrike,
    availableExpiries: Array.from(expirySet).sort(),
    byStrike,
    byExpiry,
    contracts,
  };
}

/**
 * Sorts Vol/OI contract rows by the chosen metric without mutating the source array.
 */
export function sortVolOiContracts(
  rows: ContractVolOiRow[],
  sortKey: VolumeSortKey,
): ContractVolOiRow[] {
  return [...rows].sort((a, b) => {
    if (sortKey === "volume") {
      return b.volume - a.volume || (b.volOiRatio ?? -1) - (a.volOiRatio ?? -1);
    }
    if (sortKey === "oi") {
      return b.oi - a.oi || b.volume - a.volume;
    }
    if (sortKey === "notionalProxy") {
      return b.notionalProxy - a.notionalProxy || b.volume - a.volume;
    }
    const ar = a.volOiRatio ?? -1;
    const br = b.volOiRatio ?? -1;
    return br - ar || b.volume - a.volume;
  });
}

function csvCell(value: string | number | null): string {
  const s = value === null ? "" : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/**
 * Serializes filtered contract Vol/OI rows into RFC-4180 CSV.
 */
export function volumeOiCsv(rows: ContractVolOiRow[]): string {
  const header = [
    "contract_symbol",
    "expiry",
    "dte",
    "option_type",
    "strike",
    "dist_pct",
    "volume",
    "oi",
    "oi_date",
    "vol_oi_ratio",
    "iv_pct",
    "delta",
    "mid_price",
    "notional_proxy",
  ].join(",");

  const body = rows.map((r) =>
    [
      r.contractSymbol,
      r.expiry,
      r.dte,
      r.optionType.toUpperCase(),
      r.strike,
      r.distPct.toFixed(2),
      r.volume,
      r.oi,
      r.oiDate ?? "",
      r.volOiRatio !== null ? r.volOiRatio.toFixed(4) : "",
      r.ivPct.toFixed(2),
      r.delta.toFixed(4),
      r.midPrice.toFixed(4),
      r.notionalProxy.toFixed(2),
    ]
      .map(csvCell)
      .join(","),
  );

  return [header, ...body].join("\n");
}

