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

  const principal = engine.authenticateToken(extractBearer(req), false);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Valid Bearer API key or Admin login required' },
      { status: 401 }
    );
  }

  const targetTenantId = req.nextUrl.searchParams.get('tenant_id')?.trim() || undefined;
  try {
    const result = engine.listApiKeys(principal, targetTenantId);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to list API keys';
    return NextResponse.json({ detail: msg }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();

  const principal = engine.authenticateToken(extractBearer(req), false);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Valid Bearer API key or Admin login required' },
      { status: 401 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    label?: string;
    tenant_id?: string;
  };

  try {
    const created = engine.createApiKey(
      principal,
      typeof body.label === 'string' ? body.label : 'App Key',
      typeof body.tenant_id === 'string' && body.tenant_id.trim()
        ? body.tenant_id.trim()
        : undefined
    );
    return NextResponse.json(created, {
      status: 201,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to create API key';
    const status = msg.includes('Maximum of') ? 409 : msg.includes('master admin') ? 403 : 400;
    return NextResponse.json({ detail: msg }, { status });
  }
}
