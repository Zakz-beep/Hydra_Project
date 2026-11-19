import { hyperInfo } from "../chart-studio/hyperliquidInfo";

export type Hip3AssetCategory =
  | "us_stock"
  | "global_stock"
  | "etf_index"
  | "pre_ipo"
  | "macro_non_stock";

export interface RawPerpAssetMeta {
  name: string;
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated?: boolean;
  isDelisted?: boolean;
}

export interface RawPerpDexMeta {
  collateralToken: number;
  universe: RawPerpAssetMeta[];
}

export interface RawPerpDexInfo {
  name: string;
  fullName?: string;
}

export interface RawSpotMeta {
  tokens: { index: number; name: string }[];
}

export interface RawAssetCtx {
  funding?: string | number | null;
  openInterest?: string | number | null;
  prevDayPx?: string | number | null;
  dayNtlVlm?: string | number | null;
  dayBaseVlm?: string | number | null;
  premium?: string | number | null;
  oraclePx?: string | number | null;
  markPx?: string | number | null;
  midPx?: string | number | null;
  impactPxs?: [string | number, string | number] | null;
}

export interface Hip3ContractMeta {
  symbol: string;
  baseSymbol: string;
  dex: string;
  dexIndex: number;
  assetIndex: number;
  collateral: string;
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated: boolean;
  category: Hip3AssetCategory;
  initialCtx: RawAssetCtx | null;
}

export interface Hip3UniverseSnapshot {
  dexNames: string[];
  activeDexs: string[];
  totalHip3Active: number;
  totalDelistedSkipped: number;
  contracts: Hip3ContractMeta[];
  byDexAndIndex: Map<string, Hip3ContractMeta>;
  bySymbol: Map<string, Hip3ContractMeta>;
}

const NON_STOCK_BASES = new Set([
  // FX
  "JPY",
  "EUR",
  "GBP",
  // Metals & commodities
  "GOLD",
  "SILVER",
  "PLATINUM",
  "PALLADIUM",
  "COPPER",
  "ALUMINIUM",
  "CL",
  "BRENTOIL",
  "NATGAS",
  "HO",
  "URNM",
  // Bonds / rates / crypto indices / volatility
  "TLT",
  "10Y",
  "2Y",
  "30Y",
  "TOTAL2",
  "OTHERS",
  "BTCD",
  "BVIV",
  "TREAD",
  "ANSEM",
  "DRV",
]);

const ETF_INDEX_BASES = new Set([
  "XYZ100",
  "SP500",
  "JP225",
  "KR200",
  "NIFTY",
  "SOXL",
  "SMH",
  "MAGS",
  "XLE",
  "XBI",
  "EWY",
  "EWJ",
  "EWT",
  "EWZ",
  "IGV",
  "GDX",
  "KSTR",
]);

const PRE_IPO_BASES = new Set([
  "OAI",
  "ANTH",
  "SHEIN",
  "UNITREE",
  "SPCX",
  "OURA",
  "STRIPE",
  "KRAKEN",
  "XAI",
]);

const GLOBAL_STOCK_BASES = new Set([
  "SMSN",
  "SKHX",
  "SKHY",
  "SOFTBANK",
  "HYUNDAI",
  "KIOXIA",
  "RELIANCE",
  "JIO",
  "CAMBRICON",
  "ZHIPU",
  "MINIMAX",
  "TCNT",
  "XIAOMI",
  "CXMT",
  "BYD",
  "ASML",
  "TSM",
  "BABA",
  "UMC",
]);

export function classifyHip3BaseSymbol(baseSymbol: string): Hip3AssetCategory {
  const b = baseSymbol.trim().toUpperCase();
  if (NON_STOCK_BASES.has(b)) return "macro_non_stock";
  if (ETF_INDEX_BASES.has(b)) return "etf_index";
  if (PRE_IPO_BASES.has(b)) return "pre_ipo";
  if (GLOBAL_STOCK_BASES.has(b)) return "global_stock";
  return "us_stock";
}

export function extractBaseSymbol(coin: string): string {
  const idx = coin.indexOf(":");
  return idx >= 0 ? coin.slice(idx + 1) : coin;
}

export function extractDexName(coin: string): string {
  const idx = coin.indexOf(":");
  return idx >= 0 ? coin.slice(0, idx) : "";
}

/**
 * Builds the active HIP-3 universe strictly skipping native crypto and delisted contracts.
 * Pairs each contract deterministically with its `(dex, assetIndex)` for O(1) WS updates.
 */
