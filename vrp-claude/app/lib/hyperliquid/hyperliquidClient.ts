import {
  ClearinghouseState,
  UserFill,
  UserPortfolio,
  OpenOrder,
} from './types';

const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';

export function normalizeAddress(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.startsWith('0x')) return trimmed;
  return `0x${trimmed}`;
}

export function isValidEvmAddress(address: string): boolean {
  return /^0x[a-f0-9]{40}$/i.test(address.trim());
}

async function postInfo<T>(body: object, signal?: AbortSignal): Promise<T> {
  const timeoutSignal = signal || AbortSignal.timeout(18000);
  const resp = await fetch(HYPERLIQUID_INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: timeoutSignal,
    cache: 'no-store',
  });

  if (!resp.ok) {
    const errorText = await resp.text().catch(() => '');
    throw new Error(`Hyperliquid Info API error (${resp.status}): ${errorText || resp.statusText}`);
  }

  return resp.json() as Promise<T>;
}

export async function fetchClearinghouseState(
  userAddress: string,
  signal?: AbortSignal
): Promise<ClearinghouseState> {
  const user = normalizeAddress(userAddress);
  return postInfo<ClearinghouseState>({ type: 'clearinghouseState', user }, signal);
}

export async function fetchUserFills(
  userAddress: string,
  signal?: AbortSignal
): Promise<UserFill[]> {
  const user = normalizeAddress(userAddress);
  const fills = await postInfo<UserFill[]>({ type: 'userFills', user }, signal);
  return fills || [];
}

export async function fetchUserPortfolio(
  userAddress: string,
  signal?: AbortSignal
): Promise<UserPortfolio> {
  const user = normalizeAddress(userAddress);
  const port = await postInfo<UserPortfolio>({ type: 'portfolio', user }, signal);
  return port || [];
}

export async function fetchOpenOrders(
  userAddress: string,
  signal?: AbortSignal
): Promise<OpenOrder[]> {
  const user = normalizeAddress(userAddress);
  const orders = await postInfo<OpenOrder[]>({ type: 'openOrders', user }, signal);
  return orders || [];
}

export interface AssetCtx {
  funding: string;
  openInterest: string;
  prevDayPx: string;
  dayNtlVlm: string;
  premium: string;
  oraclePx: string;
  markPx: string;
  midPx?: string;
  impactPxs?: string[];
}

export interface UniverseMeta {
  universe: {
    name: string;
    szDecimals: number;
    maxLeverage: number;
    onlyIsolated?: boolean;
  }[];
}

export async function fetchMetaAndAssetCtxs(
  signal?: AbortSignal
): Promise<[UniverseMeta, AssetCtx[]]> {
  return postInfo<[UniverseMeta, AssetCtx[]]>({ type: 'metaAndAssetCtxs' }, signal);
}

export interface AllMids {
  [coin: string]: string;
}

export async function fetchAllMids(signal?: AbortSignal): Promise<AllMids> {
  return postInfo<AllMids>({ type: 'allMids' }, signal);
}
