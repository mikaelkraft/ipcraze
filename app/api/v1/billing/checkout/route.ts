import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';
import { createProviderCheckout } from '@/lib/payment-providers';
import type { PaymentProvider } from '@/lib/proxy-pool-types';

export const runtime = 'nodejs';

function resolveSafeAppOrigin(req: NextRequest): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      const u = new URL(configured);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.origin;
      }
    } catch {
      // Fallback to request origin
    }
  }
  return req.nextUrl.origin;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    provider?: PaymentProvider;
    user_id?: string;
    email?: string;
    passcode?: string;
    name?: string;
    interval?: 'monthly' | 'yearly';
  };

  if (
    !body.provider ||
    !['stripe', 'paypal', 'flutterwave'].includes(body.provider) ||
    !body.user_id ||
    !body.email ||
    !body.passcode
  ) {
    return NextResponse.json(
      { detail: 'provider, user_id, email, and passcode are required.' },
      { status: 400 }
    );
  }

  const interval = body.interval === 'yearly' ? 'yearly' : 'monthly';
  const engine = getPoolEngine();
  await engine.ready();
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rate = engine.checkSelfServiceRateLimit(forwardedFor, body.user_id);
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Too many checkout attempts; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  try {
    const intent = engine.createPendingCheckoutIntent({
      provider: body.provider,
      userId: body.user_id,
      email: body.email,
      passcode: body.passcode,
      name: body.name,
      interval,
    });

    const origin = resolveSafeAppOrigin(req);
    const successUrl =
      body.provider === 'stripe'
        ? `${origin}/?payment_status=success&provider=stripe&ref=${encodeURIComponent(intent.reference)}&session_id={CHECKOUT_SESSION_ID}`
        : `${origin}/?payment_status=success&provider=${body.provider}&ref=${encodeURIComponent(intent.reference)}`;
    const cancelUrl = `${origin}/?payment_status=cancelled&provider=${body.provider}&ref=${encodeURIComponent(intent.reference)}`;

    const checkout = await createProviderCheckout({
      provider: body.provider,
      reference: intent.reference,
      userId: intent.userId,
      email: intent.email,
      displayName: intent.displayName,
      amount: intent.amount,
      currency: intent.currency,
      interval: intent.interval,
      successUrl,
      cancelUrl,
    });

    engine.attachCheckoutSessionId(intent.reference, checkout.sessionId);

    return NextResponse.json(
      {
        provider: checkout.provider,
        checkout_url: checkout.checkoutUrl,
        session_id: checkout.sessionId,
        reference: checkout.reference,
        amount: intent.amount,
        currency: intent.currency,
        interval: intent.interval,
      },
      { status: 201 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to initiate payment checkout';
    const status = msg.includes('not configured') ? 503 : 400;
    return NextResponse.json({ detail: msg }, { status });
  }
}
