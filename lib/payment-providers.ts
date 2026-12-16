import crypto from 'node:crypto';
import type { PaymentProvider, PaymentProviderStatus } from './proxy-pool-types';

const FLUTTERWAVE_TOKEN_URL =
  'https://idp.flutterwave.com/realms/flutterwave/protocol/openid-connect/token';

interface TokenCache {
  token: string;
  expiresAtMs: number;
}

let flutterwaveTokenCache: TokenCache | null = null;
let paypalTokenCache: TokenCache | null = null;

export function getPaymentProviderStatus(): PaymentProviderStatus {
  return {
    stripe: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
    paypal: Boolean(
      process.env.PAYPAL_CLIENT_ID?.trim() && process.env.PAYPAL_CLIENT_SECRET?.trim()
    ),
    flutterwave: Boolean(
      process.env.FLUTTERWAVE_CLIENT_ID?.trim() && process.env.FLUTTERWAVE_CLIENT_SECRET?.trim()
    ),
  };
}

function getPayPalBaseUrl(): string {
  const mode = (process.env.PAYPAL_MODE || 'sandbox').trim().toLowerCase();
  return mode === 'live' || mode === 'production'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';
}

function getFlutterwaveBaseUrl(): string {
  const explicit = process.env.FLUTTERWAVE_BASE_URL?.trim();
  if (explicit) {
    return explicit.replace(/\/+$/, '');
  }
  const mode = (process.env.FLUTTERWAVE_MODE || 'sandbox').trim().toLowerCase();
  return mode === 'live' || mode === 'production'
    ? 'https://f4bexperience.flutterwave.com'
    : 'https://developersandbox-api.flutterwave.com';
}

export interface CreateCheckoutInput {
  provider: PaymentProvider;
  reference: string;
  userId: string;
  email: string;
  displayName: string;
  amount: number;
  currency: string;
  interval: 'monthly' | 'yearly';
  successUrl: string;
  cancelUrl: string;
}

export interface CreatedCheckoutResult {
  provider: PaymentProvider;
  sessionId: string;
  checkoutUrl: string;
  reference: string;
}

export interface VerifiedPaymentResult {
  paid: boolean;
  provider: PaymentProvider;
  paymentRef: string;
  sessionId: string;
  amountPaid: number;
  currency: string;
  customerEmail?: string;
  metadataReference?: string;
  rawStatus: string;
}

// ---------------------------------------------------------------------------
// 1. Stripe Checkout Sessions (REST API)
// ---------------------------------------------------------------------------

async function createStripeCheckout(input: CreateCheckoutInput): Promise<CreatedCheckoutResult> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error('Stripe is not configured on this server (missing STRIPE_SECRET_KEY).');
  }

  const unitAmount = Math.round(input.amount * 100);
  const currency = input.currency.trim().toLowerCase();
  const planLabel =
    input.interval === 'yearly'
      ? 'IPcraze Team Mode — Yearly Access (365 days)'
      : 'IPcraze Team Mode — Monthly Access (30 days)';

  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', input.successUrl);
  form.set('cancel_url', input.cancelUrl);
  form.set('customer_email', input.email);
  form.set('client_reference_id', input.reference);
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', currency);
  form.set('line_items[0][price_data][unit_amount]', String(unitAmount));
  form.set('line_items[0][price_data][product_data][name]', planLabel);
  form.set(
    'line_items[0][price_data][product_data][description]',
    `Scoped IPcraze API key for user "${input.userId}"`
  );
  form.set('metadata[reference]', input.reference);
  form.set('metadata[user_id]', input.userId);
  form.set('metadata[interval]', input.interval);

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': input.reference,
    },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };

  if (!res.ok || !data.id || !data.url) {
    throw new Error(data.error?.message || `Stripe Checkout creation failed (HTTP ${res.status})`);
  }

  return {
    provider: 'stripe',
    sessionId: data.id,
    checkoutUrl: data.url,
    reference: input.reference,
  };
}

