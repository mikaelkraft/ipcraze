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
  const principal = engine.authenticateToken(extractBearer(req), false);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Invalid or evicted API key' },
      { status: 401 }
    );
  }
  const rate = engine.checkPrincipalRateLimit(principal);
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Tenant RPM limit exceeded; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }
  try {
    const isAdmin = principal.role === 'admin';
    return NextResponse.json(
      engine.reinjectDefaultSources(isAdmin, principal.tenantId ?? 'admin')
    );
  } catch (err) {
    return NextResponse.json(
      {
        detail:
          err instanceof Error
            ? err.message
            : 'Admin PROXY_POOL_API_KEY required to reinject built-in sources',
      },
      { status: 403 }
    );
  }
}
