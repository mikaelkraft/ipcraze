import { NextRequest, NextResponse } from 'next/server';
import { getPoolEngine } from '@/lib/proxy-pool-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_CSV_BYTES = 2 * 1024 * 1024;

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

export async function GET(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();

  const principal = engine.authenticateToken(extractBearer(req), true);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Admin PROXY_POOL_API_KEY required to query or export the CSV user ledger.' },
      { status: 401 }
    );
  }

  const url = req.nextUrl;
  const query = url.searchParams.get('q') || '';
  const download = url.searchParams.get('download') === '1';

  const snapshot = engine.getCsvLedgerSnapshot(query);

  if (download) {
    return new NextResponse(snapshot.csv_text, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="ipcraze-users.csv"',
        'Cache-Control': 'no-store',
      },
    });
  }

  return NextResponse.json({
    rows: snapshot.rows,
    total: snapshot.total,
    pending_emails: engine.listPendingEmails(),
  });
}

export async function POST(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();

  const principal = engine.authenticateToken(extractBearer(req), true);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Admin PROXY_POOL_API_KEY required to restore the CSV user ledger.' },
      { status: 401 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as { csv_text?: string };
  if (typeof body.csv_text !== 'string' || !body.csv_text.trim()) {
    return NextResponse.json({ detail: 'csv_text is required.' }, { status: 400 });
  }
  if (Buffer.byteLength(body.csv_text, 'utf8') > MAX_CSV_BYTES) {
    return NextResponse.json({ detail: 'CSV payload exceeds 2 MB limit.' }, { status: 413 });
  }

  const result = engine.restoreTenantsFromCsv(body.csv_text);
  return NextResponse.json(result, { status: 200 });
}