async function verifyStripeCheckout(sessionId: string): Promise<VerifiedPaymentResult> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error('Stripe is not configured on this server (missing STRIPE_SECRET_KEY).');
  }
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    throw new Error('Invalid Stripe Checkout session_id format.');
  }

  const res = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${secretKey}` },
      signal: AbortSignal.timeout(15000),
    }
  );

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    payment_status?: string;
    status?: string;
    amount_total?: number;
    currency?: string;
    payment_intent?: string;
    client_reference_id?: string;
    customer_email?: string;
    metadata?: Record<string, string>;
    error?: { message?: string };
  };

  if (!res.ok || !data.id) {
    throw new Error(data.error?.message || `Unable to verify Stripe session (HTTP ${res.status})`);
  }

  const paid = data.payment_status === 'paid' && data.status === 'complete';
  return {
    paid,
    provider: 'stripe',
    paymentRef: data.payment_intent || data.id,
    sessionId: data.id,
    amountPaid: typeof data.amount_total === 'number' ? data.amount_total / 100 : 0,
    currency: (data.currency || 'USD').toUpperCase(),
    customerEmail: data.customer_email,
    metadataReference: data.metadata?.reference || data.client_reference_id,
    rawStatus: `${data.status ?? 'unknown'}/${data.payment_status ?? 'unknown'}`,
  };
}

export function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | null
): boolean {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret || !signatureHeader) return false;

  const parts = signatureHeader.split(',').map((p) => p.trim());
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't' && v) timestamp = v;
    if (k === 'v1' && v) signatures.push(v);
  }
  if (!timestamp || signatures.length === 0) return false;

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  return signatures.some((sig) => {
    const sigBuf = Buffer.from(sig, 'utf8');
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
}

// ---------------------------------------------------------------------------
// 2. PayPal Orders v2 (REST API)
// ---------------------------------------------------------------------------

async function getPayPalAccessToken(): Promise<string> {
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim();
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('PayPal is not configured on this server (missing client credentials).');
  }
  if (paypalTokenCache && paypalTokenCache.expiresAtMs > Date.now() + 30_000) {
    return paypalTokenCache.token;
  }

  const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
  const res = await fetch(`${getPayPalBaseUrl()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(15000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || `PayPal OAuth token failed (HTTP ${res.status})`);
  }

  const ttlMs = Math.max(60, (data.expires_in ?? 300) - 60) * 1000;
  paypalTokenCache = { token: data.access_token, expiresAtMs: Date.now() + ttlMs };
  return data.access_token;
}

