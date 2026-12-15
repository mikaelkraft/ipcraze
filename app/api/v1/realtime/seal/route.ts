import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';
import { getNeonRealtimeStatus, sealLiveEventsQuery } from '@/lib/neon-realtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

export async function GET() {
  return NextResponse.json(getNeonRealtimeStatus(), {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();

  const principal = engine.authenticateToken(extractBearer(req), false);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Valid Admin or Tenant API key required to seal a Neon Realtime live query.' },
      { status: 401 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as { limit?: number };
  try {
    const sealed = await sealLiveEventsQuery(body.limit ?? 25);
    return NextResponse.json(sealed, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : 'Unable to seal Neon Realtime query.' },
      { status: 503 }
    );
  }
}
