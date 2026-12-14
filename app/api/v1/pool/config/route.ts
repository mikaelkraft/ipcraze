import { NextRequest, NextResponse } from 'next/server';
import {
  DEFAULT_PROXY_SOURCES,
  getPoolEngine,
  validateOutboundUrl,
} from '@/lib/proxy-pool-engine';
import type { PoolConfigUpdate } from '@/lib/proxy-pool-types';

export const runtime = 'nodejs';

function extractBearer(req: NextRequest): string {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

export async function PATCH(req: NextRequest) {
  const engine = getPoolEngine();
  await engine.ready();
  const principal = engine.authenticateToken(extractBearer(req), false);
  if (!principal) {
    return NextResponse.json(
      { detail: 'Valid Admin or Tenant Bearer key required' },
      { status: 401 }
    );
  }

  const rate = engine.checkPrincipalRateLimit(principal);
  if (!rate.allowed) {
    return NextResponse.json(
      { detail: `Tenant RPM limit exceeded; retry in ${rate.retryAfterSec}s` },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } }
    );
  }

  try {
    const body = (await req.json()) as PoolConfigUpdate;
    const suppliedKeys = Object.entries(body)
      .filter(([, val]) => val !== undefined && val !== null)
      .map(([k]) => k);

    const isAdmin = principal.role === 'admin';
    if (!isAdmin && (suppliedKeys.length === 0 || suppliedKeys.some((k) => k !== 'enabled_sources'))) {
      return NextResponse.json(
        {
          detail:
            'Admin PROXY_POOL_API_KEY required to change pool settings or reveal scraping URLs; tenants may only manage custom directory URLs.',
        },
        { status: 403 }
      );
    }

    const allowPrivate = process.env.ALLOW_PRIVATE_RELAY === 'true';
    if (isAdmin && typeof body.echo_url === 'string' && body.echo_url.trim()) {
      await validateOutboundUrl(body.echo_url, allowPrivate);
    }
    if (Array.isArray(body.enabled_sources)) {
      const defaultSet = new Set(DEFAULT_PROXY_SOURCES);
      for (const src of body.enabled_sources) {
        const cleaned = src.trim();
        if (cleaned && !defaultSet.has(cleaned)) {
          await validateOutboundUrl(cleaned, allowPrivate);
        }
      }
    }

    const updated = engine.updateConfig(body, {
      isAdmin,
      ownerKey: principal.tenantId ?? 'admin',
    });
    return NextResponse.json(updated);
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : 'Invalid configuration payload' },
      { status: 400 }
    );
  }
}
