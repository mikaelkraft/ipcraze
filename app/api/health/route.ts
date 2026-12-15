import { NextResponse } from 'next/server';
import { ensureKeepAwakeStarted, getKeepAwakeStatus } from '@/lib/keep-awake';
import { getNeonPersistenceStatus } from '@/lib/neon-db';
import { isNeonAuthConfigured } from '@/lib/auth/server';
import { getNeonFunctionsStatus } from '@/lib/neon-functions';
import { getNeonRealtimeStatus } from '@/lib/neon-realtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  ensureKeepAwakeStarted();
  const neon = getNeonPersistenceStatus();
  const keepAwake = getKeepAwakeStatus();
  const functions = getNeonFunctionsStatus();
  const realtime = getNeonRealtimeStatus();

  return NextResponse.json(
    {
      status: 'ok',
      service: 'ipcraze',
      runtime: 'nextjs-runtime',
      storage: neon.configured ? 'neon-postgres' : 'local-file',
      neon_services: {
        postgres: neon.configured,
        auth: isNeonAuthConfigured(),
        functions: functions.configured,
        realtime: realtime.configured,
      },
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
