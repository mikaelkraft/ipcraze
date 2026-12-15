import crypto from 'node:crypto';
import { Pool } from 'pg';
import { attachDatabasePool } from '@neon/functions';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});
attachDatabasePool(pool);

let schemaReady = false;

async function ensureSchema() {
  if (schemaReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ipcraze_state (
      key TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS ipcraze_live_events (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      detail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  schemaReady = true;
}

export default async function hello(request: Request): Promise<Response> {
  const url = new URL(request.url);

  try {
    await ensureSchema();

    if (request.method === 'POST' && url.pathname.endsWith('/ping')) {
      const id = `fn_${crypto.randomBytes(6).toString('hex')}`;
      const body = (await request.json().catch(() => ({}))) as {
        message?: string;
        detail?: string;
      };
      const message = (body.message || 'Neon Function heartbeat').slice(0, 180);
      const detail = (body.detail || `branch=${process.env.NEON_BRANCH || 'unknown'}`).slice(0, 240);

      const res = await pool.query<{ id: string; txid: string; created_at: string }>(
        `
        INSERT INTO ipcraze_live_events (id, kind, message, detail, created_at)
        VALUES ($1, 'workspace', $2, $3, NOW())
        RETURNING id, pg_current_xact_id()::text AS txid, created_at::text
        `,
        [id, message, detail]
      );

      return Response.json(
        {
          ok: true,
          service: 'ipcraze-neon-function',
          branch: process.env.NEON_BRANCH || null,
          event: res.rows[0] || null,
        },
        { status: 201 }
      );
    }

    const stats = await pool.query<{
      db: string;
      db_time: string;
      state_rows: number;
      live_event_rows: number;
    }>(`
      SELECT
        current_database() AS db,
        NOW()::text AS db_time,
        (SELECT COUNT(*)::int FROM ipcraze_state) AS state_rows,
        (SELECT COUNT(*)::int FROM ipcraze_live_events) AS live_event_rows
    `);

    return Response.json(
      {
        ok: true,
        service: 'ipcraze-neon-function',
        branch: process.env.NEON_BRANCH || null,
        branch_id: process.env.NEON_BRANCH_ID || null,
        postgres: stats.rows[0] || null,
      },
      { status: 200 }
    );
  } catch (err) {
    return Response.json(
      {
        ok: false,
        service: 'ipcraze-neon-function',
        error: err instanceof Error ? err.message : 'Function database check failed',
      },
      { status: 500 }
    );
  }
}
