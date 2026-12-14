export type EmailProviderName = 'resend' | 'brevo' | 'webhook';

export interface EmailDeliveryStatus {
  configured: boolean;
  provider: EmailProviderName | null;
  from: string | null;
}

export interface EmailDeliveryResult {
  sent: boolean;
  provider: EmailProviderName | null;
  id: string | null;
  error: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function getEmailDeliveryStatus(): EmailDeliveryStatus {
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    return {
      configured: true,
      provider: 'resend',
      from: (process.env.RESEND_FROM_EMAIL || process.env.EMAIL_FROM || 'IPcraze <onboarding@resend.dev>').trim(),
    };
  }

  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  if (brevoKey) {
    return {
      configured: true,
      provider: 'brevo',
      from: (process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL || '').trim() || null,
    };
  }

  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    return {
      configured: true,
      provider: 'webhook',
      from: (process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL || 'IPcraze <noreply@ipcraze.local>').trim(),
    };
  }

  return {
    configured: false,
    provider: null,
    from: null,
  };
}

function parseFromField(rawFrom: string): { name: string; email: string } {
  const match = rawFrom.match(/^\s*(.+?)\s*<([^<>]+)>\s*$/);
  if (match) {
    return {
      name: match[1].replace(/^["']|["']$/g, '').trim() || 'IPcraze',
      email: match[2].trim(),
    };
  }
  return { name: 'IPcraze', email: rawFrom.trim() };
}

export async function sendTransactionalEmail(input: {
  to: string;
  subject: string;
  text: string;
  kind?: string;
  userId?: string;
}): Promise<EmailDeliveryResult> {
  const to = input.to.trim();
  const subject = input.subject.replace(/[\r\n]+/g, ' ').trim();
  const text = input.text.trim();

  if (!EMAIL_PATTERN.test(to) || !subject || !text) {
    return {
      sent: false,
      provider: null,
      id: null,
      error: 'Valid recipient email, subject, and message body are required.',
    };
  }

  const status = getEmailDeliveryStatus();
  if (!status.configured || !status.provider) {
    return {
      sent: false,
      provider: null,
      id: null,
      error:
        'No email provider configured. Set RESEND_API_KEY, BREVO_API_KEY (+ EMAIL_FROM), or EMAIL_WEBHOOK_URL on Render.',
    };
  }

  try {
    if (status.provider === 'resend') {
      const resendKey = (process.env.RESEND_API_KEY || '').trim();
      const from = status.from || 'IPcraze <onboarding@resend.dev>';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject,
          text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        return {
          sent: false,
          provider: 'resend',
          id: null,
          error: data.message || data.error?.message || `Resend failed (HTTP ${res.status})`,
        };
      }
      return { sent: true, provider: 'resend', id: data.id ?? null, error: null };
    }

    if (status.provider === 'brevo') {
      const brevoKey = (process.env.BREVO_API_KEY || '').trim();
      const rawFrom = status.from || '';
      const sender = parseFromField(rawFrom);
      if (!EMAIL_PATTERN.test(sender.email)) {
        return {
          sent: false,
          provider: 'brevo',
          id: null,
          error: 'EMAIL_FROM must contain a verified sender email address for Brevo.',
        };
      }
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: sender.name, email: sender.email },
          to: [{ email: to }],
          subject,
          textContent: text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        messageId?: string;
        message?: string;
      };
      if (!res.ok) {
        return {
          sent: false,
          provider: 'brevo',
          id: null,
          error: data.message || `Brevo failed (HTTP ${res.status})`,
        };
      }
      return { sent: true, provider: 'brevo', id: data.messageId ?? null, error: null };
    }

    // Custom webhook (e.g. Neon Function / Cloudflare Worker / n8n)
    const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
    const webhookSecret = (process.env.EMAIL_WEBHOOK_SECRET || '').trim();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (webhookSecret) {
      headers['X-Email-Webhook-Secret'] = webhookSecret;
      headers.Authorization = `Bearer ${webhookSecret}`;
    }
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        from: status.from,
        to,
        subject,
        text,
        kind: input.kind || 'transactional',
        user_id: input.userId || null,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        sent: false,
        provider: 'webhook',
        id: null,
        error: `Email webhook failed (HTTP ${res.status}): ${errBody.slice(0, 140)}`,
      };
    }
    return { sent: true, provider: 'webhook', id: null, error: null };
  } catch (err) {
    return {
      sent: false,
      provider: status.provider,
      id: null,
      error: err instanceof Error ? err.message : 'Email delivery error',
    };
  }
}
