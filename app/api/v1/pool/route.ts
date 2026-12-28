import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

export async function GET(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();
  const token = extractBearer(req);
  const principal = token ? engine.authenticateToken(token, false) : null;
  const role = principal ? principal.role : 'anonymous';
  return NextResponse.json(engine.getSnapshot(role), {
    headers:
      role === 'anonymous'
        ? { 'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=20' }
        : { 'Cache-Control': 'no-store' },
  });
}
