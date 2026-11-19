import { NextRequest, NextResponse } from 'next/server';
import {
  fetchClearinghouseState,
  fetchUserPortfolio,
  fetchOpenOrders,
  isValidEvmAddress,
  normalizeAddress,
} from '@/app/lib/hyperliquid/hyperliquidClient';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const addressParam = searchParams.get('address');

    if (!addressParam || !isValidEvmAddress(addressParam)) {
      return NextResponse.json(
        { error: 'Invalid or missing EVM wallet address format (0x...)' },
        { status: 400 }
      );
    }

    const address = normalizeAddress(addressParam);

    // Fetch state, portfolio, and open orders in parallel
    const [state, portfolio, openOrders] = await Promise.all([
      fetchClearinghouseState(address),
      fetchUserPortfolio(address).catch(() => []),
      fetchOpenOrders(address).catch(() => []),
    ]);

    return NextResponse.json({
      success: true,
      address,
      state,
      portfolio,
      openOrders,
      retrievedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to fetch Hyperliquid wallet data' },
      { status: 500 }
    );
  }
}
