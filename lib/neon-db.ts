import { neon, type NeonQueryFunction } from '@neondatabase/serverless';

const STATE_TABLE = 'ipcraze_state';
const EVENTS_TABLE = 'ipcraze_live_events';
const STATE_KEY = 'primary';

export interface NeonPersistenceStatus {
  configured: boolean;
  connected: boolean;
  driver: 'neondatabase-serverless';
  host: string | null;
  database: string | null;
  last_synced_at: string | null;
  last_loaded_at: string | null;
  last_error: string | null;
}

export interface LiveEventRow {
  id: string;
  kind: string;
  message: string;
  detail: string | null;
  created_at: string;
}

interface NeonRuntimeState {
  sql: NeonQueryFunction<false, false> | null;
  initialized: boolean;
  connected: boolean;
  lastSyncedAt: string | null;
  lastLoadedAt: string | null;
  lastError: string | null;
  writeChain: Promise<void>;
}

const globalForNeon = globalThis as unknown as { __ipcrazeNeonState?: NeonRuntimeState };

function getRuntime(): NeonRuntimeState {
  if (!globalForNeon.__ipcrazeNeonState) {
    globalForNeon.__ipcrazeNeonState = {
      sql: null,
      initialized: false,
      connected: false,
      lastSyncedAt: null,
      lastLoadedAt: null,
      lastError: null,
      writeChain: Promise.resolve(),
    };
  }
  return globalForNeon.__ipcrazeNeonState;
}

export function getDatabaseUrl(): string {
  return (process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || '').trim();
}

export function getDatabaseName(): string {
  const url = getDatabaseUrl();
  if (!url) return 'neondb';
  try {
    const parsed = new URL(url);
    const db = parsed.pathname.replace(/^\/+/, '').trim();
    return db || 'neondb';
  } catch {
    return 'neondb';
  }
}

export function isNeonConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

function extractSafeHost(connectionString: string): string | null {
  if (!connectionString) return null;
  try {
    return new URL(connectionString).hostname || null;
  } catch {
    return null;
  }
}

function getSql(): NeonQueryFunction<false, false> | null {
  const url = getDatabaseUrl();
  if (!url) return null;
  const rt = getRuntime();
  if (!rt.sql) {
    rt.sql = neon(url);
  }
  return rt.sql;
}

async function ensureSchema(sql: NeonQueryFunction<false, false>): Promise<void> {
  const rt = getRuntime();
  if (rt.initialized) return;
  await sql`
    CREATE TABLE IF NOT EXISTS ipcraze_state (
      key TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS ipcraze_live_events (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      detail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  rt.initialized = true;
}

export async function pingNeonDatabase(): Promise<{
  ok: boolean;
  database: string | null;
  serverTime: string | null;
  stateRows: number;
  liveEventRows: number;
  error: string | null;
}> {
  const sql = getSql();
  if (!sql) {
    return {
      ok: false,
      database: null,
      serverTime: null,
      stateRows: 0,
      liveEventRows: 0,
      error: 'DATABASE_URL not configured',
    };
  }
  const rt = getRuntime();
  try {
    await ensureSchema(sql);
    const rows = (await sql`
      SELECT
        current_database() AS db,
        NOW()::text AS now,
        (SELECT COUNT(*)::int FROM ipcraze_state) AS state_rows,
        (SELECT COUNT(*)::int FROM ipcraze_live_events) AS event_rows
    `) as Array<{ db: string; now: string; state_rows: number; event_rows: number }>;
    rt.connected = true;
    rt.lastError = null;
    const row = rows[0];
    return {
      ok: true,
      database: row?.db ?? getDatabaseName(),
      serverTime: row?.now ?? new Date().toISOString(),
      stateRows: Number(row?.state_rows ?? 0),
      liveEventRows: Number(row?.event_rows ?? 0),
      error: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Neon Postgres query failed';
    rt.connected = false;
    rt.lastError = msg;
    return {
      ok: false,
      database: null,
      serverTime: null,
      stateRows: 0,
      liveEventRows: 0,
      error: msg,
    };
  }
}

export async function loadStateFromNeon<T>(): Promise<T | null> {
  const sql = getSql();
  if (!sql) return null;
  const rt = getRuntime();
  try {
    await ensureSchema(sql);
    const rows = (await sql`
      SELECT payload, updated_at
      FROM ipcraze_state
      WHERE key = ${STATE_KEY}
      LIMIT 1
    `) as Array<{ payload: T; updated_at: string }>;
    rt.connected = true;
    rt.lastLoadedAt = new Date().toISOString();
    rt.lastError = null;
    if (rows.length === 0) return null;
    return rows[0].payload;
  } catch (err) {
    rt.connected = false;
    rt.lastError = err instanceof Error ? err.message : 'Failed to load state from Neon Postgres';
    return null;
  }
}

export function saveStateToNeon(
  payload: unknown
): Promise<{ ok: boolean; syncedAt: string | null; txid: string | null; error: string | null }> {
  const sql = getSql();
  if (!sql) {
    return Promise.resolve({
      ok: false,
      syncedAt: null,
      txid: null,
      error: 'DATABASE_URL not configured',
    });
  }
  const rt = getRuntime();
  const serialized = JSON.stringify(payload);

  const task = rt.writeChain.then(async () => {
    try {
      await ensureSchema(sql);
      const rows = (await sql`
        INSERT INTO ipcraze_state (key, payload, updated_at)
        VALUES (${STATE_KEY}, ${serialized}::jsonb, NOW())
        ON CONFLICT (key)
        DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
        RETURNING pg_current_xact_id()::text AS txid
      `) as Array<{ txid: string }>;
      const nowIso = new Date().toISOString();
      rt.connected = true;
      rt.lastSyncedAt = nowIso;
      rt.lastError = null;
      return { ok: true, syncedAt: nowIso, txid: rows[0]?.txid ?? null, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to persist state to Neon Postgres';
      rt.connected = false;
      rt.lastError = msg;
      return { ok: false, syncedAt: null, txid: null, error: msg };
    }
  });

  rt.writeChain = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

export async function recordLiveEventToNeon(event: {
  id: string;
  kind: string;
  message: string;
  detail: string | null;
}): Promise<{ ok: boolean; txid: string | null; error: string | null }> {
  const sql = getSql();
  if (!sql) {
    return { ok: false, txid: null, error: 'DATABASE_URL not configured' };
  }
  try {
    await ensureSchema(sql);
    const rows = (await sql`
      INSERT INTO ipcraze_live_events (id, kind, message, detail, created_at)
      VALUES (${event.id}, ${event.kind}, ${event.message}, ${event.detail}, NOW())
      ON CONFLICT (id) DO NOTHING
      RETURNING pg_current_xact_id()::text AS txid
    `) as Array<{ txid: string }>;
    return { ok: true, txid: rows[0]?.txid ?? null, error: null };
  } catch (err) {
    return {
      ok: false,
      txid: null,
      error: err instanceof Error ? err.message : 'Failed to write live event to Neon',
    };
  }
}

export function getNeonPersistenceStatus(): NeonPersistenceStatus {
  const url = getDatabaseUrl();
  const rt = getRuntime();
  return {
    configured: Boolean(url),
    connected: rt.connected,
    driver: 'neondatabase-serverless',
    host: extractSafeHost(url),
    database: url ? getDatabaseName() : null,
    last_synced_at: rt.lastSyncedAt,
    last_loaded_at: rt.lastLoadedAt,
    last_error: rt.lastError,
  };
}

export { STATE_TABLE, EVENTS_TABLE };
