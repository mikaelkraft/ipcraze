import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import zlib from 'node:zlib';
import {
  decodeChunkedBuffer,
  decompressBodyBuffer,
  extractExitInfo,
  getPoolEngine,
  lookupIpCountry,
  parseHttpResponse,
} from '../lib/proxy-pool-engine';

function toChunked(payload: Buffer, chunkSize: number): Buffer {
  const parts: Buffer[] = [];
  for (let i = 0; i < payload.length; i += chunkSize) {
    const slice = payload.subarray(i, i + chunkSize);
    parts.push(Buffer.from(`${slice.length.toString(16)}\r\n`, 'ascii'));
    parts.push(slice);
    parts.push(Buffer.from('\r\n', 'ascii'));
  }
  parts.push(Buffer.from('0\r\n\r\n', 'ascii'));
  return Buffer.concat(parts);
}

async function startMockProxyServer(
  onRequest: (rawRequest: string, socket: net.Socket) => void
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = net.createServer((socket) => {
    let reqBuf = '';
    socket.on('data', (chunk) => {
      reqBuf += chunk.toString('latin1');
      if (reqBuf.includes('\r\n\r\n')) {
        onRequest(reqBuf, socket);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return {
    port: addr.port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Fix #1: decodeChunkedBuffer & parseHttpResponse decode chunked + gzip/deflate/br + >15 headers', () => {
  const payloadObj = {
    bizCode: 10000,
    message: 'ok',
    items: Array.from({ length: 40 }, (_, i) => ({ id: i + 1, name: `item-${i + 1}` })),
  };
  const jsonText = JSON.stringify(payloadObj);
  const jsonBuf = Buffer.from(jsonText, 'utf8');

  // 1a. Multi-chunk plain JSON with chunk extensions and trailers
  const chunkedPlain = Buffer.concat([
    Buffer.from(`${(25).toString(16)};ext=1\r\n`),
    jsonBuf.subarray(0, 25),
    Buffer.from('\r\n'),
    toChunked(jsonBuf.subarray(25), 113),
  ]);
  const decodedPlain = decodeChunkedBuffer(chunkedPlain).toString('utf8');
  assert.equal(decodedPlain, jsonText);
  assert.deepEqual(JSON.parse(decodedPlain), payloadObj);

  // 1b. >20 headers before Transfer-Encoding: chunked + Content-Encoding: gzip
  const extraHeaders = Array.from({ length: 20 }, (_, i) => `X-Extra-${i}: val-${i}`).join('\r\n');
  const gzipped = zlib.gzipSync(jsonBuf);
  const chunkedGzipped = toChunked(gzipped, 64);
  const rawHttp = Buffer.concat([
    Buffer.from(
      `HTTP/1.1 200 OK\r\n${extraHeaders}\r\nContent-Type: application/json\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n`,
      'latin1'
    ),
    chunkedGzipped,
  ]);
  const parsed = parseHttpResponse(rawHttp);
  assert.equal(parsed.statusCode, 200);
  assert.equal(parsed.headers['transfer-encoding'], 'chunked');
  assert.equal(parsed.headers['content-encoding'], 'gzip');
  assert.deepEqual(JSON.parse(parsed.body), payloadObj);

  // 1c. Deflate & Brotli decompression
  const deflated = zlib.deflateSync(jsonBuf);
  assert.equal(decompressBodyBuffer(deflated, 'deflate').toString('utf8'), jsonText);
  const brotli = zlib.brotliCompressSync(jsonBuf);
  assert.equal(decompressBodyBuffer(brotli, 'br').toString('utf8'), jsonText);
});

test('Fix #1 & #2: relayRequest sends Accept-Encoding: identity, de-chunks, and supports include_body + max_body_bytes', async () => {
  const largePayload = {
    bizCode: 10000,
    records: Array.from({ length: 180 }, (_, i) => ({
      id: i,
      label: `match-fixture-${i}`,
      score: `${i % 5}-${(i + 1) % 4}`,
    })),
  };
  const jsonBuf = Buffer.from(JSON.stringify(largePayload), 'utf8');
  assert.ok(jsonBuf.length > 8000, 'Expected test JSON payload > 8 KB');

  let seenRequest = '';
  const mockProxy = await startMockProxyServer((rawReq, socket) => {
    seenRequest = rawReq;
    const chunkedBody = toChunked(jsonBuf, 512);
    const resp = Buffer.concat([
      Buffer.from(
        'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n',
        'latin1'
      ),
      chunkedBody,
    ]);
    socket.end(resp);
  });

  try {
    const engine = getPoolEngine();
    const internal = engine as unknown as {
      allowPrivateRelay: boolean;
      proxies: Map<string, Record<string, unknown>>;
    };
    internal.allowPrivateRelay = true;
    internal.proxies.clear();
    const proxyId = `http://127.0.0.1:${mockProxy.port}`;
    internal.proxies.set(proxyId, {
      id: proxyId,
      protocol: 'http',
      host: '127.0.0.1',
      port: mockProxy.port,
      latency_ms: 40,
      success_count: 1,
      failure_count: 0,
      last_checked_at: new Date().toISOString(),
      last_leased_at: null,
      source: 'test',
      exit_ip: '127.0.0.1',
      anonymity: 'elite',
      country: 'US',
      has_auth: false,
      supports_https: false,
    });

    // Backward-compatible mode (no include_body)
    const previewOnly = await engine.relayRequest({
      target_url: 'http://127.0.0.1/api/large',
      method: 'GET',
      max_attempts: 1,
    });
    assert.match(seenRequest, /Accept-Encoding:\s*identity/i);
    assert.equal(previewOnly.status_code, 200);
    assert.equal(previewOnly.body_preview.length, 1500);
    assert.equal(previewOnly.body, undefined);
    assert.ok(previewOnly.body_preview.startsWith('{"bizCode":10000'));

    // Full untruncated body mode
    const full = await engine.relayRequest({
      target_url: 'http://127.0.0.1/api/large',
      method: 'GET',
      max_attempts: 1,
      include_body: true,
    });
    assert.equal(full.status_code, 200);
    assert.equal(full.body_truncated, false);
    assert.ok(full.body && full.body.length > 8000);
    assert.deepEqual(JSON.parse(full.body), largePayload);

    // Custom byte cap mode
    const capped = await engine.relayRequest({
      target_url: 'http://127.0.0.1/api/large',
      method: 'GET',
      max_attempts: 1,
      include_body: true,
      max_body_bytes: 2048,
    });
    assert.equal(capped.body_truncated, true);
    assert.ok(capped.body && Buffer.byteLength(capped.body, 'utf8') <= 2048);
  } finally {
    await mockProxy.close();
  }
});

test('Fix #3: leaseProxy prefers socks5/https for HTTPS targets and falls back cleanly', () => {
  const engine = getPoolEngine();
  const internal = engine as unknown as {
    proxies: Map<string, Record<string, unknown>>;
  };
  internal.proxies.clear();

  const now = new Date().toISOString();
  internal.proxies.set('http://10.0.0.1:8080', {
    id: 'http://10.0.0.1:8080',
    protocol: 'http',
    host: '10.0.0.1',
    port: 8080,
    latency_ms: 40, // Much faster than socks5
    success_count: 5,
    failure_count: 0,
    last_checked_at: now,
    last_leased_at: null,
    source: 'test',
    exit_ip: '198.51.100.1',
    anonymity: 'elite',
    country: 'US',
    has_auth: false,
    supports_https: false,
  });
  internal.proxies.set('socks5://10.0.0.2:1080', {
    id: 'socks5://10.0.0.2:1080',
    protocol: 'socks5',
    host: '10.0.0.2',
    port: 1080,
    latency_ms: 350,
    success_count: 5,
    failure_count: 0,
    last_checked_at: now,
    last_leased_at: null,
    source: 'test',
    exit_ip: '198.51.100.2',
    anonymity: 'elite',
    country: 'US',
    has_auth: false,
    supports_https: true,
  });

  // preferHttps: true must always choose socks5 over http while socks5 is available
  for (let i = 0; i < 15; i += 1) {
    const lease = engine.leaseProxy(undefined, undefined, undefined, { preferHttps: true });
    assert.ok(lease);
    assert.equal(lease.protocol, 'socks5');
  }

  // Fallback to http when socks5 is excluded
  const fallback = engine.leaseProxy(
    undefined,
    new Set(['socks5://10.0.0.2:1080']),
    undefined,
    { preferHttps: true }
  );
  assert.ok(fallback);
  assert.equal(fallback.protocol, 'http');

  // Explicit protocol filter still overrides preferHttps
  const explicitHttp = engine.leaseProxy(['http'], undefined, undefined, { preferHttps: true });
  assert.ok(explicitHttp);
  assert.equal(explicitHttp.protocol, 'http');
});

test('Fix #4a: retry_on_status rotates to another proxy without evicting the healthy proxy', async () => {
  const wafProxy = await startMockProxyServer((_req, socket) => {
    socket.end(
      'HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{"error":"waf_blocked"}'
    );
  });
  const okProxy = await startMockProxyServer((_req, socket) => {
    socket.end(
      'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{"ok":true,"via":"proxy-2"}'
    );
  });

  try {
    const engine = getPoolEngine();
    const internal = engine as unknown as {
      allowPrivateRelay: boolean;
      proxies: Map<string, Record<string, unknown>>;
    };
    internal.allowPrivateRelay = true;
    internal.proxies.clear();

    const now = new Date().toISOString();
    const wafId = `http://127.0.0.1:${wafProxy.port}`;
    const okId = `http://127.0.0.1:${okProxy.port}`;

    // Make WAF proxy dramatically faster so it's strongly preferred first, or test both orders cleanly
    internal.proxies.set(wafId, {
      id: wafId,
      protocol: 'http',
      host: '127.0.0.1',
      port: wafProxy.port,
      latency_ms: 25,
      success_count: 1,
      failure_count: 0,
      last_checked_at: now,
      last_leased_at: null,
      source: 'test',
      exit_ip: '127.0.0.1',
      anonymity: 'elite',
      country: 'US',
      has_auth: false,
    });
    internal.proxies.set(okId, {
      id: okId,
      protocol: 'http',
      host: '127.0.0.1',
      port: okProxy.port,
      latency_ms: 5000,
      success_count: 1,
      failure_count: 0,
      last_checked_at: now,
      last_leased_at: null,
      source: 'test',
      exit_ip: '127.0.0.1',
      anonymity: 'elite',
      country: 'DE',
      has_auth: false,
    });

    const result = await engine.relayRequest({
      target_url: 'http://127.0.0.1/protected-api',
      method: 'GET',
      max_attempts: 3,
      retry_on_status: [403, 429, 503],
      include_body: true,
    });

    assert.equal(result.status_code, 200);
    assert.equal(result.proxy_id, okId);
    assert.deepEqual(result.evicted_proxies, []);
    assert.deepEqual(JSON.parse(result.body || '{}'), { ok: true, via: 'proxy-2' });
    // WAF-blocked proxy MUST still remain in the healthy pool (not evicted!)
    assert.equal(internal.proxies.has(wafId), true);
    assert.equal(internal.proxies.has(okId), true);
  } finally {
    await wafProxy.close();
    await okProxy.close();
  }
});

test('Fix #4b: extractExitInfo & lookupIpCountry populate ISO-2 country metadata', async () => {
  assert.deepEqual(extractExitInfo('{"ip":"203.0.113.5","country":"us"}'), {
    exitIp: '203.0.113.5',
    country: 'US',
  });
  assert.deepEqual(extractExitInfo('{"origin":"198.51.100.9","countryCode":"de"}'), {
    exitIp: '198.51.100.9',
    country: 'DE',
  });
  assert.deepEqual(extractExitInfo('fl=12f\nip=1.1.1.1\nloc=AU\ntls=TLSv1.3\n'), {
    exitIp: '1.1.1.1',
    country: 'AU',
  });

  // Private IPs return null immediately without outbound call
  assert.equal(await lookupIpCountry('127.0.0.1'), null);
  assert.equal(await lookupIpCountry('not-an-ip'), null);

  // Public IP GeoIP lookup (cached on second call)
  const cc = await lookupIpCountry('1.1.1.1');
  if (cc !== null) {
    assert.match(cc, /^[A-Z]{2}$/);
    const t0 = Date.now();
    const cached = await lookupIpCountry('1.1.1.1');
    assert.equal(cached, cc);
    assert.ok(Date.now() - t0 < 50, 'Expected cached GeoIP lookup < 50ms');
  }
});

test('Multi-key: regular users capped at 5 revocable active keys, Admin unlimited', () => {
  const engine = getPoolEngine();
  engine.updateConfig({ tenant_mode: 'team', charge_for_team_mode: false });

  // 1. Create regular user account (starts with 1 Primary Key)
  const created = engine.selfServiceTenantKey(
    `multikey_${Date.now()}`,
    'secretpass123',
    'Multi Key User'
  );
  const userPrincipal = engine.authenticateToken(created.api_key, false);
  assert.ok(userPrincipal && userPrincipal.role === 'tenant');

  // Create 4 more keys -> total 5 active keys allowed
  const extraSecrets: Array<{ id: string; secret: string }> = [];
  for (let i = 2; i <= 5; i += 1) {
    const res = engine.createApiKey(userPrincipal, `App ${i}`);
    assert.equal(res.active_count, i);
    assert.equal(res.max_active_keys, 5);
    assert.ok(engine.authenticateToken(res.api_key, false)?.tenantId === userPrincipal.tenantId);
    extraSecrets.push({ id: res.key.id, secret: res.api_key });
  }

  // 6th active key MUST be rejected for regular user
  assert.throws(
    () => engine.createApiKey(userPrincipal, 'App 6 Over Limit'),
    /Maximum of 5 active API keys/
  );

  // Revoke App 2 -> App 2 immediately fails auth, sibling keys still work, and slot reopens!
  const revokedList = engine.revokeApiKey(userPrincipal, extraSecrets[0].id);
  assert.equal(revokedList.active_count, 4);
  assert.equal(engine.authenticateToken(extraSecrets[0].secret, false), null);
  assert.ok(engine.authenticateToken(extraSecrets[1].secret, false));

  // Now creating a replacement 5th active key succeeds
  const replacement = engine.createApiKey(userPrincipal, 'App 6 Replacement');
  assert.equal(replacement.active_count, 5);
  assert.ok(engine.authenticateToken(replacement.api_key, false));

  // 2. Admin can create >5 unlimited revocable app keys and revoke individually
  const adminPrincipal = { role: 'admin' as const, tenantId: null, name: 'admin', isMasterAdmin: true };
  const adminKeys: Array<{ id: string; secret: string }> = [];
  for (let i = 1; i <= 7; i += 1) {
    const k = engine.createApiKey(adminPrincipal, `Admin Platform ${i}`);
    assert.equal(k.max_active_keys, null);
    assert.ok(engine.authenticateToken(k.api_key, false)?.role === 'admin');
    // Admin app keys cannot bypass master-only admin routes
    assert.equal(engine.authenticateToken(k.api_key, true), null);
    adminKeys.push({ id: k.key.id, secret: k.api_key });
  }
  assert.ok(adminKeys.length === 7);

  // Revoke one admin key -> immediately rejected, others stay active
  engine.revokeApiKey(adminPrincipal, adminKeys[0].id);
  assert.equal(engine.authenticateToken(adminKeys[0].secret, false), null);
  assert.ok(engine.authenticateToken(adminKeys[6].secret, false)?.role === 'admin');
});

