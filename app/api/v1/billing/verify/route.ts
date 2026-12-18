import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';
import { verifyProviderCheckout } from '@/lib/payment-providers';
import type { PaymentProvider } from '@/lib/proxy-pool-types';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    provider?: PaymentProvider;
    session_id?: string;
    reference?: string;
  };

  if (!body.provider || !['stripe', 'paypal', 'flutterwave'].includes(body.provider)) {
    return NextResponse.json(
      { detail: 'Valid payment provider (stripe, paypal, flutterwave) is required.' },
      { status: 400 }
    );
  }
  if (!body.session_id && !body.reference) {
    return NextResponse.json(
      { detail: 'session_id or reference is required to verify payment.' },
      { status: 400 }
    );
  }

  const engine = getPoolEngine();
  await engine.ready();
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rate = engine.checkSelfServiceRateLimit(forwardedFor, body.reference || body.session_id);
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Too many verification attempts; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  try {
    const pending = engine.findPendingCheckoutIntent(body.reference, body.session_id);
    const effectiveSessionId = body.session_id || pending?.sessionId || '';
    const effectiveReference = body.reference || pending?.reference;
    const verified = await verifyProviderCheckout(
      body.provider,
      effectiveSessionId,
      effectiveReference
    );
    const result = engine.fulfillPaidCheckout(
      effectiveReference || verified.metadataReference || '',
      verified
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
    const msg = err instanceof Error ? err.message : 'Payment verification failed';
    const status = msg.includes('not completed') ? 402 : 400;
    return NextResponse.json({ detail: msg }, { status });
  }
}
