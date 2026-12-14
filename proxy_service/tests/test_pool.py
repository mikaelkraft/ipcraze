import asyncio
import tempfile
from pathlib import Path

import pytest

from ipcraze.config import Settings
from ipcraze.gateway import ForwardProxyGateway
from ipcraze.models import PoolConfigUpdate, RelayRequest
from ipcraze.pool import ProxyPoolManager
from ipcraze.security import BoundedRateLimiter, validate_discord_webhook_url, validate_outbound_url


@pytest.mark.asyncio
async def test_lease_evict_and_tenant_revocation():
    cfg = Settings(
        proxy_pool_api_key="test_admin_secret",
        min_pool_size=1,
        state_db_path="",
        health_sweep_interval_sec=0,
    )
    mgr = ProxyPoolManager(cfg)
    await mgr.startup()

    try:
        imported = await mgr.import_proxies(
            ["http://198.51.100.10:8080", "socks5://203.0.113.20:1080", "socks4://203.0.113.21:1080"],
            validate_now=False,
        )
        assert imported.added == 3

        lease = mgr.lease_proxy(session_id="checkout-flow-1")
        assert lease is not None
        assert lease.session_id == "checkout-flow-1"

        # Sticky session returns the exact same proxy while healthy
        lease2 = mgr.lease_proxy(session_id="checkout-flow-1")
        assert lease2 is not None
        assert lease2.proxy_id == lease.proxy_id

        evicted = mgr.evict_proxy(lease.proxy_id, reason="unit_test")
        assert evicted.evicted is True
        assert evicted.remaining_healthy == 2

        # Multi-tenant issuance and eviction
        mgr.update_config(PoolConfigUpdate(tenant_mode="team"))
        issued = mgr.issue_tenant_key("scraper-bot")
        assert mgr.authenticate_token(issued.api_key) is not None

        mgr.evict_tenant(issued.tenant.id, "abuse")
        assert mgr.authenticate_token(issued.api_key) is None

        mgr.restore_tenant(issued.tenant.id)
        assert mgr.authenticate_token(issued.api_key) is not None
    finally:
        await mgr.shutdown()


@pytest.mark.asyncio
async def test_sqlite_persistence_and_auth_masking():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_file = str(Path(tmpdir) / "state.db")
        cfg = Settings(
            proxy_pool_api_key="test_admin_secret",
            state_db_path=db_file,
            health_sweep_interval_sec=0,
        )
        mgr = ProxyPoolManager(cfg)
        await mgr.startup()
        mgr.update_config(
            PoolConfigUpdate(
                tenant_mode="team",
                telegram_bot_token="123456:ABCDEF_SECRET",
                telegram_chat_id="-10012345",
                discord_webhook_url="https://discord.com/api/webhooks/1234/secret-token",
            ),
            is_admin=True,
        )
        minted = mgr.self_service_tenant_key("persist_user", "pass1234", "Persist Bot")
        await mgr.import_proxies(["http://alice:pw@198.51.100.55:8080"], validate_now=False)

        # Public snapshot never leaks upstream proxy auth or Telegram/Discord tokens
        public_snap = mgr.get_snapshot(is_admin=False)
        assert public_snap.config.telegram_configured is True
        assert public_snap.config.discord_configured is True
        assert public_snap.config.telegram_bot_token_masked == ""
        assert public_snap.config.discord_webhook_masked == ""
        assert public_snap.proxies[0].has_auth is True
        assert "alice:pw@" not in public_snap.proxies[0].id

        # Lease returns full proxy_url with credentials for authorized callers
        lease = mgr.lease_proxy()
        assert lease is not None
        assert "alice:pw@198.51.100.55:8080" in lease.proxy_url
        await mgr.shutdown()

        # Reload fresh manager from SQLite
        mgr2 = ProxyPoolManager(cfg)
        await mgr2.startup()
        try:
            assert mgr2.tenant_mode == "team"
            assert mgr2.authenticate_token(minted.api_key) is not None
            assert "http://198.51.100.55:8080" in mgr2._proxies
            assert mgr2.get_proxy_auth("http://198.51.100.55:8080") == ("alice", "pw")
            assert "ipcraze_healthy_proxies 1" in mgr2.render_prometheus_metrics()
        finally:
            await mgr2.shutdown()


