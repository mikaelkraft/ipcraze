import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const engine = getPoolEngine();
  await engine.ready();
  const admin = engine.authenticateToken(extractBearer(req), true);
  if (!admin) {
    return NextResponse.json(
      { detail: 'Admin PROXY_POOL_API_KEY required' },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as { reason?: string };
  try {
    return NextResponse.json(engine.evictTenant(id, body.reason || 'admin_evicted_user'));
  } catch {
    return NextResponse.json({ detail: 'Tenant not found' }, { status: 404 });
  }
}
