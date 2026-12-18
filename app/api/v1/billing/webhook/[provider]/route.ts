import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';
import {
  verifyFlutterwaveWebhookSignature,
  verifyPayPalWebhookSignature,
  verifyProviderCheckout,
  verifyStripeWebhookSignature,
} from '@/lib/payment-providers';
import type { PaymentProvider } from '@/lib/proxy-pool-types';

export const runtime = 'nodejs';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider: rawProvider } = await context.params;
  const provider = rawProvider.toLowerCase() as PaymentProvider;
  if (!['stripe', 'paypal', 'flutterwave'].includes(provider)) {
    return NextResponse.json({ detail: 'Unknown payment provider' }, { status: 404 });
  }

  const rawBody = await req.text();
  if (!rawBody) {
    return NextResponse.json({ detail: 'Empty webhook payload' }, { status: 400 });
  }

  let validSignature = false;
  if (provider === 'stripe') {
    validSignature = verifyStripeWebhookSignature(rawBody, req.headers.get('stripe-signature'));
  } else if (provider === 'flutterwave') {
    validSignature = verifyFlutterwaveWebhookSignature(
      rawBody,
      req.headers.get('verif-hash'),
      req.headers.get('flutterwave-signature')
    );
  } else if (provider === 'paypal') {
    validSignature = await verifyPayPalWebhookSignature(req.headers, rawBody);
  }

  if (!validSignature) {
    return NextResponse.json({ detail: 'Invalid webhook signature' }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 });
  }

  const engine = getPoolEngine();
  await engine.ready();
  try {
    let sessionOrChargeId = '';
    let reference = '';

    if (provider === 'stripe') {
      const eventType = String(payload.type || '');
      if (eventType !== 'checkout.session.completed') {
        return NextResponse.json({ received: true, ignored: eventType });
      }
      const dataObj = (payload.data as { object?: Record<string, unknown> } | undefined)?.object;
      sessionOrChargeId = String(dataObj?.id || '');
      const meta = (dataObj?.metadata as Record<string, string> | undefined) || {};
      reference = meta.reference || String(dataObj?.client_reference_id || '');
    } else if (provider === 'paypal') {
      const eventType = String(payload.event_type || '');
      if (
        eventType !== 'CHECKOUT.ORDER.APPROVED' &&
        eventType !== 'PAYMENT.CAPTURE.COMPLETED'
      ) {
        return NextResponse.json({ received: true, ignored: eventType });
      }
      const resource = (payload.resource as Record<string, unknown> | undefined) || {};
      const supplementary = resource.supplementary_data as
        | { related_ids?: { order_id?: string } }
        | undefined;
      sessionOrChargeId = String(supplementary?.related_ids?.order_id || resource.id || '');
      reference = String(resource.custom_id || '');
    } else if (provider === 'flutterwave') {
      const eventType = String(payload.type || payload.event || '').toLowerCase();
      if (
        !eventType.includes('charge') &&
        !eventType.includes('order') &&
        !eventType.includes('payment')
      ) {
        return NextResponse.json({ received: true, ignored: eventType });
      }
      const dataObj = (payload.data as Record<string, unknown> | undefined) || {};
      sessionOrChargeId = String(dataObj.id || '');
      const meta = (dataObj.meta as Record<string, string> | undefined) || {};
      reference = meta.reference || String(dataObj.tx_ref || dataObj.reference || '');
    }

    if (!sessionOrChargeId && !reference) {
      return NextResponse.json({ received: true, note: 'No transaction reference in webhook' });
    }

    const verified = await verifyProviderCheckout(provider, sessionOrChargeId, reference);
    if (verified.paid) {
      try {
        engine.fulfillPaidCheckout(reference || verified.metadataReference || '', verified);
      } catch {
        // Already fulfilled via redirect verification or expired intent — acknowledge webhook cleanly
      }
    }

    return NextResponse.json({ received: true, provider, verified: verified.paid });
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : 'Webhook processing failed' },
      { status: 500 }
    );
  }
}
