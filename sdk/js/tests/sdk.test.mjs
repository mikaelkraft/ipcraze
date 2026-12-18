import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

import {
  DEFAULT_API_BASE,
  IPcrazeClient,
  IPcrazeError,
  createIPcrazeClient,
  normalizeApiBase,
} from '../dist/esm/index.js';

const require = createRequire(import.meta.url);

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
  });
}

test('normalizeApiBase handles origins, /api/v1, /v1, and trailing slashes', () => {
  assert.equal(normalizeApiBase('https://ipcraze.onrender.com'), 'https://ipcraze.onrender.com/api/v1');
  assert.equal(normalizeApiBase('https://ipcraze.onrender.com/'), 'https://ipcraze.onrender.com/api/v1');
  assert.equal(normalizeApiBase('https://ipcraze.onrender.com/api/v1/'), 'https://ipcraze.onrender.com/api/v1');
  assert.equal(normalizeApiBase('http://localhost:8000/v1/'), 'http://localhost:8000/v1');
  assert.equal(normalizeApiBase(''), process.env.IPCRAZE_API_BASE?.trim() || DEFAULT_API_BASE);
});

test('relayJson sends include_body=true, JSON body serialization, and parses decoded JSON', async () => {
  let capturedUrl = '';
  let capturedInit = null;

  const client = createIPcrazeClient({
    apiBase: 'https://example.ipcraze.test',
    apiKey: 'ipt_test_secret_key',
    fetch: async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return jsonResponse({
        status_code: 200,
        proxy_id: 'socks5:1.2.3.4:1080',
        proxy_url: 'socks5://1.2.3.4:1080',
        latency_ms: 142,
        attempts: 1,
        evicted_proxies: [],
        headers: { 'content-type': 'application/json' },
        body_preview: '{"ok":true,"origin":"1.2.3.4"}',
        body: '{"ok":true,"origin":"1.2.3.4"}',
        body_truncated: false,
      });
    },
  });

  const { data, relay } = await client.relayJson('https://httpbin.org/post', {
    method: 'POST',
    json: { hello: 'world' },
    retry_on_status: [403, 429, 503],
    country: 'US',
  });

  assert.equal(capturedUrl, 'https://example.ipcraze.test/api/v1/relay');
  assert.equal(capturedInit.method, 'POST');
  assert.equal(capturedInit.headers.Authorization, 'Bearer ipt_test_secret_key');

  const sentPayload = JSON.parse(capturedInit.body);
  assert.equal(sentPayload.target_url, 'https://httpbin.org/post');
  assert.equal(sentPayload.method, 'POST');
  assert.equal(sentPayload.include_body, true);
  assert.equal(sentPayload.body, '{"hello":"world"}');
  assert.equal(sentPayload.headers['Content-Type'], 'application/json');
  assert.equal(sentPayload.headers.Accept, 'application/json');
  assert.deepEqual(sentPayload.retry_on_status, [403, 429, 503]);
  assert.equal(sentPayload.country, 'US');

  assert.deepEqual(data, { ok: true, origin: '1.2.3.4' });
  assert.equal(relay.proxy_id, 'socks5:1.2.3.4:1080');
});

test('relayJson throws IPcrazeError if response body was truncated', async () => {
  const client = new IPcrazeClient({
    apiBase: 'https://example.ipcraze.test/api/v1',
    apiKey: 'ipt_test',
    fetch: async () =>
      jsonResponse({
        status_code: 200,
        proxy_id: 'p1',
        proxy_url: 'socks5://1.2.3.4:1080',
        latency_ms: 90,
        attempts: 1,
        evicted_proxies: [],
        headers: {},
        body_preview: '{"cut_off":',
        body: '{"cut_off":',
        body_truncated: true,
      }),
  });

  await assert.rejects(
    () => client.relayJson('https://api.example.com/huge.json'),
    (err) => err instanceof IPcrazeError && /truncated/i.test(err.detail)
  );
});

test('retries automatically on HTTP 429 honoring Retry-After', async () => {
  let calls = 0;
  const client = createIPcrazeClient({
    apiBase: 'https://example.ipcraze.test/api/v1',
    apiKey: 'ipt_test',
    maxRateLimitRetries: 2,
    fetch: async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse({ detail: 'Rate limit exceeded' }, 429, { 'retry-after': '0' });
      }
      return jsonResponse({
        proxy_id: 'socks5:5.6.7.8:1080',
        proxy_url: 'socks5://5.6.7.8:1080',
        protocol: 'socks5',
        host: '5.6.7.8',
        port: 1080,
        latency_ms: 88,
        exit_ip: '5.6.7.8',
        anonymity: 'elite',
        country: 'DE',
        supports_https: true,
        session_id: null,
        remaining_healthy: 18,
      });
    },
  });

  const lease = await client.lease({ prefer_https: true, country: 'DE' });
  assert.equal(calls, 2);
  assert.equal(lease.proxy_id, 'socks5:5.6.7.8:1080');
  assert.equal(lease.country, 'DE');
});

