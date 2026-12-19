from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import hmac
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware

from . import __version__
from .config import DEFAULT_PROXY_SOURCES, settings
from .gateway import ForwardProxyGateway
from .models import (
    AlertTestResponse,
    ApiKeyCreateRequest,
    ApiKeyCreateResponse,
    ApiKeyListResponse,
    CsvLedgerRow,
    EvictRequest,
    EvictResponse,
    ImportProxiesRequest,
    ImportProxiesResponse,
    LeaseRequest,
    LeaseResponse,
    PoolConfigUpdate,
    PoolConfigView,
    PoolSnapshot,
    ProbeRequest,
    ProbeResponse,
    ReinstatementCompleteRequest,
    ReinstatementRequest,
    ReinstatementRequestResponse,
    RelayRequest,
    RelayResponse,
    TenantCreateRequest,
    TenantCreateResponse,
    TenantEvictRequest,
    TenantPruneResponse,
    TenantRecord,
    TenantSelfServiceRequest,
)
from .pool import AuthPrincipal, PaymentRequiredError, pool_manager
from .security import validate_outbound_url

proxy_gateway = ForwardProxyGateway(
    pool_manager,
    host=settings.proxy_gateway_host,
    port=settings.proxy_gateway_port,
)
pool_manager.gateway_active_connections_fn = lambda: proxy_gateway.active_connections
pool_manager.gateway_port_fn = (
    lambda: proxy_gateway.bound_port if settings.proxy_gateway_enabled else 0
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await pool_manager.startup()
    if settings.proxy_gateway_enabled:
        await proxy_gateway.start()
    try:
        yield
    finally:
        await proxy_gateway.stop()
        await pool_manager.shutdown()


app = FastAPI(
    title="IPcraze Rotating Proxy Pool",
    version=__version__,
    description="Self-hosted high-concurrency rotating proxy pool microservice.",
    lifespan=lifespan,
)

origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()] or ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _extract_bearer(authorization: str | None) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization Bearer header",
        )
    return authorization[7:].strip()


def require_auth(authorization: str | None = Header(default=None)) -> AuthPrincipal:
    token = _extract_bearer(authorization)
    principal = pool_manager.authenticate_token(token, require_admin=False)
    if principal is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or evicted API key",
        )
    allowed, retry_after = pool_manager.check_principal_rate_limit(principal)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Tenant RPM limit exceeded; retry in {retry_after}s",
            headers={"Retry-After": str(retry_after)},
        )
    return principal


def require_admin(authorization: str | None = Header(default=None)) -> AuthPrincipal:
    token = _extract_bearer(authorization)
    principal = pool_manager.authenticate_token(token, require_admin=True)
    if principal is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin PROXY_POOL_API_KEY required",
        )
    return principal


@app.get("/health")
async def health() -> dict[str, str | int | bool]:
    return {
        "status": "ok",
        "service": "ipcraze",
        "version": __version__,
        "gateway_enabled": settings.proxy_gateway_enabled,
        "gateway_port": proxy_gateway.bound_port if settings.proxy_gateway_enabled else 0,
    }


@app.get("/metrics")
async def prometheus_metrics() -> Response:
    return Response(
        content=pool_manager.render_prometheus_metrics(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )


def _authorize_cron(x_cron_secret: str | None, authorization: str | None) -> None:
    token = (x_cron_secret or "").strip()
    if not token and authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized cron request. Provide X-Cron-Secret or Authorization: Bearer <CRON_SECRET> header.",
        )
    configured = settings.cron_secret.strip()
    if configured and hmac.compare_digest(token, configured):
        return
    if pool_manager.authenticate_token(token, require_admin=True) is not None:
        return
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Unauthorized cron request. Provide X-Cron-Secret or Authorization: Bearer <CRON_SECRET> header.",
    )


