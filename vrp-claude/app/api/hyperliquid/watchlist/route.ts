import { NextRequest, NextResponse } from 'next/server';
import {
  getTrackedWallets,
  saveTrackedWallet,
  deleteTrackedWallet,
} from '@/app/lib/db/neon';
import { isValidEvmAddress, normalizeAddress } from '@/app/lib/hyperliquid/hyperliquidClient';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const wallets = await getTrackedWallets();
    return NextResponse.json({ success: true, wallets });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to get tracked wallets' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body.address || !isValidEvmAddress(body.address)) {
      return NextResponse.json(
        { error: 'Invalid or missing EVM wallet address (0x...)' },
        { status: 400 }
      );
    }

    const saved = await saveTrackedWallet({
      address: normalizeAddress(body.address),
      label: body.label || 'Tracked Wallet',
      notes: body.notes || '',
      tags: body.tags || [],
      isFavorite: Boolean(body.isFavorite),
    });

    return NextResponse.json({ success: true, wallet: saved });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to save tracked wallet' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const address = searchParams.get('address');
    if (!address) {
      return NextResponse.json({ error: 'Address parameter is required' }, { status: 400 });
    }

    await deleteTrackedWallet(address);
    return NextResponse.json({ success: true, deleted: address });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to delete tracked wallet' },
      { status: 500 }
    );
  }
}
