import { createRealtime, rawSql, type SealedLiveQuery } from '@neon/realtime/server';
import { getDatabaseName, type LiveEventRow } from './neon-db';

export interface NeonRealtimeStatus {
  configured: boolean;
  url: string | null;
  database: string;
}

export function isNeonRealtimeConfigured(): boolean {
  return Boolean(
    process.env.NEON_REALTIME_URL?.trim() && process.env.NEON_REALTIME_SECRET?.trim()
  );
}

export function getNeonRealtimeStatus(): NeonRealtimeStatus {
  return {
    configured: isNeonRealtimeConfigured(),
    url: process.env.NEON_REALTIME_URL?.trim() || null,
    database: getDatabaseName(),
  };
}

export async function sealLiveEventsQuery(limit = 25): Promise<{
  sealedQuery: SealedLiveQuery<LiveEventRow>;
  url: string;
  db: string;
}> {
  const secret = process.env.NEON_REALTIME_SECRET?.trim();
  const url = process.env.NEON_REALTIME_URL?.trim();
  if (!secret || !url) {
    throw new Error('NEON_REALTIME_URL and NEON_REALTIME_SECRET are required for Neon Realtime.');
  }

  const db = getDatabaseName();
  const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
  const realtime = createRealtime({ secret, db });

  const query = rawSql<LiveEventRow>(
    `SELECT id, kind, message, detail, created_at FROM ipcraze_live_events ORDER BY created_at DESC LIMIT $1`,
    [safeLimit]
  );

  const sealedQuery = await realtime.seal({ query });
  return { sealedQuery, url, db };
}