@app.api_route("/v1/cron", methods=["GET", "POST"])
async def run_cron(
    mode: str = "sweep",
    x_cron_secret: str | None = Header(default=None, alias="X-Cron-Secret"),
    authorization: str | None = Header(default=None),
) -> dict[str, object]:
    _authorize_cron(x_cron_secret, authorization)
    clean_mode = "ping" if mode.strip().lower() == "ping" else "sweep"
    pool_manager._purge_expired_quarantine()
    pool_manager._purge_expired_sticky_sessions()
    prune_result = pool_manager.purge_inactive_tenants(force=False)
    sweep_triggered = False
    if clean_mode == "sweep":
        sweep_triggered = True
        asyncio.create_task(pool_manager.run_health_sweep())
    return {
        "ok": True,
        "mode": clean_mode,
        "healthy_count": len(pool_manager._proxies),
        "min_pool_size": pool_manager.min_pool_size,
        "quarantined_count": len(pool_manager._quarantine),
        "pruned_inactive": prune_result.evicted_count,
        "sweep_triggered": sweep_triggered,
        "replenish_in_flight": bool(
            pool_manager._replenish_task is not None and not pool_manager._replenish_task.done()
        ),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/v1/pool", response_model=PoolSnapshot)
async def get_pool(authorization: str | None = Header(default=None)) -> PoolSnapshot:
    viewer_role = "anonymous"
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
        principal = pool_manager.authenticate_token(token, require_admin=False)
        if principal is not None:
            viewer_role = principal.role
    return pool_manager.get_snapshot(viewer_role=viewer_role)


@app.patch("/v1/pool/config", response_model=PoolConfigView)
async def patch_pool_config(
    payload: PoolConfigUpdate, principal: AuthPrincipal = Depends(require_auth)
) -> PoolConfigView:
    supplied_keys = set(payload.model_dump(exclude_unset=True, exclude_none=True).keys())
    is_admin = principal.role == "admin"
    if not is_admin and (not supplied_keys or not supplied_keys.issubset({"enabled_sources"})):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin PROXY_POOL_API_KEY required to change pool settings or reveal scraping URLs; tenants may only manage custom directory URLs.",
        )

    # SSRF validation on outbound URLs
    try:
        if is_admin and payload.echo_url:
            await validate_outbound_url(
                payload.echo_url, allow_private=pool_manager.allow_private_relay
            )
        if payload.enabled_sources is not None:
            default_set = set(DEFAULT_PROXY_SOURCES)
            for src in payload.enabled_sources:
                cleaned = src.strip()
                if cleaned and cleaned not in default_set:
                    await validate_outbound_url(
                        cleaned, allow_private=pool_manager.allow_private_relay
                    )
        return pool_manager.update_config(
            payload,
            is_admin=is_admin,
            owner_key=principal.tenant_id or "admin",
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@app.post("/v1/pool/replenish")
async def replenish_pool(
    request: Request,
    authorization: str | None = Header(default=None),
) -> dict[str, int | str]:
    principal: AuthPrincipal | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
        if token:
            principal = pool_manager.authenticate_token(token, require_admin=False)
            if principal is None:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid or evicted API key",
                )
            allowed, retry_after = pool_manager.check_principal_rate_limit(principal)
            if not allowed:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Tenant RPM limit exceeded; retry in {retry_after}s",
                    headers={"Retry-After": str(retry_after)},
                )

    client_ip = (
        request.headers.get("cf-connecting-ip")
        or (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
        or request.headers.get("x-real-ip")
        or (request.client.host if request.client else "local")
    )
    cooldown = pool_manager.check_replenish_cooldown(principal, client_ip)
    if not cooldown["allowed"]:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=cooldown["detail"],
            headers={"Retry-After": str(cooldown["retry_after_sec"])},
        )

    cooldown_sec, next_allowed_at = pool_manager.record_replenish_cooldown(principal, client_ip)
    admitted = await pool_manager.replenish_pool()
    return {
        "admitted": admitted,
        "role": principal.role if principal is not None else "anonymous",
        "cooldown_sec": cooldown_sec,
        "next_allowed_at": next_allowed_at,
    }


