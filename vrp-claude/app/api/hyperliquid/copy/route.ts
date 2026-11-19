import { NextRequest, NextResponse } from 'next/server';
import {
  getCopyConfigs,
  saveCopyConfig,
  logCopyExecution,
  getCopyExecutionLogs,
} from '@/app/lib/db/neon';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const view = searchParams.get('view') || 'configs';

    if (view === 'logs') {
      const limit = parseInt(searchParams.get('limit') || '100', 10);
      const logs = await getCopyExecutionLogs(limit);
      return NextResponse.json({ success: true, logs });
    }

    const configs = await getCopyConfigs();
    return NextResponse.json({ success: true, configs });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to fetch copy trade data' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body.action || 'save_config';

    if (action === 'log_execution') {
      const logged = await logCopyExecution(body);
      return NextResponse.json({ success: true, log: logged });
    }

    if (!body.leaderAddress) {
      return NextResponse.json({ error: 'Leader address is required' }, { status: 400 });
    }

    const saved = await saveCopyConfig(body);
    return NextResponse.json({ success: true, config: saved });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to process copy trade request' },
      { status: 500 }
    );
  }
}