export function buildHip3Universe(
  metas: RawPerpDexMeta[],
  dexs: Array<RawPerpDexInfo | null>,
  spot: RawSpotMeta,
  ctxsByDex?: Map<string, RawAssetCtx[]>,
): Hip3UniverseSnapshot {
  const tokens = new Map((spot?.tokens ?? []).map((t) => [t.index, t.name]));
  const dexNames = metas.map((_, i) => dexs?.[i]?.name ?? "");
  const activeDexSet = new Set<string>();
  const contracts: Hip3ContractMeta[] = [];
  const byDexAndIndex = new Map<string, Hip3ContractMeta>();
  const bySymbol = new Map<string, Hip3ContractMeta>();
  let totalDelistedSkipped = 0;

  for (let dexIndex = 0; dexIndex < metas.length; dexIndex++) {
    const meta = metas[dexIndex];
    const dex = dexNames[dexIndex];
    // Skip validator native perp DEX (crypto) so scanner covers builder-deployed HIP-3 markets
    if (!dex) continue;

    const collateral = tokens.get(meta.collateralToken) ?? "USDC";
    const ctxArr = ctxsByDex?.get(dex);

    for (let assetIndex = 0; assetIndex < meta.universe.length; assetIndex++) {
      const asset = meta.universe[assetIndex];
      if (!asset?.name) continue;
      if (asset.isDelisted) {
        totalDelistedSkipped += 1;
        continue;
      }

      const actualDex = extractDexName(asset.name) || dex;
      const baseSymbol = extractBaseSymbol(asset.name);
      const item: Hip3ContractMeta = {
        symbol: asset.name,
        baseSymbol,
        dex: actualDex,
        dexIndex,
        assetIndex,
        collateral,
        szDecimals: Number(asset.szDecimals ?? 2),
        maxLeverage: Number(asset.maxLeverage ?? 1),
        onlyIsolated: Boolean(asset.onlyIsolated),
        category: classifyHip3BaseSymbol(baseSymbol),
        initialCtx: ctxArr?.[assetIndex] ?? null,
      };

      activeDexSet.add(actualDex);
      contracts.push(item);
      byDexAndIndex.set(`${actualDex}:${assetIndex}`, item);
      bySymbol.set(item.symbol, item);
    }
  }

  return {
    dexNames: dexNames.filter(Boolean),
    activeDexs: Array.from(activeDexSet),
    totalHip3Active: contracts.length,
    totalDelistedSkipped,
    contracts,
    byDexAndIndex,
    bySymbol,
  };
}

/**
 * Deduplicates contracts sharing the same underlying equity symbol across multiple HIP-3 DEXs,
 * selecting the venue with higher 24h notional volume (tie-broken by `xyz` then OI).
 */
export function dedupeContractsByLiquidity(
  contracts: Hip3ContractMeta[],
  volumeBySymbol?: Map<string, number>,
): Hip3ContractMeta[] {
  const best = new Map<string, { contract: Hip3ContractMeta; score: number }>();

  for (const c of contracts) {
    const key = c.baseSymbol.toUpperCase();
    const ntl =
      volumeBySymbol?.get(c.symbol) ??
      (Number(c.initialCtx?.dayNtlVlm ?? 0) || 0);
    const dexTie = c.dex === "xyz" ? 0.5 : c.dex === "io" ? 0.2 : 0;
    const score = ntl + dexTie;
    const cur = best.get(key);
    if (!cur || score > cur.score) {
      best.set(key, { contract: c, score });
    }
  }

  return Array.from(best.values()).map((x) => x.contract);
}

/**
 * Loads live Hyperliquid HIP-3 metadata plus initial `metaAndAssetCtxs` for every active builder DEX.
 */
export async function fetchHip3Universe(signal?: AbortSignal): Promise<Hip3UniverseSnapshot> {
  const [metas, dexs, spot] = await Promise.all([
    hyperInfo({ type: "allPerpMetas" }, signal) as Promise<RawPerpDexMeta[]>,
    hyperInfo({ type: "perpDexs" }, signal) as Promise<Array<RawPerpDexInfo | null>>,
    hyperInfo({ type: "spotMeta" }, signal) as Promise<RawSpotMeta>,
  ]);

  const activeDexNames = metas
    .map((m, i) => ({
      name: dexs?.[i]?.name ?? "",
      hasActive: m.universe.some((u) => !u.isDelisted),
    }))
    .filter((d) => d.name && d.hasActive)
    .map((d) => d.name);

  const ctxsByDex = new Map<string, RawAssetCtx[]>();
  const settled = await Promise.allSettled(
    activeDexNames.map(async (dex) => {
      const res = (await hyperInfo(
        { type: "metaAndAssetCtxs", dex },
        signal,
      )) as [RawPerpDexMeta, RawAssetCtx[]];
      return { dex, ctxs: Array.isArray(res?.[1]) ? res[1] : [] };
    }),
  );

  for (const item of settled) {
    if (item.status === "fulfilled") {
      ctxsByDex.set(item.value.dex, item.value.ctxs);
    }
  }

  return buildHip3Universe(metas, dexs, spot, ctxsByDex);
}

