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
    return NextResponse.json({ detail: 'Invalid or evicted API key' }, { status: 401 });
  }
  const rate = engine.checkPrincipalRateLimit(principal);
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Tenant RPM limit exceeded; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    proxy_id?: string;
    reason?: string;
    force?: boolean;
  };
  if (!body.proxy_id || body.proxy_id.startsWith('redacted:')) {
    return NextResponse.json(
      { detail: 'Valid unredacted proxy_id is required' },
      { status: 400 }
    );
  }

  const isMasterAdmin = principal.role === 'admin' && principal.isMasterAdmin === true;
  const reporterKey = principal.tenantId || principal.keyId || principal.name || 'anonymous';

  if (!isMasterAdmin) {
    const reportLimit = engine.checkEvictReportRateLimit(reporterKey);
    if (!reportLimit.allowed) {
      return NextResponse.json(
        { detail: `Eviction report limit exceeded; retry in ${reportLimit.retryAfterSec}s` },
        { status: 429, headers: { 'Retry-After': String(reportLimit.retryAfterSec) } }
      );
    }
  }

  return NextResponse.json(
    engine.reportProxyEviction(body.proxy_id, body.reason, {
      reporterKey,
      force: isMasterAdmin && body.force !== false,
    })
  );
}
