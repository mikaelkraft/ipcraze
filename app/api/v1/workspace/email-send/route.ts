import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function extractAdminKey(req: NextRequest): string {
  const headerKey = req.headers.get('x-ipcraze-admin-key')?.trim();
  if (headerKey) return headerKey;
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

export async function POST(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();

  const principal = engine.authenticateToken(extractAdminKey(req), true);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Valid Admin PROXY_POOL_API_KEY is required.' },
      { status: 401 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    email_id?: string;
    to_email?: string;
    subject?: string;
    body_text?: string;
    mark_sent_only?: boolean;
  };

  let toEmail = body.to_email || '';
  let subject = body.subject || '';
  let bodyText = body.body_text || '';

  if (body.email_id) {
    const queued = engine.getPendingEmailById(body.email_id);
    if (!queued) {
      return NextResponse.json({ detail: 'Queued email not found.' }, { status: 404 });
    }
    if (body.mark_sent_only) {
      const updated = engine.markEmailSent(body.email_id);
      return NextResponse.json({ sent: true, mode: 'manual', email: updated }, { status: 200 });
    }
    toEmail = queued.to_email;
    subject = queued.subject;
    bodyText = queued.body_text;
  }

  if (!EMAIL_PATTERN.test(toEmail.trim()) || !subject.trim() || !bodyText.trim()) {
    return NextResponse.json(
      { detail: 'Valid recipient email, subject, and message body are required.' },
      { status: 400 }
    );
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim() || '';
  if (!resendApiKey) {
    return NextResponse.json(
      {
        detail:
          'RESEND_API_KEY is not configured. Add RESEND_API_KEY (and RESEND_FROM_EMAIL) in Render Environment, or copy the email text and mark it as sent.',
      },
      { status: 503 }
    );
  }

  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() || 'IPcraze <onboarding@resend.dev>';

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail.trim()],
        subject: subject.trim(),
        text: bodyText,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      error?: { message?: string };
    };

    if (!res.ok) {
      return NextResponse.json(
        {
          detail:
            data.message || data.error?.message || `Resend delivery failed (HTTP ${res.status}).`,
        },
        { status: 502 }
      );
    }

    if (body.email_id) {
      engine.markEmailSent(body.email_id);
    }

    return NextResponse.json(
      {
        sent: true,
        mode: 'resend',
        id: data.id ?? null,
      },
      { status: 200 }
    );
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : 'Email delivery error' },
      { status: 502 }
    );
  }
}
