import { NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const engine = getPoolEngine();
  await engine.ready();
  return new NextResponse(engine.renderPrometheusMetrics(), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