@pytest.mark.asyncio
async def test_ssrf_guard_and_rate_limiter():
    with pytest.raises(ValueError):
        await validate_outbound_url("http://127.0.0.1:8000/admin")
    with pytest.raises(ValueError):
        await validate_outbound_url("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(ValueError):
        await validate_outbound_url("http://localhost:3000/")
    with pytest.raises(ValueError):
        validate_discord_webhook_url("https://evil.example.com/api/webhooks/1/2")

    assert validate_discord_webhook_url("https://discord.com/api/webhooks/1/abc").startswith(
        "https://discord.com/api/webhooks/"
    )

    cfg = Settings(proxy_pool_api_key="test_admin_secret", state_db_path="", health_sweep_interval_sec=0)
    mgr = ProxyPoolManager(cfg)
    await mgr.startup()
    try:
        with pytest.raises(ValueError):
            await mgr.relay_request(RelayRequest(target_url="http://10.0.0.5/internal"))
    finally:
        await mgr.shutdown()

    limiter = BoundedRateLimiter(max_buckets=100)
    assert limiter.check("ten_1", limit=2)[0] is True
    assert limiter.check("ten_1", limit=2)[0] is True
    allowed, retry = limiter.check("ten_1", limit=2)
    assert allowed is False
    assert retry >= 1


@pytest.mark.asyncio
async def test_gateway_auth_rejection():
    cfg = Settings(
        proxy_pool_api_key="test_admin_secret",
        state_db_path="",
        health_sweep_interval_sec=0,
    )
    mgr = ProxyPoolManager(cfg)
    gw = ForwardProxyGateway(mgr, host="127.0.0.1", port=0)
    await mgr.startup()
    await gw.start()
    try:
        reader, writer = await asyncio.open_connection("127.0.0.1", gw.bound_port)
        writer.write(b"CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n")
        await writer.drain()
        resp = await asyncio.wait_for(reader.read(1024), timeout=3.0)
        assert b"407 Proxy Authentication Required" in resp
        writer.close()
        await writer.wait_closed()
    finally:
        await gw.stop()
        await mgr.shutdown()


@pytest.mark.asyncio
async def test_echo_mode_auto_and_source_hiding():
    cfg = Settings(proxy_pool_api_key="test_admin_secret", state_db_path="", health_sweep_interval_sec=0)
    mgr = ProxyPoolManager(cfg)

    assert mgr._resolve_echo_url("http").startswith("http://")
    assert mgr._resolve_echo_url("https").startswith("https://")
    assert mgr._resolve_echo_url("socks5").startswith("https://")

    view = mgr.get_config_view(is_admin=True)
    assert view.expose_sources is False
    assert view.hidden_source_count > 0
    assert len(view.enabled_sources) == 0

    mgr.enabled_sources = []
    mgr.reinject_default_sources(is_admin=True)
    assert mgr.get_config_view(is_admin=True).hidden_source_count > 0


@pytest.mark.asyncio
async def test_tenant_manual_source_reinject_and_admin_masking():
    cfg = Settings(proxy_pool_api_key="test_admin_secret", state_db_path="", health_sweep_interval_sec=0)
    mgr = ProxyPoolManager(cfg)
    mgr.update_config(PoolConfigUpdate(tenant_mode="team", expose_sources=True), is_admin=True)

    tenant_snapshot = mgr.get_snapshot(is_admin=False)
    assert tenant_snapshot.config.expose_sources is False
    assert tenant_snapshot.config.hidden_source_count > 0
    assert len(tenant_snapshot.config.enabled_sources) == 0

    admin_snapshot = mgr.get_snapshot(is_admin=True)
    assert admin_snapshot.config.expose_sources is True
    assert len(admin_snapshot.config.enabled_sources) > 0

    minted = mgr.self_service_tenant_key("bob", "pass1234", "Bob Scraper")
    with pytest.raises(PermissionError):
        mgr.reinject_default_sources(is_admin=False, owner_key=minted.tenant.id)

    custom_url = "https://custom.example.com/proxies.txt"
    mgr.update_config(
        PoolConfigUpdate(enabled_sources=[custom_url]),
        is_admin=False,
        owner_key=minted.tenant.id,
    )
    assert custom_url in mgr.get_config_view(is_admin=False).enabled_sources

    mgr.update_config(
        PoolConfigUpdate(enabled_sources=[]),
        is_admin=False,
        owner_key=minted.tenant.id,
    )
    assert custom_url not in mgr.get_config_view(is_admin=False).enabled_sources

    restored_view = mgr.reinject_default_sources(is_admin=False, owner_key=minted.tenant.id)
    assert custom_url in restored_view.enabled_sources
    assert restored_view.expose_sources is False
    assert restored_view.hidden_source_count > 0


@pytest.mark.asyncio
async def test_self_service_scoping_and_inactivity_prune():
    from datetime import timedelta
    from ipcraze.pool import _utcnow

    cfg = Settings(proxy_pool_api_key="test_admin_secret", state_db_path="", health_sweep_interval_sec=0)
    mgr = ProxyPoolManager(cfg)
    mgr.update_config(PoolConfigUpdate(tenant_mode="team", inactive_ttl_days=90))

    minted = mgr.self_service_tenant_key("alice", "pass1234", "Alice Bot")
    assert minted.action == "created"
    assert mgr.authenticate_token(minted.api_key) is not None

    with pytest.raises(PermissionError):
        mgr.self_service_tenant_key("alice", "wrongpass")

    rotated = mgr.self_service_tenant_key("alice", "pass1234")
    assert rotated.action == "rotated"
    assert mgr.authenticate_token(minted.api_key) is None
    assert mgr.authenticate_token(rotated.api_key) is not None

    state = mgr._tenants_by_id[rotated.tenant.id]
    state.record.created_at = _utcnow() - timedelta(days=91)
    state.record.last_used_at = None
    state.record.success_count = 0

    pruned = mgr.purge_inactive_tenants(force=False)
    assert pruned.evicted_count == 1
    assert mgr.authenticate_token(rotated.api_key) is None


@pytest.mark.asyncio
async def test_security_hardening_scrypt_headers_and_ip_rate_limit():
    cfg = Settings(
        proxy_pool_api_key="test_admin_secret",
        state_db_path="",
        health_sweep_interval_sec=0,
        self_service_rpm_limit=2,
    )
    mgr = ProxyPoolManager(cfg)
    mgr.update_config(PoolConfigUpdate(tenant_mode="team"))

    # Passcodes are stored with scrypt$ rather than plain SHA-256
    minted = mgr.self_service_tenant_key("sec_user", "strong-pass-99")
    stored = mgr._tenants_by_id[minted.tenant.id]
    assert stored.passcode_hash is not None
    assert stored.passcode_hash.startswith("scrypt$")

    # Rotating user_id from the same IP still trips the IP-wide self-service bucket
    assert mgr.check_self_service_rate_limit("203.0.113.5", "bot_a")[0] is True
    assert mgr.check_self_service_rate_limit("203.0.113.5", "bot_b")[0] is True
    blocked, retry = mgr.check_self_service_rate_limit("203.0.113.5", "bot_c")
    assert blocked is False
    assert retry >= 1

    # Relay rejects CRLF header injection
    await mgr.startup()
    try:
        with pytest.raises(ValueError):
            await mgr.relay_request(
                RelayRequest(
                    target_url="https://example.com",
                    headers={"X-Test": "ok\r\nX-Injected: bad"},
                )
            )
    finally:
        await mgr.shutdown()

    # Gateway rejects malformed CONNECT ports and enforces auth rate limits
    gw = ForwardProxyGateway(mgr, host="127.0.0.1", port=0, max_connections=10)
    await mgr.startup()
    await gw.start()
    try:
        import base64

        token = base64.b64encode(b"admin:test_admin_secret").decode("ascii")
        reader, writer = await asyncio.open_connection("127.0.0.1", gw.bound_port)
        writer.write(
            f"CONNECT example.com:99999 HTTP/1.1\r\nHost: example.com:99999\r\nProxy-Authorization: Basic {token}\r\n\r\n".encode(
                "ascii"
            )
        )
        await writer.drain()
        resp = await asyncio.wait_for(reader.read(1024), timeout=3.0)
        assert b"400 Bad Request" in resp
        writer.close()
        await writer.wait_closed()
    finally:
        await gw.stop()
        await mgr.shutdown()

