import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';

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
    user_id?: string;
    email?: string;
    recovery_token?: string;
    payment_ref?: string;
  };

  if (!body.user_id || !body.email || !body.recovery_token) {
    return NextResponse.json(
      { detail: 'user_id, email, and recovery_token are required.' },
      { status: 400 }
    );
  }

  const engine = getPoolEngine();
  await engine.ready();
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rate = engine.checkSelfServiceRateLimit(forwardedFor, body.user_id);
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Too many reinstatement attempts; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  try {
    const result = engine.requestPasscodeReinstatement({
      userId: body.user_id,
      email: body.email,
      recoveryToken: body.recovery_token,
      paymentRef: body.payment_ref,
      appOrigin: resolveSafeOrigin(req),
    });
    const delivery = await engine.dispatchLatestEmailForUser(result.user_id);
    return NextResponse.json(
      {
        ...result,
        email_sent: delivery.sent,
        email_provider: delivery.provider,
        email_error: delivery.error,
        message: delivery.sent
          ? `Identity & recovery token verified. Reinstatement link and reset code emailed via ${delivery.provider}.`
          : result.message,
      },
      { status: 200 }
    );
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : 'Verification failed.' },
      { status: 403 }
    );
  }
}
