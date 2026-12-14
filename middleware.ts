import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_HEADERS =
  'Authorization, Content-Type, X-IPcraze-Admin-Key, X-Cron-Secret, X-Requested-With';

function resolveAllowedOrigin(requestOrigin: string | null): string | null {
  if (!requestOrigin) return null;
  const raw = (process.env.CORS_ORIGINS || '').trim();
  if (!raw) return null;
  const entries = raw
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (entries.includes('*')) {
    return '*';
  }
  const normalizedReqOrigin = requestOrigin.trim().replace(/\/+$/, '');
  if (entries.includes(normalizedReqOrigin)) {
    return normalizedReqOrigin;
  }
  return null;
}

function applyCorsHeaders(res: NextResponse, allowedOrigin: string) {
  res.headers.set('Access-Control-Allow-Origin', allowedOrigin);
  res.headers.set('Access-Control-Allow-Methods', ALLOWED_METHODS);
  res.headers.set('Access-Control-Allow-Headers', ALLOWED_HEADERS);
  res.headers.set('Access-Control-Max-Age', '86400');
  if (allowedOrigin !== '*') {
    res.headers.set('Vary', 'Origin');
  }
}

export function middleware(req: NextRequest) {
  const origin = req.headers.get('origin');
  const allowedOrigin = resolveAllowedOrigin(origin);

  if (req.method === 'OPTIONS') {
    const preflight = new NextResponse(null, { status: 204 });
    if (allowedOrigin) {
      applyCorsHeaders(preflight, allowedOrigin);
    }
    return preflight;
  }

  const res = NextResponse.next();
  if (allowedOrigin) {
    applyCorsHeaders(res, allowedOrigin);
  }
  return res;
}

export const config = {
  matcher: ['/api/:path*'],
};