test('withStickySession propagates consistent session_id across lease and relay', async () => {
  const seenSessions = [];
  const client = createIPcrazeClient({
    apiBase: 'https://example.ipcraze.test/api/v1',
    apiKey: 'ipt_test',
    fetch: async (url, init) => {
      const payload = JSON.parse(init.body);
      seenSessions.push(payload.session_id);
      if (String(url).endsWith('/lease')) {
        return jsonResponse({
          proxy_id: 'p1',
          proxy_url: 'socks5://1.1.1.1:1080',
          protocol: 'socks5',
          host: '1.1.1.1',
          port: 1080,
          latency_ms: 50,
          exit_ip: '1.1.1.1',
          anonymity: 'elite',
          country: 'US',
          session_id: payload.session_id,
          remaining_healthy: 10,
        });
      }
      return jsonResponse({
        status_code: 200,
        proxy_id: 'p1',
        proxy_url: 'socks5://1.1.1.1:1080',
        latency_ms: 55,
        attempts: 1,
        evicted_proxies: [],
        headers: {},
        body_preview: 'ok',
        body: 'ok',
        body_truncated: false,
      });
    },
  });

  const sticky = client.withStickySession('job-alpha');
  assert.equal(sticky.sessionId, 'job-alpha');
  await sticky.lease();
  const res = await sticky.relayText('https://example.com');
  assert.equal(res.text, 'ok');
  assert.deepEqual(seenSessions, ['job-alpha', 'job-alpha']);
});

test('keys API (list, create, revoke) and health endpoint resolve correctly', async () => {
  const requests = [];
  const client = createIPcrazeClient({
    apiBase: 'https://example.ipcraze.test/api/v1',
    apiKey: 'ipa_admin_key',
    fetch: async (url, init) => {
      requests.push({ url: String(url), method: init.method });
      if (String(url).endsWith('/api/health')) {
        return jsonResponse({ status: 'ok', service: 'ipcraze' });
      }
      if (String(url).endsWith('/keys') && init.method === 'GET') {
        return jsonResponse({ role: 'admin', owner_label: 'Admin', max_active_keys: null, active_count: 1, keys: [] });
      }
      if (String(url).endsWith('/keys') && init.method === 'POST') {
        return jsonResponse(
          {
            key: { id: 'key_123', label: 'Worker A', key_prefix: 'ipa_abc', created_at: '2026-12-18T00:00:00Z', last_used_at: null, revoked_at: null, status: 'active' },
            api_key: 'ipa_secret_value',
            active_count: 2,
            max_active_keys: null,
          },
          201
        );
      }
      if (String(url).includes('/keys/key_123') && init.method === 'DELETE') {
        return jsonResponse({ id: 'key_123', label: 'Worker A', key_prefix: 'ipa_abc', created_at: '2026-12-18T00:00:00Z', last_used_at: null, revoked_at: '2026-12-18T01:00:00Z', status: 'revoked' });
      }
      return jsonResponse({ detail: 'not found' }, 404);
    },
  });

  const health = await client.health();
  assert.equal(health.status, 'ok');

  const listed = await client.keys.list();
  assert.equal(listed.role, 'admin');

  const created = await client.keys.create('Worker A');
  assert.equal(created.api_key, 'ipa_secret_value');

  const revoked = await client.keys.revoke('key_123');
  assert.equal(revoked.status, 'revoked');

  assert.deepEqual(requests, [
    { url: 'https://example.ipcraze.test/api/health', method: 'GET' },
    { url: 'https://example.ipcraze.test/api/v1/keys', method: 'GET' },
    { url: 'https://example.ipcraze.test/api/v1/keys', method: 'POST' },
    { url: 'https://example.ipcraze.test/api/v1/keys/key_123', method: 'DELETE' },
  ]);
});

test('CommonJS build loads cleanly via require()', () => {
  const cjs = require('../dist/cjs/index.js');
  assert.equal(typeof cjs.createIPcrazeClient, 'function');
  assert.equal(typeof cjs.IPcrazeClient, 'function');
  assert.equal(typeof cjs.IPcrazeError, 'function');
  const client = cjs.createIPcrazeClient({ apiBase: 'https://example.com' });
  assert.equal(client.apiBase, 'https://example.com/api/v1');
});