@app.post("/v1/pool/sources/reinject", response_model=PoolConfigView)
async def reinject_sources(principal: AuthPrincipal = Depends(require_auth)) -> PoolConfigView:
    try:
        return pool_manager.reinject_default_sources(
            is_admin=(principal.role == "admin"),
            owner_key=principal.tenant_id or "admin",
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@app.post("/v1/alerts/test", response_model=AlertTestResponse)
async def test_alerts(_admin: AuthPrincipal = Depends(require_admin)) -> AlertTestResponse:
    tg_ok, dc_ok, errors = await pool_manager.send_test_alert()
    return AlertTestResponse(sent_telegram=tg_ok, sent_discord=dc_ok, errors=errors)


@app.post("/v1/tenants/self-service", response_model=TenantCreateResponse, status_code=201)
async def self_service_tenant_key(
    payload: TenantSelfServiceRequest, request: Request
) -> TenantCreateResponse:
    client_ip = request.client.host if request.client else "unknown"
    allowed, retry_after = pool_manager.check_self_service_rate_limit(
        client_ip, payload.user_id
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many self-service attempts; retry in {retry_after}s",
            headers={"Retry-After": str(retry_after)},
        )
    try:
        return pool_manager.self_service_tenant_key(
            payload.user_id, payload.passcode, payload.name, payload.email
        )
    except PaymentRequiredError as exc:
        raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@app.post("/v1/tenants/reinstatement/request", response_model=ReinstatementRequestResponse)
async def request_tenant_reinstatement(
    payload: ReinstatementRequest, request: Request
) -> ReinstatementRequestResponse:
    client_ip = request.client.host if request.client else "unknown"
    allowed, retry_after = pool_manager.check_self_service_rate_limit(
        client_ip, payload.user_id
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many recovery attempts; retry in {retry_after}s",
            headers={"Retry-After": str(retry_after)},
        )
    try:
        base_url = str(request.base_url).rstrip("/")
        return pool_manager.request_passcode_reinstatement(
            payload.user_id,
            payload.email,
            payload.recovery_token,
            payload.payment_ref,
            base_url=base_url,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@app.post("/v1/tenants/reinstatement/complete", response_model=TenantCreateResponse)
async def complete_tenant_reinstatement(
    payload: ReinstatementCompleteRequest, request: Request
) -> TenantCreateResponse:
    client_ip = request.client.host if request.client else "unknown"
    allowed, retry_after = pool_manager.check_self_service_rate_limit(
        client_ip, payload.user_id
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many reinstatement attempts; retry in {retry_after}s",
            headers={"Retry-After": str(retry_after)},
        )
    try:
        return pool_manager.complete_passcode_reinstatement(
            new_passcode=payload.new_passcode,
            reinstatement_token=payload.reinstatement_token,
            user_id=payload.user_id,
            reset_code=payload.reset_code,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@app.get("/v1/tenants/csv")
async def get_tenants_csv(
    q: str = "",
    download: int = 0,
    _admin: AuthPrincipal = Depends(require_admin),
) -> Response | dict[str, object]:
    rows, csv_text = pool_manager.get_csv_ledger_snapshot(q)
    if download == 1:
        return Response(
            content=csv_text,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="ipcraze-users.csv"'},
        )
    return {
        "csv_path": settings.users_csv_path,
        "count": len(rows),
        "rows": [r.model_dump(mode="json") for r in rows],
        "csv": csv_text,
    }


@app.post("/v1/tenants/prune-inactive", response_model=TenantPruneResponse)
async def prune_inactive_tenants(
    _admin: AuthPrincipal = Depends(require_admin),
) -> TenantPruneResponse:
    return pool_manager.purge_inactive_tenants(force=True)


@app.get("/v1/tenants", response_model=list[TenantRecord])
async def list_tenants(_admin: AuthPrincipal = Depends(require_admin)) -> list[TenantRecord]:
    return pool_manager.list_tenants()


@app.post("/v1/tenants", response_model=TenantCreateResponse, status_code=201)
async def create_tenant(
    payload: TenantCreateRequest, _admin: AuthPrincipal = Depends(require_admin)
) -> TenantCreateResponse:
    try:
        return pool_manager.issue_tenant_key(payload.name, payload.user_id, payload.email)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@app.post("/v1/tenants/{tenant_id}/evict", response_model=TenantRecord)
async def evict_tenant(
    tenant_id: str,
    payload: TenantEvictRequest,
    _admin: AuthPrincipal = Depends(require_admin),
) -> TenantRecord:
    try:
        return pool_manager.evict_tenant(tenant_id, payload.reason)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Tenant not found") from exc


@app.post("/v1/tenants/{tenant_id}/restore", response_model=TenantRecord)
async def restore_tenant(
    tenant_id: str, _admin: AuthPrincipal = Depends(require_admin)
) -> TenantRecord:
    try:
        return pool_manager.restore_tenant(tenant_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Tenant not found") from exc


@app.post("/v1/proxies/lease", response_model=LeaseResponse)
async def lease_proxy(
    payload: LeaseRequest | None = None,
    principal: AuthPrincipal = Depends(require_auth),
) -> LeaseResponse:
    lease = pool_manager.lease_proxy(
        protocols=payload.protocols if payload else None,
        tenant_id=principal.tenant_id,
        session_id=payload.session_id if payload else None,
        anonymity=payload.anonymity if payload else None,
        country=payload.country if payload else None,
        prefer_https=payload.prefer_https if payload else False,
    )
    if lease is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="No healthy proxies currently available; replenishment triggered",
        )
    return lease


@app.post("/v1/proxies/evict", response_model=EvictResponse)
async def evict_proxy(
    payload: EvictRequest,
    principal: AuthPrincipal = Depends(require_auth),
) -> EvictResponse:
    if payload.proxy_id.startswith("redacted:"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Valid unredacted proxy_id is required",
        )
    is_master_admin = principal.role == "admin" and principal.is_master_admin
    reporter_key = principal.tenant_id or principal.key_id or principal.name or "anonymous"
    return pool_manager.report_proxy_eviction(
        payload.proxy_id,
        payload.reason,
        reporter_key=reporter_key,
        force=is_master_admin,
    )


@app.post("/v1/proxies/probe", response_model=ProbeResponse)
async def probe_proxy(
    payload: ProbeRequest, principal: AuthPrincipal = Depends(require_auth)
) -> ProbeResponse:
    if pool_manager.pool_visibility == "admin_only" and principal.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin PROXY_POOL_API_KEY required to probe individual pool rows while Pool Visibility is set to Admin Only. Consume live proxies via /v1/proxies/lease or /v1/relay.",
        )
    if payload.proxy_id.startswith("redacted:"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Valid unredacted proxy_id is required",
        )
    return await pool_manager.probe_proxy(payload.proxy_id)


@app.post("/v1/proxies/import", response_model=ImportProxiesResponse)
async def import_proxies(
    payload: ImportProxiesRequest, principal: AuthPrincipal = Depends(require_auth)
) -> ImportProxiesResponse:
    if pool_manager.pool_visibility == "admin_only" and principal.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin PROXY_POOL_API_KEY required to import proxies while Pool Visibility is set to Admin Only.",
        )
    return await pool_manager.import_proxies(payload.entries, payload.validate_now)


@app.get("/v1/keys", response_model=ApiKeyListResponse)
async def list_api_keys(
    tenant_id: str | None = None,
    principal: AuthPrincipal = Depends(require_auth),
) -> ApiKeyListResponse:
    try:
        return pool_manager.list_api_keys(principal, target_tenant_id=tenant_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@app.post("/v1/keys", response_model=ApiKeyCreateResponse, status_code=status.HTTP_201_CREATED)
async def create_api_key(
    payload: ApiKeyCreateRequest,
    principal: AuthPrincipal = Depends(require_auth),
) -> ApiKeyCreateResponse:
    try:
        return pool_manager.create_api_key(
            principal, payload.label, target_tenant_id=payload.tenant_id
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        code = (
            status.HTTP_409_CONFLICT
            if "Maximum of" in str(exc)
            else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=code, detail=str(exc)) from exc


@app.delete("/v1/keys/{key_id}", response_model=ApiKeyListResponse)
async def revoke_api_key(
    key_id: str,
    tenant_id: str | None = None,
    principal: AuthPrincipal = Depends(require_auth),
) -> ApiKeyListResponse:
    try:
        return pool_manager.revoke_api_key(principal, key_id, target_tenant_id=tenant_id)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@app.post("/v1/relay", response_model=RelayResponse)
async def relay_request(
    payload: RelayRequest,
    principal: AuthPrincipal = Depends(require_auth),
) -> RelayResponse:
    try:
        return await pool_manager.relay_request(payload, tenant_id=principal.tenant_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