async function createPayPalCheckout(input: CreateCheckoutInput): Promise<CreatedCheckoutResult> {
  const token = await getPayPalAccessToken();
  const currency = input.currency.trim().toUpperCase();
  const value = input.amount.toFixed(2);
  const description =
    input.interval === 'yearly'
      ? `IPcraze Team Mode Yearly (${input.userId})`
      : `IPcraze Team Mode Monthly (${input.userId})`;

  const res = await fetch(`${getPayPalBaseUrl()}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': input.reference,
    },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: input.reference,
          custom_id: input.reference,
          description,
          amount: {
            currency_code: currency,
            value,
          },
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: 'IPcraze',
            user_action: 'PAY_NOW',
            return_url: input.successUrl,
            cancel_url: input.cancelUrl,
          },
        },
      },
    }),
    signal: AbortSignal.timeout(15000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    links?: Array<{ rel?: string; href?: string }>;
    message?: string;
  };

  const approveLink = data.links?.find(
    (l) => l.rel === 'payer-action' || l.rel === 'approve'
  )?.href;

  if (!res.ok || !data.id || !approveLink) {
    throw new Error(data.message || `PayPal order creation failed (HTTP ${res.status})`);
  }

  return {
    provider: 'paypal',
    sessionId: data.id,
    checkoutUrl: approveLink,
    reference: input.reference,
  };
}

async function verifyPayPalCheckout(orderId: string): Promise<VerifiedPaymentResult> {
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) {
    throw new Error('Invalid PayPal order token format.');
  }
  const token = await getPayPalAccessToken();

  // Attempt capture first; if already captured, inspect the order resource
  let res = await fetch(
    `${getPayPalBaseUrl()}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
      signal: AbortSignal.timeout(15000),
    }
  );

  if (res.status === 422) {
    res = await fetch(`${getPayPalBaseUrl()}/v2/checkout/orders/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    });
  }

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    payer?: { email_address?: string };
    purchase_units?: Array<{
      reference_id?: string;
      custom_id?: string;
      payments?: {
        captures?: Array<{
          id?: string;
          status?: string;
          amount?: { value?: string; currency_code?: string };
        }>;
      };
      amount?: { value?: string; currency_code?: string };
    }>;
    message?: string;
  };

  if (!res.ok || !data.id) {
    throw new Error(data.message || `Unable to capture/verify PayPal order (HTTP ${res.status})`);
  }

  const unit = data.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  const amountStr = capture?.amount?.value ?? unit?.amount?.value ?? '0';
  const currency = (
    capture?.amount?.currency_code ??
    unit?.amount?.currency_code ??
    'USD'
  ).toUpperCase();
  const paid = data.status === 'COMPLETED' || capture?.status === 'COMPLETED';

  return {
    paid,
    provider: 'paypal',
    paymentRef: capture?.id || data.id,
    sessionId: data.id,
    amountPaid: Number(amountStr) || 0,
    currency,
    customerEmail: data.payer?.email_address,
    metadataReference: unit?.custom_id || unit?.reference_id,
    rawStatus: capture?.status || data.status || 'UNKNOWN',
  };
}

export async function verifyPayPalWebhookSignature(
  headers: Headers,
  rawBody: string
): Promise<boolean> {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim();
  if (!webhookId) return false;
  try {
    const token = await getPayPalAccessToken();
    const webhookEvent = JSON.parse(rawBody) as Record<string, unknown>;
    const res = await fetch(`${getPayPalBaseUrl()}/v1/notifications/verify-webhook-signature`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        auth_algo: headers.get('paypal-auth-algo') || '',
        cert_url: headers.get('paypal-cert-url') || '',
        transmission_id: headers.get('paypal-transmission-id') || '',
        transmission_sig: headers.get('paypal-transmission-sig') || '',
        transmission_time: headers.get('paypal-transmission-time') || '',
        webhook_id: webhookId,
        webhook_event: webhookEvent,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const data = (await res.json().catch(() => ({}))) as { verification_status?: string };
    return res.ok && data.verification_status === 'SUCCESS';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 3. Flutterwave v4 (OAuth 2.0 Client Credentials + F4B v4 API + HMAC-SHA256 Base64)
// ---------------------------------------------------------------------------

async function getFlutterwaveV4AccessToken(): Promise<string> {
  const clientId = process.env.FLUTTERWAVE_CLIENT_ID?.trim();
  const clientSecret = process.env.FLUTTERWAVE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      'Flutterwave v4 is not configured on this server (missing FLUTTERWAVE_CLIENT_ID / FLUTTERWAVE_CLIENT_SECRET).'
    );
  }
  if (flutterwaveTokenCache && flutterwaveTokenCache.expiresAtMs > Date.now() + 30_000) {
    return flutterwaveTokenCache.token;
  }

  const form = new URLSearchParams();
  form.set('client_id', clientId);
  form.set('client_secret', clientSecret);
  form.set('grant_type', 'client_credentials');

  const res = await fetch(FLUTTERWAVE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error_description ||
        data.error ||
        `Flutterwave v4 OAuth token request failed (HTTP ${res.status})`
    );
  }

  const ttlMs = Math.max(60, (data.expires_in ?? 600) - 60) * 1000;
  flutterwaveTokenCache = { token: data.access_token, expiresAtMs: Date.now() + ttlMs };
  return data.access_token;
}

function flutterwaveV4Headers(accessToken: string, idempotencyKey?: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'X-Trace-Id': crypto.randomUUID(),
    'X-Idempotency-Key': idempotencyKey || crypto.randomUUID(),
  };
}

async function createFlutterwaveV4Checkout(
  input: CreateCheckoutInput
): Promise<CreatedCheckoutResult> {
  const accessToken = await getFlutterwaveV4AccessToken();
  const baseUrl = getFlutterwaveBaseUrl();
  const currency = input.currency.trim().toUpperCase();

  // Step 1: Create or look up a v4 Customer entity
  const nameParts = input.displayName.trim().split(/\s+/);
  const firstName = nameParts[0] || input.userId;
  const lastName = nameParts.slice(1).join(' ') || 'User';

  let customerId: string | undefined;
  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: flutterwaveV4Headers(accessToken, `cust_${input.reference}`),
    body: JSON.stringify({
      email: input.email,
      name: {
        first: firstName.slice(0, 48),
        last: lastName.slice(0, 48),
      },
    }),
    signal: AbortSignal.timeout(15000),
  });
  const custData = (await custRes.json().catch(() => ({}))) as {
    data?: { id?: string };
  };
  if (custRes.ok && custData.data?.id) {
    customerId = custData.data.id;
  }

  // Step 2: Create a hosted v4 checkout / payment link or order
  const title =
    input.interval === 'yearly'
      ? 'IPcraze Team Mode — Yearly Plan'
      : 'IPcraze Team Mode — Monthly Plan';

  const payload: Record<string, unknown> = {
    amount: Number(input.amount.toFixed(2)),
    currency,
    reference: input.reference,
    redirect_url: input.successUrl,
    cancel_url: input.cancelUrl,
    title,
    description: `Scoped IPcraze API key for ${input.userId}`,
    ...(customerId ? { customer_id: customerId } : { customer: { email: input.email, name: input.displayName } }),
    meta: {
      reference: input.reference,
      user_id: input.userId,
      interval: input.interval,
    },
  };

  // Try Flutterwave v4 payment-links first, falling back to v4 orders checkout if needed
  const endpoints = ['/payment-links', '/orders'];
  let lastError = 'Flutterwave v4 checkout creation failed';

  for (const endpoint of endpoints) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: flutterwaveV4Headers(accessToken, `chk_${input.reference}_${endpoint}`),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      error?: { message?: string };
      data?: {
        id?: string;
        reference?: string;
        link?: string;
        hosted_link?: string;
        checkout_url?: string;
        next_action?: { redirect_url?: { url?: string } };
      };
    };

    const checkoutUrl =
      data.data?.link ||
      data.data?.hosted_link ||
      data.data?.checkout_url ||
      data.data?.next_action?.redirect_url?.url;

    if (res.ok && checkoutUrl) {
      return {
        provider: 'flutterwave',
        sessionId: data.data?.id || input.reference,
        checkoutUrl,
        reference: data.data?.reference || input.reference,
      };
    }

    lastError = data.error?.message || data.message || `Flutterwave v4 HTTP ${res.status}`;
  }

  throw new Error(lastError);
}

async function verifyFlutterwaveV4Checkout(
  chargeOrOrderId: string,
  reference?: string
): Promise<VerifiedPaymentResult> {
  const accessToken = await getFlutterwaveV4AccessToken();
  const baseUrl = getFlutterwaveBaseUrl();
  const cleanId = chargeOrOrderId.trim();

  const candidateUrls: string[] = [];
  if (cleanId && /^[A-Za-z0-9_-]{4,80}$/.test(cleanId)) {
    candidateUrls.push(`${baseUrl}/charges/${encodeURIComponent(cleanId)}`);
    candidateUrls.push(`${baseUrl}/orders/${encodeURIComponent(cleanId)}`);
  }
  if (reference && /^[A-Za-z0-9_-]{4,80}$/.test(reference)) {
    candidateUrls.push(`${baseUrl}/charges?reference=${encodeURIComponent(reference)}`);
  }

  if (candidateUrls.length === 0) {
    throw new Error('Missing valid Flutterwave v4 charge/order ID or reference.');
  }

  let lastError = 'Unable to verify Flutterwave v4 transaction';
  for (const url of candidateUrls) {
    const res = await fetch(url, {
      method: 'GET',
      headers: flutterwaveV4Headers(accessToken),
      signal: AbortSignal.timeout(15000),
    });

    const body = (await res.json().catch(() => ({}))) as {
      message?: string;
      error?: { message?: string };
      data?:
        | {
            id?: string;
            reference?: string;
            status?: string;
            amount?: number;
            currency?: string;
            customer?: { email?: string };
            meta?: Record<string, string>;
          }
        | Array<{
            id?: string;
            reference?: string;
            status?: string;
            amount?: number;
            currency?: string;
            customer?: { email?: string };
            meta?: Record<string, string>;
          }>;
    };

    if (!res.ok) {
      lastError = body.error?.message || body.message || `Flutterwave v4 HTTP ${res.status}`;
      continue;
    }

    const record = Array.isArray(body.data) ? body.data[0] : body.data;
    if (!record) continue;

    const statusLower = String(record.status || '').toLowerCase();
    const paid =
      statusLower === 'succeeded' ||
      statusLower === 'successful' ||
      statusLower === 'completed' ||
      statusLower === 'paid';

    return {
      paid,
      provider: 'flutterwave',
      paymentRef: record.id || record.reference || cleanId,
      sessionId: record.id || cleanId,
      amountPaid: Number(record.amount ?? 0),
      currency: String(record.currency || 'USD').toUpperCase(),
      customerEmail: record.customer?.email,
      metadataReference: record.meta?.reference || record.reference,
      rawStatus: record.status || 'unknown',
    };
  }

  throw new Error(lastError);
}

/**
 * Flutterwave v4 AES-256-GCM field encryption helper using FLUTTERWAVE_ENCRYPTION_KEY.
 */
export function encryptFlutterwaveV4Field(plaintext: string, nonce12: string): string {
  const rawKey = process.env.FLUTTERWAVE_ENCRYPTION_KEY?.trim();
  if (!rawKey) {
    throw new Error('FLUTTERWAVE_ENCRYPTION_KEY is not configured.');
  }
  const keyBuf = Buffer.from(rawKey, 'base64');
  const key32 =
    keyBuf.length === 32
      ? keyBuf
      : crypto.createHash('sha256').update(rawKey, 'utf8').digest();
  const iv = Buffer.from(nonce12, 'utf8').subarray(0, 12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key32, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([encrypted, tag]).toString('base64');
}

/**
 * Flutterwave v4 webhook verification using HMAC-SHA256 Base64 against `flutterwave-signature`.
 * Supports FLUTTERWAVE_SECRET_HASH or FLUTTERWAVE_ENCRYPTION_KEY.
 */
export function verifyFlutterwaveV4WebhookSignature(
  rawBody: string,
  signatureHeader: string | null
): boolean {
  const secretHash =
    process.env.FLUTTERWAVE_SECRET_HASH?.trim() ||
    process.env.FLUTTERWAVE_ENCRYPTION_KEY?.trim();
  if (!secretHash || !signatureHeader) return false;

  const computedBase64 = crypto
    .createHmac('sha256', secretHash)
    .update(rawBody, 'utf8')
    .digest('base64');

  const sigBuf = Buffer.from(signatureHeader.trim(), 'utf8');
  const computedBuf = Buffer.from(computedBase64, 'utf8');
  if (sigBuf.length !== computedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, computedBuf);
}

// ---------------------------------------------------------------------------
// Unified Dispatchers
// ---------------------------------------------------------------------------

export async function createProviderCheckout(
  input: CreateCheckoutInput
): Promise<CreatedCheckoutResult> {
  if (input.provider === 'stripe') {
    return createStripeCheckout(input);
  }
  if (input.provider === 'paypal') {
    return createPayPalCheckout(input);
  }
  if (input.provider === 'flutterwave') {
    return createFlutterwaveV4Checkout(input);
  }
  throw new Error(`Unsupported payment provider: ${String(input.provider)}`);
}

export async function verifyProviderCheckout(
  provider: PaymentProvider,
  sessionOrChargeId: string,
  reference?: string
): Promise<VerifiedPaymentResult> {
  if (provider === 'stripe') {
    return verifyStripeCheckout(sessionOrChargeId);
  }
  if (provider === 'paypal') {
    return verifyPayPalCheckout(sessionOrChargeId);
  }
  if (provider === 'flutterwave') {
    return verifyFlutterwaveV4Checkout(sessionOrChargeId, reference);
  }
  throw new Error(`Unsupported payment provider: ${String(provider)}`);
}
