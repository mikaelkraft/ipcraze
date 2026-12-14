import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';
import { sendTransactionalEmail } from '@/lib/email-delivery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
      { detail: 'Valid Admin PROXY_POOL_API_KEY or ADMIN_LOGIN is required.' },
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

  if (body.email_id) {
    const queued = engine.getPendingEmailById(body.email_id);
    if (!queued) {
      return NextResponse.json({ detail: 'Queued email not found.' }, { status: 404 });
    }
    if (body.mark_sent_only) {
      const updated = engine.markEmailSent(body.email_id, 'manual');
      return NextResponse.json({ sent: true, mode: 'manual', email: updated }, { status: 200 });
    }
    const delivery = await engine.dispatchPendingEmail(body.email_id);
    if (!delivery.sent) {
      return NextResponse.json(
        { detail: delivery.error || 'Email delivery failed.' },
        { status: delivery.provider ? 502 : 503 }
      );
    }
    return NextResponse.json(
      { sent: true, mode: delivery.provider, id: delivery.id },
      { status: 200 }
    );
  }

  const delivery = await sendTransactionalEmail({
    to: body.to_email || '',
    subject: body.subject || '',
    text: body.body_text || '',
    kind: 'admin_manual',
  });
  if (!delivery.sent) {
    return NextResponse.json(
      { detail: delivery.error || 'Email delivery failed.' },
      { status: delivery.provider ? 502 : 503 }
    );
  }

  return NextResponse.json(
    { sent: true, mode: delivery.provider, id: delivery.id },
    { status: 200 }
  );
}
