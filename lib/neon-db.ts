import { Pool } from 'pg';

const STATE_TABLE = 'ipcraze_state';
const STATE_KEY = 'primary';

export interface NeonPersistenceStatus {
  configured: boolean;
  connected: boolean;
  host: string | null;
  last_synced_at: string | null;
  last_loaded_at: string | null;
  last_error: string | null;
}

interface NeonRuntimeState {
  pool: Pool | null;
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
      pool: null,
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

function getDatabaseUrl(): string {
  return (process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || '').trim();
}

export function isNeonConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

function extractSafeHost(connectionString: string): string | null {
  if (!connectionString) return null;
  try {
    const parsed = new URL(connectionString);
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

function getPool(): Pool | null {
  const url = getDatabaseUrl();
  if (!url) return null;
  const rt = getRuntime();
  if (!rt.pool) {
    const needsSsl =
      !/localhost|127\.0\.0\.1/.test(url) || /sslmode=(require|verify-full|verify-ca)/i.test(url);
    rt.pool = new Pool({
      connectionString: url,
      max: 5,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });
    rt.pool.on('error', (err) => {
      rt.connected = false;
      rt.lastError = err.message;
    });
  }
  return rt.pool;
}

async function ensureSchema(pool: Pool): Promise<void> {
  const rt = getRuntime();
  if (rt.initialized) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ${STATE_TABLE} (
      key TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  rt.initialized = true;
}

export async function loadStateFromNeon<T>(): Promise<T | null> {
  const pool = getPool();
  if (!pool) return null;
  const rt = getRuntime();
  try {
    await ensureSchema(pool);
    const res = await pool.query<{ payload: T; updated_at: Date }>(
      `SELECT payload, updated_at FROM ${STATE_TABLE} WHERE key = $1 LIMIT 1`,
      [STATE_KEY]
    );
    rt.connected = true;
    rt.lastLoadedAt = new Date().toISOString();
    rt.lastError = null;
    if (res.rows.length === 0) return null;
    return res.rows[0].payload;
  } catch (err) {
    rt.connected = false;
    rt.lastError = err instanceof Error ? err.message : 'Failed to load state from Neon Postgres';
    return null;
  }
}

export function saveStateToNeon(payload: unknown): Promise<{ ok: boolean; syncedAt: string | null; error: string | null }> {
  const pool = getPool();
  if (!pool) {
    return Promise.resolve({ ok: false, syncedAt: null, error: 'DATABASE_URL not configured' });
  }
  const rt = getRuntime();
  const serialized = JSON.stringify(payload);

  const task = rt.writeChain.then(async () => {
    try {
      await ensureSchema(pool);
      await pool.query(
        `
        INSERT INTO ${STATE_TABLE} (key, payload, updated_at)
        VALUES ($1, $2::jsonb, NOW())
        ON CONFLICT (key)
        DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW();
        `,
        [STATE_KEY, serialized]
      );
      const nowIso = new Date().toISOString();
      rt.connected = true;
      rt.lastSyncedAt = nowIso;
      rt.lastError = null;
      return { ok: true, syncedAt: nowIso, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to persist state to Neon Postgres';
      rt.connected = false;
      rt.lastError = msg;
      return { ok: false, syncedAt: null, error: msg };
    }
  });

  rt.writeChain = task.then(() => undefined, () => undefined);
  return task;
}

export function getNeonPersistenceStatus(): NeonPersistenceStatus {
  const url = getDatabaseUrl();
  const rt = getRuntime();
  return {
    configured: Boolean(url),
    connected: rt.connected,
    host: extractSafeHost(url),
    last_synced_at: rt.lastSyncedAt,
    last_loaded_at: rt.lastLoadedAt,
    last_error: rt.lastError,
  };
}
