from __future__ import annotations

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field

ProxyProtocol = Literal["http", "https", "socks4", "socks5"]
AnonymityLevel = Literal["elite", "anonymous", "transparent", "unknown"]
EchoMode = Literal["auto", "http", "https"]
TenantMode = Literal["personal", "team"]
PoolVisibility = Literal["admin_only", "authenticated"]
TenantStatus = Literal["active", "paused", "evicted"]
BillingStatus = Literal["free", "active", "grace_period", "paused"]
PlanInterval = Literal["free", "monthly", "yearly"]
PaymentProvider = Literal["stripe", "paypal", "flutterwave"]
AdsProvider = Literal["none", "adsense", "custom"]
AuditEventKind = Literal[
    "ingest",
    "validate",
    "lease",
    "evict",
    "replenish",
    "relay",
    "config",
    "tenant",
    "alert",
    "billing",
    "workspace",
]


class PaymentProviderStatus(BaseModel):
    provider: PaymentProvider
    enabled: bool
    configured: bool
    mode: Literal["sandbox", "live"] = "sandbox"


class ProxyRecord(BaseModel):
    id: str
    protocol: ProxyProtocol
    host: str
    port: int
    latency_ms: int
    success_count: int = 1
    failure_count: int = 0
    last_checked_at: datetime
    last_leased_at: datetime | None = None
    source: str
    exit_ip: str | None = None
    anonymity: AnonymityLevel = "unknown"
    country: str | None = None
    has_auth: bool = False
    supports_https: bool | None = None


class AuditEvent(BaseModel):
    id: str
    timestamp: datetime
    kind: AuditEventKind
    message: str
    detail: str | None = None


class PoolConfigView(BaseModel):
    echo_url: str
    echo_mode: EchoMode
    tenant_mode: TenantMode
    pool_visibility: PoolVisibility = "admin_only"
    expose_sources: bool
    validation_timeout_sec: float
    max_concurrency: int
    min_pool_size: int
    max_pool_size: int
    quarantine_ttl_sec: int
    inactive_ttl_days: int
    auto_evict_inactive: bool
    health_sweep_interval_sec: int
    tenant_rpm_limit: int
    max_tenants: int
    session_ttl_sec: int
    gateway_enabled: bool
    gateway_port: int
    telegram_configured: bool
    discord_configured: bool
    telegram_chat_id: str = ""
    telegram_bot_token_masked: str = ""
    discord_webhook_masked: str = ""
    enabled_protocols: list[ProxyProtocol]
    enabled_sources: list[str]
    hidden_source_count: int
    charge_for_team_mode: bool = False
    team_price_monthly: float = 2.0
    team_price_yearly: float = 20.0
    team_currency: str = "USD"
    plan_grace_days: int = 3
    enabled_payment_providers: list[PaymentProvider] = Field(
        default_factory=lambda: ["stripe", "paypal", "flutterwave"]
    )
    payment_providers_status: list[PaymentProviderStatus] = Field(default_factory=list)
    users_csv_path: str = ""
    ads_enabled: bool = False
    ads_provider: AdsProvider = "none"
    ads_hide_for_paid_tenants: bool = True
    adsense_client: str = ""
    adsense_slot_top: str = ""
    adsense_slot_bottom: str = ""
    custom_ad_badge: str = "Sponsored"
    custom_ad_title: str = ""
    custom_ad_description: str = ""
    custom_ad_cta: str = "Learn More"
    custom_ad_url: str = ""
    custom_ad_image_url: str = ""


