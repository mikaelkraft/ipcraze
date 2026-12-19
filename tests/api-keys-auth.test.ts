import assert from 'node:assert/strict';
import test from 'node:test';
import { getPoolEngine } from '../lib/proxy-pool-engine';

test('ipa_ admin app keys work for API consumption routes and stay scoped off master-admin routes', () => {
  process.env.STATE_FILE_PATH = '';
  const engine = getPoolEngine();
  const master = { role: 'admin' as const, tenantId: null, name: 'admin', isMasterAdmin: true };

  // Create an Admin App Key (ipa_...)
  const created = engine.createApiKey(master, 'Scores App Test');
  assert.match(created.api_key, /^ipa_[0-9a-f]{40}$/);

  // 1. Works for API routes (requireAdmin = false): /relay, /proxies/lease, /proxies/evict, /pool
  const principal = engine.authenticateToken(created.api_key, false);
  assert.ok(principal);
  assert.equal(principal.role, 'admin');
  assert.equal(principal.isMasterAdmin, false);
  assert.equal(principal.keyId, created.key.id);

  // 2. Blocked on destructive master-admin routes (requireAdmin = true)
  const adminPrincipal = engine.authenticateToken(created.api_key, true);
  assert.equal(adminPrincipal, null);

  // 3. Cannot mint additional admin app keys
  assert.throws(
    () => engine.createApiKey(principal, 'Nested Key'),
    /master admin key/i
  );

  // 4. Revoking the key immediately invalidates it
  engine.revokeApiKey(master, created.key.id);
  assert.equal(engine.authenticateToken(created.api_key, false), null);
});
