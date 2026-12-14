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
      { detail: 'Valid Bearer API key required to import proxies' },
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

  if (engine.getPoolVisibility() === 'admin_only' && principal.role !== 'admin') {
    return NextResponse.json(
      {
        detail:
          'Admin PROXY_POOL_API_KEY required to import proxies while Pool Visibility is set to Admin Only.',
      },
      { status: 403 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    entries?: string[];
    validate_now?: boolean;
  };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  if (entries.length > 500) {
    return NextResponse.json(
      { detail: 'Maximum 500 proxy entries allowed per import batch' },
      { status: 400 }
    );
  }
  const validateNow = body.validate_now ?? true;
  const res = await engine.importProxies(entries, validateNow);
  return NextResponse.json(res);
}
