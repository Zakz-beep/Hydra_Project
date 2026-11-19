/**
 * Hyperliquid SDK Wrapper using @nktkas/hyperliquid
 *
 * Full integration with RainbowKit + Wagmi + Viem and Hyperliquid:
 * - InfoClient: queries clearinghouse state, user fills, open orders, meta, spot/perp
 * - ExchangeClient: places live orders, updates leverage, cancels orders via Agent Wallet
 * - approveAgent: allows user to approve an Agent Wallet directly via connected MetaMask / Rabby / WalletConnect
 * - SubscriptionClient: WebSocket real-time subscription for user fills
 * - SymbolConverter: automatic symbol to asset ID & size decimals resolution
 */

import {
  HttpTransport,
  WebSocketTransport,
  InfoClient,
  ExchangeClient,
  SubscriptionClient,
} from '@nktkas/hyperliquid';
import { SymbolConverter } from '@nktkas/hyperliquid/utils';
import { privateKeyToAccount } from 'viem/accounts';
import type { WalletClient } from 'viem';

// Singleton HTTP Transport
let _httpTransport: HttpTransport | null = null;
function getHttpTransport(): HttpTransport {
  if (!_httpTransport) {
    _httpTransport = new HttpTransport();
  }
  return _httpTransport;
}

// Singleton InfoClient
let _infoClient: InfoClient | null = null;
export function getInfoClient(): InfoClient {
  if (!_infoClient) {
    _infoClient = new InfoClient({ transport: getHttpTransport() });
  }
  return _infoClient;
}

// Cached SymbolConverter
let _symbolConverter: SymbolConverter | null = null;
export async function getSymbolConverter(): Promise<SymbolConverter> {
  if (!_symbolConverter) {
    _symbolConverter = await SymbolConverter.create({ transport: getHttpTransport() });
  }
  return _symbolConverter;
}

/**
 * Adapter to wrap a Viem WalletClient (MetaMask, Rabby, WalletConnect)
 * into an AbstractWallet understood by @nktkas/hyperliquid.
 */
export function adaptViemWalletClient(walletClient: WalletClient) {
  const address = walletClient.account?.address as `0x${string}`;
  return {
    address,
    signTypedData: async (params: {
      domain: any;
      types: any;
      primaryType: string;
      message: any;
    }) => {
      if (!walletClient.account) throw new Error('Wallet not connected');
      return await walletClient.signTypedData({
        account: walletClient.account,
        domain: params.domain,
        types: params.types,
        primaryType: params.primaryType,
        message: params.message,
      });
    },
    getAddresses: async () => [address],
    getChainId: async () => walletClient.chain?.id ?? 42161,
  };
}

/**
 * Create an ExchangeClient using a private key (for Agent Wallet).
 */
export function createAgentExchangeClient(agentPrivateKey: string): ExchangeClient {
  const formattedKey = agentPrivateKey.startsWith('0x')
    ? (agentPrivateKey as `0x${string}`)
    : (`0x${agentPrivateKey}` as `0x${string}`);
  const account = privateKeyToAccount(formattedKey);
  return new ExchangeClient({
    transport: getHttpTransport(),
    wallet: account,
  });
}

/**
 * Create an ExchangeClient using a connected Viem WalletClient (MetaMask/Rabby).
 */
export function createWalletExchangeClient(walletClient: WalletClient): ExchangeClient {
  const adapted = adaptViemWalletClient(walletClient);
  return new ExchangeClient({
    transport: getHttpTransport(),
    wallet: adapted,
  });
}

/**
 * Approve an Agent Wallet on Hyperliquid using the user's connected wallet (MetaMask, Rabby, WalletConnect).
 * This sends an EIP-712 approval transaction to Hyperliquid with user's signature.
 */
