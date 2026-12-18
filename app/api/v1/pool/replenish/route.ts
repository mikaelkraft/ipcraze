import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

function extractClientIp(req: NextRequest): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const xff = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'local';
}

export async function POST(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();

  const token = extractBearer(req);
  let principal = null;
  if (token) {
    principal = engine.authenticateToken(token, false);
    if (!principal) {
      return NextResponse.json(
        { detail: 'Invalid or evicted API key' },
        { status: 401 }
      );
    }
    const rate = engine.checkPrincipalRateLimit(principal);
    if (!rate.allowed) {
      return NextResponse.json(
        { detail: `Tenant RPM limit exceeded; retry in ${rate.retryAfterSec}s` },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
      );
    }
  }

  const clientIp = extractClientIp(req);
  const cooldown = engine.checkReplenishCooldown(principal, clientIp);
  if (!cooldown.allowed) {
    return NextResponse.json(
      {
        detail: cooldown.detail || `Please wait ${cooldown.retryAfterSec}s before running again.`,
        retry_after_sec: cooldown.retryAfterSec,
        cooldown_sec: cooldown.cooldownSec,
        next_allowed_at: cooldown.nextAllowedAt,
        in_flight: cooldown.inFlight,
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(cooldown.retryAfterSec),
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const recorded = engine.recordReplenishCooldown(principal, clientIp);
  const admitted = await engine.replenishPool();
  return NextResponse.json(
    {
      admitted,
      role: principal?.role || 'anonymous',
      cooldown_sec: recorded.cooldownSec,
      next_allowed_at: recorded.nextAllowedAt,
    },
    {
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
