import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

export async function POST(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();
  const admin = engine.authenticateToken(extractBearer(req), true);
  if (!admin) {
    return NextResponse.json(
      { detail: 'Admin PROXY_POOL_API_KEY required to send test notifications' },
      { status: 403 }
    );
  }
  const result = await engine.sendTestAlert();
  return NextResponse.json(result);
}
