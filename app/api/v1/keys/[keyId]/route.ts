import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ keyId: string }> }
) {
  const engine = getPoolEngine();
  await engine.ready();

  const principal = engine.authenticateToken(extractBearer(req), false);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Valid Bearer API key or Admin login required' },
      { status: 401 }
    );
  }

  const { keyId } = await context.params;
  const targetTenantId = req.nextUrl.searchParams.get('tenant_id')?.trim() || undefined;

  try {
    const updated = engine.revokeApiKey(principal, keyId, targetTenantId);
    return NextResponse.json(updated, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to revoke API key';
    const status = msg.includes('not found') ? 404 : msg.includes('master admin') ? 403 : 400;
    return NextResponse.json({ detail: msg }, { status });
  }
}
