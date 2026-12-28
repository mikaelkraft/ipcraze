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
      { detail: 'Valid Bearer API key required to probe proxies' },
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
          'Admin PROXY_POOL_API_KEY required to probe individual pool rows while Pool Visibility is set to Admin Only. Consume live proxies via /v1/proxies/lease or /v1/relay.',
      },
      { status: 403 }
    );
  }

  if (!principal.isMasterAdmin) {
    const probeKey = principal.tenantId || principal.keyId || principal.name || 'anon';
    const probeLimit = engine.checkProbeRateLimit(probeKey);
    if (!probeLimit.allowed) {
      return NextResponse.json(
        { detail: `Probe rate limit exceeded; retry in ${probeLimit.retryAfterSec}s` },
        { status: 429, headers: { 'Retry-After': String(probeLimit.retryAfterSec) } }
      );
    }
  }

  const body = (await req.json().catch(() => ({}))) as { proxy_id?: string };
  if (!body.proxy_id || body.proxy_id.startsWith('redacted:')) {
    return NextResponse.json(
      { detail: 'Valid unredacted proxy_id is required' },
      { status: 400 }
    );
  }
  const res = await engine.probeProxy(body.proxy_id);
  return NextResponse.json(res);
}
