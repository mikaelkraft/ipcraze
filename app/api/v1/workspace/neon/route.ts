import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';
import { getKeepAwakeStatus } from '@/lib/keep-awake';
import { getEmailDeliveryStatus } from '@/lib/email-delivery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractAdminKey(req: NextRequest): string {
  const headerKey = req.headers.get('x-ipcraze-admin-key')?.trim();
  if (headerKey) return headerKey;
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

export async function GET(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();

  const principal = engine.authenticateToken(extractAdminKey(req), true);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Valid Admin PROXY_POOL_API_KEY is required.' },
      { status: 401 }
    );
  }

  const emailDelivery = getEmailDeliveryStatus();
  return NextResponse.json(
    {
      neon: engine.getNeonStatus(),
      keep_awake: getKeepAwakeStatus(),
      resend_configured: emailDelivery.configured,
      email_delivery: emailDelivery,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();

  const principal = engine.authenticateToken(extractAdminKey(req), true);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Valid Admin PROXY_POOL_API_KEY is required.' },
      { status: 401 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'sync' | 'reload';
  };
  const action = body.action === 'reload' ? 'reload' : 'sync';

  if (action === 'reload') {
    const result = await engine.reloadFromNeon();
    if (!result.status.configured) {
      return NextResponse.json(
        { detail: 'DATABASE_URL is not configured yet. Add your Neon PostgreSQL URL in Render Environment.' },
        { status: 400 }
      );
    }
    if (result.status.last_error) {
      return NextResponse.json({ detail: result.status.last_error }, { status: 502 });
    }
    return NextResponse.json(
      {
        action: 'reload',
        loaded: result.loaded,
        tenants: result.tenants,
        proxies: result.proxies,
        neon: result.status,
      },
      { status: 200 }
    );
  }

  const res = await engine.syncToNeonNow();
  if (!res.ok) {
    return NextResponse.json(
      { detail: res.error || 'Failed to sync state to Neon PostgreSQL.' },
      { status: res.error?.includes('not configured') ? 400 : 502 }
    );
  }

  return NextResponse.json(
    {
      action: 'sync',
      synced_at: res.syncedAt,
      neon: engine.getNeonStatus(),
    },
    { status: 200 }
  );
}
