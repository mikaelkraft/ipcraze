import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';
import type { AnonymityLevel, ProxyProtocol } from '@/lib/proxy-pool-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

  const body = (await req.json().catch(() => null)) as {
    target_url?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeout_sec?: number;
    max_attempts?: number;
    protocols?: ProxyProtocol[];
    session_id?: string | null;
    anonymity?: AnonymityLevel | null;
    country?: string | null;
    include_body?: boolean;
    max_body_bytes?: number;
    retry_on_status?: number[];
  } | null;

  if (!body || typeof body.target_url !== 'string' || !body.target_url.trim()) {
    return NextResponse.json({ detail: 'target_url is required' }, { status: 400 });
  }

  try {
    const result = await engine.relayRequest(
      {
        target_url: body.target_url.trim(),
        method: body.method,
        headers: body.headers,
        body: body.body,
        timeout_sec: body.timeout_sec,
        max_attempts: body.max_attempts,
        protocols: body.protocols,
        session_id: body.session_id,
        anonymity: body.anonymity,
        country: body.country,
        include_body: body.include_body,
        max_body_bytes: body.max_body_bytes,
        retry_on_status: body.retry_on_status,
      },
      principal.tenantId
    );
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Relay request failed';
    const isClientError =
      msg.includes('Unsupported HTTP method') ||
      msg.includes('Request body exceeds') ||
      msg.includes('private') ||
      msg.includes('loopback') ||
      msg.includes('Invalid URL') ||
      msg.includes('must use http');
    const isPoolEmpty = msg.includes('No healthy proxies');
    const status = isClientError ? 400 : isPoolEmpty ? 503 : 502;
    return NextResponse.json({ detail: msg }, { status });
  }
}
