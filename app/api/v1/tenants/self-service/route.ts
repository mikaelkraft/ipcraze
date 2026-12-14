import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    user_id?: string;
    passcode?: string;
    name?: string;
    email?: string;
  };

  if (!body.user_id || !body.passcode) {
    return NextResponse.json(
      { detail: 'user_id and passcode are required' },
      { status: 400 }
    );
  }

  const engine = getPoolEngine();
  await engine.ready();
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rate = engine.checkSelfServiceRateLimit(forwardedFor, body.user_id);
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Too many self-service attempts; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  try {
    const result = engine.selfServiceTenantKey(
      body.user_id,
      body.passcode,
      body.name,
      body.email
    );
    const delivery = result.email_queued
      ? await engine.dispatchLatestEmailForUser(result.tenant.user_id)
      : { sent: false, provider: null, error: null };
    return NextResponse.json(
      {
        ...result,
        email_sent: delivery.sent,
        email_provider: delivery.provider,
        email_error: delivery.error,
      },
      { status: 201 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to generate tenant key';
    if (msg.includes('Paid Team Mode') || msg.includes('grace period have expired')) {
      return NextResponse.json({ detail: msg }, { status: 402 });
    }
    const isForbidden =
      msg.includes('Personal mode') ||
      msg.includes('did not match') ||
      msg.includes('evicted') ||
      msg.includes('managed by the admin');
    return NextResponse.json({ detail: msg }, { status: isForbidden ? 403 : 400 });
  }
}
