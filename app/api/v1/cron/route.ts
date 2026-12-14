import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractCronToken(req: NextRequest): string {
  const headerSecret = req.headers.get('x-cron-secret')?.trim();
  if (headerSecret) return headerSecret;
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

async function isAuthorizedCron(req: NextRequest): Promise<boolean> {
  const token = extractCronToken(req);
  if (!token) return false;

  const configuredCronSecret = process.env.CRON_SECRET?.trim() || '';
  if (configuredCronSecret && timingSafeMatch(token, configuredCronSecret)) {
    return true;
  }

  // Also accept the Master Admin PROXY_POOL_API_KEY so cron still works if CRON_SECRET is unset
  const engine = getPoolEngine();
  await engine.ready();
  return engine.authenticateToken(token, true) !== null;
}

async function handleCron(req: NextRequest) {
  if (!(await isAuthorizedCron(req))) {
    return NextResponse.json(
      {
        detail:
          'Unauthorized cron request. Provide X-Cron-Secret or Authorization: Bearer <CRON_SECRET> header.',
      },
      { status: 401 }
    );
  }

  const rawMode = (req.nextUrl.searchParams.get('mode') || 'sweep').trim().toLowerCase();
  const mode: 'ping' | 'sweep' = rawMode === 'ping' ? 'ping' : 'sweep';

  const engine = getPoolEngine();
  await engine.ready();
  const result = engine.runCronTick(mode);
  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function GET(req: NextRequest) {
  return handleCron(req);
}

export async function POST(req: NextRequest) {
  return handleCron(req);
}
