import { NextResponse } from 'next/server';
import { ensureKeepAwakeStarted, getKeepAwakeStatus } from '@/lib/keep-awake';
import { getNeonPersistenceStatus } from '@/lib/neon-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  ensureKeepAwakeStarted();
  const neon = getNeonPersistenceStatus();
  const keepAwake = getKeepAwakeStatus();

  return NextResponse.json(
    {
      status: 'ok',
      service: 'ipcraze',
      runtime: 'nextjs-runtime',
      storage: neon.configured ? 'neon-postgres' : 'local-file',
      keep_awake: {
        enabled: keepAwake.enabled,
        interval_sec: keepAwake.interval_sec,
        ping_count: keepAwake.ping_count,
        last_ping_at: keepAwake.last_ping_at,
      },
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