class PoolConfigUpdate(BaseModel):
    echo_url: str | None = None
    echo_mode: EchoMode | None = None
    tenant_mode: TenantMode | None = None
    pool_visibility: PoolVisibility | None = None
    expose_sources: bool | None = None
    validation_timeout_sec: float | None = Field(default=None, ge=3.0, le=5.0)
    max_concurrency: int | None = Field(default=None, ge=5, le=200)
    min_pool_size: int | None = Field(default=None, ge=1, le=500)
    max_pool_size: int | None = Field(default=None, ge=10, le=1000)
    quarantine_ttl_sec: int | None = Field(default=None, ge=30, le=86400)
    inactive_ttl_days: int | None = Field(default=None, ge=1, le=90)
    auto_evict_inactive: bool | None = None
    health_sweep_interval_sec: int | None = Field(default=None, ge=0, le=3600)
    tenant_rpm_limit: int | None = Field(default=None, ge=10, le=10000)
    max_tenants: int | None = Field(default=None, ge=10, le=50000)
    session_ttl_sec: int | None = Field(default=None, ge=30, le=86400)
    telegram_bot_token: str | None = None
    telegram_chat_id: str | None = None
    discord_webhook_url: str | None = None
    enabled_protocols: list[ProxyProtocol] | None = None
    enabled_sources: list[str] | None = None
    charge_for_team_mode: bool | None = None
    team_price_monthly: float | None = Field(default=None, ge=0.5, le=10000.0)
    team_price_yearly: float | None = Field(default=None, ge=1.0, le=100000.0)
    team_currency: str | None = Field(default=None, min_length=3, max_length=3)
    plan_grace_days: int | None = Field(default=None, ge=0, le=30)
    enabled_payment_providers: list[PaymentProvider] | None = None
    ads_enabled: bool | None = None
    ads_provider: AdsProvider | None = None
    ads_hide_for_paid_tenants: bool | None = None
    adsense_client: str | None = Field(default=None, max_length=32)
    adsense_slot_top: str | None = Field(default=None, max_length=32)
    adsense_slot_bottom: str | None = Field(default=None, max_length=32)
    custom_ad_badge: str | None = Field(default=None, max_length=24)
    custom_ad_title: str | None = Field(default=None, max_length=90)
    custom_ad_description: str | None = Field(default=None, max_length=200)
    custom_ad_cta: str | None = Field(default=None, max_length=32)
    custom_ad_url: str | None = Field(default=None, max_length=512)
    custom_ad_image_url: str | None = Field(default=None, max_length=512)


class PoolMetrics(BaseModel):
    healthy_count: int
    quarantined_count: int
    median_latency_ms: int | None
    total_leases: int
    total_evictions: int
    total_relays: int
    successful_relays: int
    active_tenants_count: int
    evicted_tenants_count: int
    gateway_active_connections: int = 0
    active_sticky_sessions: int = 0
    replenish_in_flight: bool
    last_replenish_at: datetime | None = None


class PoolViewerContext(BaseModel):
    authenticated: bool = False
    role: Literal["anonymous", "tenant", "admin"] = "anonymous"
    proxies_redacted: bool = True


class PoolSnapshot(BaseModel):
    runtime: Literal["fastapi", "nextjs-runtime"] = "fastapi"
    viewer: PoolViewerContext | None = None
    metrics: PoolMetrics
    config: PoolConfigView
    proxies: list[ProxyRecord]
    events: list[AuditEvent]


class LeaseRequest(BaseModel):
    protocols: list[ProxyProtocol] | None = None
    session_id: str | None = Field(default=None, max_length=64)
    anonymity: AnonymityLevel | None = None
    country: str | None = Field(default=None, max_length=8)
    prefer_https: bool = False


class LeaseResponse(BaseModel):
    proxy_id: str
    proxy_url: str
    protocol: ProxyProtocol
    host: str
    port: int
    latency_ms: int
    exit_ip: str | None = None
    anonymity: AnonymityLevel = "unknown"
    country: str | None = None
    supports_https: bool | None = None
    session_id: str | None = None
    remaining_healthy: int


class EvictRequest(BaseModel):
    proxy_id: str = Field(max_length=128)
    reason: str = Field(default="client_reported_failure", max_length=120)


class EvictResponse(BaseModel):
    evicted: bool
    proxy_id: str
    quarantined_until: datetime | None = None
    replenish_triggered: bool
    remaining_healthy: int
    deferred: bool | None = None
    reports_count: int | None = None
    reports_required: int | None = None
    note: str | None = None


class ProbeRequest(BaseModel):
    proxy_id: str


class ProbeResponse(BaseModel):
    proxy_id: str
    alive: bool
    latency_ms: int | None = None
    exit_ip: str | None = None
    anonymity: AnonymityLevel = "unknown"
    evicted: bool
    error: str | None = None


class ImportProxiesRequest(BaseModel):
    entries: list[str] = Field(max_length=500)
    validate_now: bool = True


class ImportProxiesResponse(BaseModel):
    parsed: int
    added: int
    rejected: int


