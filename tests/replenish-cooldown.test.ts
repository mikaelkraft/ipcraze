import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_REPLENISH_COOLDOWN_SEC,
  getPoolEngine,
  VISITOR_REPLENISH_COOLDOWN_SEC,
} from '../lib/proxy-pool-engine';

test('visitors are rate-limited to 1 manual replenish every 2 hours while admin gets 5 minutes', () => {
  process.env.STATE_FILE_PATH = '';
  const engine = getPoolEngine();
  const baseMs = 1_760_000_000_000;

  assert.equal(VISITOR_REPLENISH_COOLDOWN_SEC, 7200);
  assert.equal(ADMIN_REPLENISH_COOLDOWN_SEC, 300);

  // 1. Visitor first click is allowed
  const firstVisitor = engine.checkReplenishCooldown(null, '203.0.113.55', baseMs);
  assert.equal(firstVisitor.allowed, true);
  assert.equal(firstVisitor.cooldownSec, 7200);

  engine.recordReplenishCooldown(null, '203.0.113.55', baseMs);

  // 2. Visitor clicking again 10 seconds later is blocked for ~7190s (2h window)
  const blockedVisitor = engine.checkReplenishCooldown(null, '203.0.113.55', baseMs + 10_000);
  assert.equal(blockedVisitor.allowed, false);
  assert.equal(blockedVisitor.retryAfterSec, 7190);
  assert.match(blockedVisitor.detail || '', /2 hours/i);

  // 3. Even 1h 59m later, visitor is still blocked
  const stillBlocked = engine.checkReplenishCooldown(null, '203.0.113.55', baseMs + 7140_000);
  assert.equal(stillBlocked.allowed, false);
  assert.equal(stillBlocked.retryAfterSec, 60);

  // 4. After full 2 hours, visitor is allowed again
  const allowedAfter2h = engine.checkReplenishCooldown(null, '203.0.113.55', baseMs + 7200_000);
  assert.equal(allowedAfter2h.allowed, true);

  // 5. Admin on the same IP is NOT blocked by visitor cooldown and has a 5-minute cooldown
  const adminPrincipal = { role: 'admin' as const, tenantId: null, name: 'Admin' };
  const firstAdmin = engine.checkReplenishCooldown(adminPrincipal, '203.0.113.55', baseMs + 10_000);
  assert.equal(firstAdmin.allowed, true);
  assert.equal(firstAdmin.cooldownSec, 300);

  engine.recordReplenishCooldown(adminPrincipal, '203.0.113.55', baseMs + 10_000);

  // 6. Admin clicking again 1 minute later is blocked for 240s (4m)
  const blockedAdmin = engine.checkReplenishCooldown(adminPrincipal, '203.0.113.55', baseMs + 70_000);
  assert.equal(blockedAdmin.allowed, false);
  assert.equal(blockedAdmin.retryAfterSec, 240);
  assert.match(blockedAdmin.detail || '', /5 minutes/i);

  // 7. Admin is allowed again after 5 minutes
  const allowedAdminAfter5m = engine.checkReplenishCooldown(
    adminPrincipal,
    '203.0.113.55',
    baseMs + 310_000
  );
  assert.equal(allowedAdminAfter5m.allowed, true);
});
