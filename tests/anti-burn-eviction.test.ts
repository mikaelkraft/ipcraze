import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PROXY_SOURCES,
  EVICT_QUORUM_REQUIRED,
  getPoolEngine,
} from '../lib/proxy-pool-engine';

test('anti-burn eviction requires 3 distinct callers before globally evicting a healthy proxy', () => {
  process.env.STATE_FILE_PATH = '';
  const engine = getPoolEngine();
  assert.ok(DEFAULT_PROXY_SOURCES.length >= 18);
  assert.equal(EVICT_QUORUM_REQUIRED, 3);

  // Seed a healthy proxy directly into the pool via internal map for isolated unit testing
  const proxyId = 'socks5://198.51.100.77:1080';
  const proxyMap = (engine as unknown as { proxies: Map<string, Record<string, unknown>> }).proxies;
  proxyMap.set(proxyId, {
    id: proxyId,
    protocol: 'socks5',
    host: '198.51.100.77',
    port: 1080,
    latency_ms: 120,
    success_count: 5,
    failure_count: 0,
    last_checked_at: new Date().toISOString(),
    last_leased_at: null,
    source: 'unit-test',
    exit_ip: '198.51.100.77',
    anonymity: 'elite',
    country: 'US',
    has_auth: false,
    supports_https: true,
  });

  // 1. Single app reporting twice must NOT globally evict the proxy
  const r1 = engine.reportProxyEviction(proxyId, 'site_blocked', { reporterKey: 'app_one' });
  assert.equal(r1.evicted, false);
  assert.equal(r1.deferred, true);
  assert.equal(r1.reports_count, 1);
  assert.equal(r1.reports_required, 3);
  assert.ok(proxyMap.has(proxyId));

  const r1Repeat = engine.reportProxyEviction(proxyId, 'site_blocked_again', {
    reporterKey: 'app_one',
  });
  assert.equal(r1Repeat.evicted, false);
  assert.equal(r1Repeat.reports_count, 1); // deduplicated per reporter
  assert.ok(proxyMap.has(proxyId));

  // 2. Second distinct app reporting still defers global eviction (2/3)
  const r2 = engine.reportProxyEviction(proxyId, 'timeout', { reporterKey: 'app_two' });
  assert.equal(r2.evicted, false);
  assert.equal(r2.deferred, true);
  assert.equal(r2.reports_count, 2);
  assert.ok(proxyMap.has(proxyId));

  // 3. Third distinct app hits quorum (3/3) -> globally evicted & quarantined
  const r3 = engine.reportProxyEviction(proxyId, 'conn_reset', { reporterKey: 'app_three' });
  assert.equal(r3.evicted, true);
  assert.equal(r3.deferred, false);
  assert.equal(r3.reports_count, 3);
  assert.equal(proxyMap.has(proxyId), false);
});
