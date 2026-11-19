import { NextRequest, NextResponse } from 'next/server';
import {
  fetchUserFills,
  fetchUserPortfolio,
  isValidEvmAddress,
  normalizeAddress,
} from '@/app/lib/hyperliquid/hyperliquidClient';
import { calculateTradeStatistics } from '@/app/lib/hyperliquid/tradeAnalytics';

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

    const [fills, portfolio] = await Promise.all([
      fetchUserFills(address),
      fetchUserPortfolio(address).catch(() => []),
    ]);

    const stats = calculateTradeStatistics(fills, portfolio);

    return NextResponse.json({
      success: true,
      address,
      fillsCount: fills.length,
      fills,
      stats,
      retrievedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to fetch Hyperliquid fills data' },
      { status: 500 }
    );
  }
}
