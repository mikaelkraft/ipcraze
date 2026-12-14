import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function resolveSafeOrigin(req: NextRequest): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      const u = new URL(configured);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.origin;
      }
    } catch {
      // Fallback
    }
  }
  return req.nextUrl.origin;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    email?: string;
    recovery_token?: string;
    payment_ref?: string;
    regenerate_user_id?: boolean;
    new_user_id?: string;
  };

  if (!body.email || typeof body.email !== 'string') {
    return NextResponse.json(
      { detail: 'Registered email address is required.' },
      { status: 400 }
    );
  }

  const engine = getPoolEngine();
  await engine.ready();

  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rate = engine.checkSelfServiceRateLimit(forwardedFor, body.email.trim().toLowerCase());
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Too many recovery attempts; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  try {
    const result = await engine.recoverOrRegenerateUserId({
      email: body.email,
      recoveryToken: body.recovery_token,
      paymentRef: body.payment_ref,
      regenerateUserId: body.regenerate_user_id,
      newUserId: body.new_user_id,
      appOrigin: resolveSafeOrigin(req),
    });
    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to recover or regenerate User ID.';
    const status = msg.includes('already taken') || msg.includes('New User ID') ? 400 : 403;
    return NextResponse.json({ detail: msg }, { status });
  }
}
