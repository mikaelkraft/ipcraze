import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

export async function GET(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();
  const admin = engine.authenticateToken(extractBearer(req), true);
  if (!admin) {
    return NextResponse.json(
      { detail: 'Admin PROXY_POOL_API_KEY required' },
      { status: 403 }
    );
  }
  return NextResponse.json(engine.listTenants());
}

export async function POST(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();
  const admin = engine.authenticateToken(extractBearer(req), true);
  if (!admin) {
    return NextResponse.json(
      { detail: 'Admin PROXY_POOL_API_KEY required' },
      { status: 403 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as { name?: string; user_id?: string };
  if (!body.name || !body.name.trim()) {
    return NextResponse.json({ detail: 'Tenant name is required' }, { status: 400 });
  }
  const created = engine.issueTenantKey(body.name, body.user_id);
  return NextResponse.json(created, { status: 201 });
}
