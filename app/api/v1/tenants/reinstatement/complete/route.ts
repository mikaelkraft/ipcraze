import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    user_id?: string;
    reset_token?: string;
    reset_code?: string;
    new_passcode?: string;
  };

  if (!body.new_passcode || body.new_passcode.length < 4) {
    return NextResponse.json(
      { detail: 'new_passcode must be at least 4 characters.' },
      { status: 400 }
    );
  }

  const engine = getPoolEngine();
  await engine.ready();
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rate = engine.checkSelfServiceRateLimit(forwardedFor, body.user_id || 'reinstate');
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Too many attempts; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  try {
    const result = engine.completePasscodeReinstatement({
      userId: body.user_id,
      resetToken: body.reset_token,
      resetCode: body.reset_code,
      newPasscode: body.new_passcode,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : 'Reinstatement failed.' },
      { status: 400 }
    );
  }
}