export async function approveAgentWithConnectedWallet(
  walletClient: WalletClient,
  agentAddress: string,
  agentName = 'HydraAgent'
) {
  const client = createWalletExchangeClient(walletClient);
  const formattedAgentAddr = agentAddress.startsWith('0x')
    ? (agentAddress as `0x${string}`)
    : (`0x${agentAddress}` as `0x${string}`);

  const res = await client.approveAgent({
    agentAddress: formattedAgentAddr,
    agentName,
  });

  return res;
}

export interface LiveOrderParams {
  coin: string;
  isBuy: boolean;
  sz: number;
  limitPx: number;
  reduceOnly?: boolean;
  tif?: 'Ioc' | 'Gtc' | 'Alo';
}

/**
 * Place a live order on Hyperliquid using the Agent Wallet.
 */
export async function executeLiveOrderWithSdk(
  agentPrivateKey: string,
  params: LiveOrderParams
) {
  const converter = await getSymbolConverter();
  const assetId = converter.getAssetId(params.coin);
  if (assetId === undefined) {
    throw new Error(`Symbol ${params.coin} tidak ditemukan di Hyperliquid meta.`);
  }

  const szDecimals = converter.getSzDecimals(params.coin) ?? 3;
  const formattedSz = params.sz.toFixed(szDecimals);

  const client = createAgentExchangeClient(agentPrivateKey);

  const res = await client.order({
    orders: [
      {
        a: assetId,
        b: params.isBuy,
        p: params.limitPx.toFixed(5),
        s: formattedSz,
        r: params.reduceOnly ?? false,
        t: {
          limit: {
            tif: params.tif ?? 'Ioc',
          },
        },
      },
    ],
    grouping: 'na',
  });

  return res;
}

/**
 * Update leverage for an asset using the Agent Wallet.
 */
export async function setLeverageWithSdk(
  agentPrivateKey: string,
  coin: string,
  leverage: number,
  isCross: boolean
) {
  const converter = await getSymbolConverter();
  const assetId = converter.getAssetId(coin);
  if (assetId === undefined) {
    throw new Error(`Symbol ${coin} tidak ditemukan di Hyperliquid.`);
  }

  const client = createAgentExchangeClient(agentPrivateKey);
  return await client.updateLeverage({
    asset: assetId,
    isCross,
    leverage,
  });
}

/**
 * Calculate order size in contracts from USD notional.
 */
export function calcOrderSize(notionalUsd: number, price: number, leverage: number): number {
  if (price <= 0) return 0;
  const positionUsd = notionalUsd * leverage;
  return positionUsd / price;
}

/**
 * Validate order size meets minimum notional.
 */
export function validateOrderSize(sz: number, price: number): { valid: boolean; reason?: string } {
  const notional = sz * price;
  if (notional < 10) {
    return { valid: false, reason: `Notional $${notional.toFixed(2)} < $10 minimum` };
  }
  if (sz <= 0) {
    return { valid: false, reason: 'Size must be positive' };
  }
  return { valid: true };
}

// Singleton WebSocket Transport & Subscription Client
let _wsTransport: WebSocketTransport | null = null;
let _subClient: SubscriptionClient | null = null;

export function getSubscriptionClient(): SubscriptionClient {
  if (typeof window === 'undefined') {
    throw new Error('SubscriptionClient can only run in the browser');
  }
  if (!_subClient) {
    _wsTransport = new WebSocketTransport();
    _subClient = new SubscriptionClient({ transport: _wsTransport });
  }
  return _subClient;
}

/**
 * Subscribe to real-time user fills for an address via WebSocket.
 * Returns an unsubscribe callback.
 */
export async function subscribeToUserFillsSdk(
  userAddress: string,
  onFill: (fills: any[]) => void
): Promise<() => void> {
  const sub = getSubscriptionClient();
  const formattedAddr = userAddress.toLowerCase() as `0x${string}`;

  const subscription = await sub.userFills(
    { user: formattedAddr },
    (event) => {
      if (event && event.fills && Array.isArray(event.fills)) {
        onFill(event.fills);
      }
    }
  );

  return () => {
    subscription.unsubscribe();
  };
}