class RelayRequest(BaseModel):
    target_url: str = Field(max_length=2048)
    method: Literal["GET", "POST", "HEAD"] = "GET"
    headers: dict[str, str] | None = None
    body: str | None = Field(default=None, max_length=65536)
    timeout_sec: float = Field(default=5.0, ge=1.0, le=15.0)
    max_attempts: int = Field(default=2, ge=1, le=5)
    protocols: list[ProxyProtocol] | None = None
    session_id: str | None = Field(default=None, max_length=64)
    anonymity: AnonymityLevel | None = None
    country: str | None = Field(default=None, max_length=8)
    include_body: bool = False
    max_body_bytes: int | None = Field(default=None, ge=1, le=131072)
    retry_on_status: list[int] | None = Field(default=None, max_length=20)


class RelayResponse(BaseModel):
    status_code: int
    proxy_id: str
    proxy_url: str
    latency_ms: int
    attempts: int
    evicted_proxies: list[str]
    headers: dict[str, str]
    body_preview: str
    body: str | None = None
    body_truncated: bool | None = None


class TenantRecord(BaseModel):
    id: str
    user_id: str
    name: str
    email: str | None = None
    key_prefix: str
    status: TenantStatus
    created_at: datetime
    last_used_at: datetime | None = None
    evicted_at: datetime | None = None
    evict_reason: str | None = None
    lease_count: int = 0
    relay_count: int = 0
    success_count: int = 0
    inactive_days: int = 0
    stale_for_eviction: bool = False
    plan_interval: PlanInterval = "free"
    billing_status: BillingStatus = "free"
    payment_provider: PaymentProvider | None = None
    payment_ref: str | None = None
    paid_until: datetime | None = None
    grace_until: datetime | None = None
    has_recovery_token: bool = False


class TenantCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    user_id: str | None = Field(default=None, min_length=2, max_length=48)
    email: str | None = Field(default=None, max_length=160)


class TenantSelfServiceRequest(BaseModel):
    user_id: str = Field(min_length=2, max_length=48)
    passcode: str = Field(min_length=4, max_length=128)
    name: str | None = Field(default=None, max_length=64)
    email: str | None = Field(default=None, max_length=160)


class TenantCreateResponse(BaseModel):
    tenant: TenantRecord
    api_key: str
    action: Literal["created", "rotated"] = "created"
    recovery_token: str | None = None


class CsvLedgerRow(BaseModel):
    user_id: str
    email: str = ""
    name: str
    tenant_id: str
    key_prefix: str
    status: TenantStatus
    plan_interval: PlanInterval = "free"
    billing_status: BillingStatus = "free"
    payment_provider: str = ""
    payment_ref: str = ""
    paid_until: str = ""
    grace_until: str = ""
    recovery_token_hash: str = ""
    passcode_vault: str = ""
    created_at: str
    updated_at: str


class ReinstatementRequest(BaseModel):
    user_id: str = Field(min_length=2, max_length=48)
    email: str = Field(min_length=3, max_length=160)
    recovery_token: str = Field(min_length=8, max_length=128)
    payment_ref: str | None = Field(default=None, max_length=160)


class ReinstatementRequestResponse(BaseModel):
    verified: bool
    user_id: str
    email: str
    reinstatement_link: str
    reset_code: str
    expires_at: datetime


class ReinstatementCompleteRequest(BaseModel):
    user_id: str | None = Field(default=None, max_length=48)
    reinstatement_token: str | None = Field(default=None, max_length=256)
    reset_code: str | None = Field(default=None, max_length=32)
    new_passcode: str = Field(min_length=4, max_length=128)


class TenantEvictRequest(BaseModel):
    reason: str = Field(default="admin_evicted_user", max_length=120)


class TenantPruneResponse(BaseModel):
    evicted_count: int
    evicted_user_ids: list[str]
    inactive_ttl_days: int


class ApiKeyRecord(BaseModel):
    id: str
    label: str
    key_prefix: str
    created_at: datetime
    last_used_at: datetime | None = None
    revoked_at: datetime | None = None
    status: Literal["active", "revoked"] = "active"


class ApiKeyCreateRequest(BaseModel):
    label: str = Field(default="App Key", min_length=1, max_length=48)
    tenant_id: str | None = Field(default=None, max_length=64)


class ApiKeyListResponse(BaseModel):
    role: Literal["admin", "tenant"]
    owner_label: str
    max_active_keys: int | None = None
    active_count: int
    keys: list[ApiKeyRecord]


class ApiKeyCreateResponse(BaseModel):
    key: ApiKeyRecord
    api_key: str
    active_count: int
    max_active_keys: int | None = None


class AlertTestResponse(BaseModel):
    sent_telegram: bool
    sent_discord: bool
    errors: list[str]
