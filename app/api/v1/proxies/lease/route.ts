import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';
import type { AnonymityLevel, ProxyProtocol } from '@/lib/proxy-pool-types';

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
    protocols?: ProxyProtocol[];
    session_id?: string;
    anonymity?: AnonymityLevel;
    country?: string;
    prefer_https?: boolean;
  };
  const lease = engine.leaseProxy(body.protocols, undefined, principal.tenantId, {
    sessionId: body.session_id,
    anonymity: body.anonymity,
    country: body.country,
    preferHttps: body.prefer_https,
  });
  if (!lease) {
    return NextResponse.json(
      { detail: 'No healthy proxies currently available; replenishment triggered' },
      { status: 503 }
    );
  }
  return NextResponse.json(lease);
}
