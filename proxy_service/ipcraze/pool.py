from __future__ import annotations

import asyncio
import hashlib
import hmac
import ipaddress
import json
import random
import re
import secrets
import time
from collections import OrderedDict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any
from urllib.parse import urljoin, urlparse, urlunparse

import aiohttp
from aiohttp_socks import ProxyConnector

from .config import DEFAULT_PROXY_SOURCES, Settings, settings
from .csv_ledger import (
    encrypt_passcode_vault,
    render_csv_ledger,
    write_csv_ledger_file,
)
from .models import (
    AdsProvider,
    AnonymityLevel,
    ApiKeyCreateResponse,
    ApiKeyListResponse,
    ApiKeyRecord,
    AuditEvent,
    AuditEventKind,
    BillingStatus,
    CsvLedgerRow,
    EchoMode,
    EvictResponse,
    ImportProxiesResponse,
    LeaseResponse,
    PaymentProvider,
    PaymentProviderStatus,
    PoolConfigUpdate,
    PoolConfigView,
    PoolMetrics,
    PoolSnapshot,
    ProbeResponse,
    ProxyProtocol,
    ProxyRecord,
    ReinstatementRequestResponse,
    RelayRequest,
    RelayResponse,
    TenantCreateResponse,
    TenantMode,
    TenantPruneResponse,
    TenantRecord,
)
from .notifications import dispatch_alerts
from .security import (
    BoundedRateLimiter,
    validate_discord_webhook_url,
    validate_outbound_url,
)
from .storage import StateStore

IP_PORT_RE = re.compile(
    r"(?:(?P<proto>https?|socks4|socks5)://)?"
    r"(?:(?P<user>[^:\s/@]+):(?P<pass>[^@\s/]+)@)?"
    r"(?P<host>(?:\d{1,3}\.){3}\d{1,3}):(?P<port>\d{2,5})"
    r"(?:[:\s,]+(?P<country>[A-Z]{2})\b)?",
    re.IGNORECASE,
)
HTML_TABLE_RE = re.compile(
    r"<tr[^>]*>\s*<td[^>]*>\s*((?:\d{1,3}\.){3}\d{1,3})\s*</td>\s*<td[^>]*>\s*(\d{2,5})\s*</td>"
    r"(?:\s*<td[^>]*>\s*([A-Z]{2})\s*</td>)?",
    re.IGNORECASE,
)
USER_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,47}$")
HEADER_NAME_RE = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")
ISO2_RE = re.compile(r"^[A-Z]{2}$")
ADSENSE_CLIENT_RE = re.compile(r"^ca-pub-\d{8,24}$", re.IGNORECASE)
AD_SLOT_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
VALID_ADS_PROVIDERS: set[str] = {"none", "adsense", "custom"}


def _sanitize_adsense_client(val: Any) -> str:
    if not isinstance(val, str):
        return ""
    cleaned = val.strip()
    return cleaned if ADSENSE_CLIENT_RE.match(cleaned) else ""


def _sanitize_ad_slot(val: Any) -> str:
    if not isinstance(val, str):
        return ""
    cleaned = val.strip()
    return cleaned if AD_SLOT_RE.match(cleaned) else ""


def _sanitize_https_url(val: Any) -> str:
    if not isinstance(val, str):
        return ""
    cleaned = val.strip()
    if not cleaned:
        return ""
    try:
        parsed = urlparse(cleaned)
        if parsed.scheme.lower() == "https" and parsed.netloc:
            return cleaned
    except Exception:
        pass
    return ""
MAX_RELAY_RESPONSE_BODY_BYTES = 131072
MAX_USER_API_KEYS = 5
GEOIP_CACHE_MAX_ENTRIES = 5000
GEOIP_CACHE_TTL_SEC = 86400.0


def _normalize_iso2(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip().upper()
    return cleaned if ISO2_RE.match(cleaned) else None


def _is_public_ip(value: str | None) -> bool:
    if not value:
        return False
    try:
        ip_obj = ipaddress.ip_address(value.strip())
        return bool(ip_obj.is_global)
    except ValueError:
        return False


def _truncate_utf8_bytes(text: str, max_bytes: int) -> tuple[str, bool]:
    encoded = text.encode("utf-8", errors="replace")
    if len(encoded) <= max_bytes:
        return text, False
    sliced = encoded[:max_bytes].decode("utf-8", errors="ignore")
    return sliced, True


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _hash_passcode_scrypt(passcode: str, salt: str) -> str:
    dk = hashlib.scrypt(
        passcode.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    return f"scrypt${dk.hex()}"


def _verify_passcode(passcode: str, salt: str, stored_hash: str) -> tuple[bool, bool]:
    if stored_hash.startswith("scrypt$"):
        expected = _hash_passcode_scrypt(passcode, salt)
        return hmac.compare_digest(expected, stored_hash), False
    legacy = _sha256_hex(f"{salt}:{passcode}")
    return hmac.compare_digest(legacy, stored_hash), True


def _sanitize_relay_headers(headers: dict[str, str] | None) -> dict[str, str] | None:
    if not headers:
        return None
    if len(headers) > 40:
        raise ValueError("Too many custom headers (max 40)")
    cleaned: dict[str, str] = {}
    for k, v in headers.items():
        name = str(k).strip()
        val = str(v)
        if not HEADER_NAME_RE.match(name) or len(name) > 128:
            raise ValueError(f"Invalid HTTP header name: {name[:32]}")
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in val) or len(val) > 4096:
            raise ValueError(f"Invalid HTTP header value for {name}")
        low = name.lower()
        if low in {"host", "connection", "proxy-authorization", "content-length"}:
            continue
        cleaned[name] = val
    return cleaned


def _mask_secret(val: str) -> str:
    clean = val.strip()
    if not clean:
        return ""
    if len(clean) <= 8:
        return "****"
    return f"...{clean[-6:]}"


def _is_public_ipv4(host: str) -> bool:
    try:
        addr = ipaddress.ip_address(host)
    except ValueError:
        return False
    return (
        addr.version == 4
        and not addr.is_private
        and not addr.is_loopback
        and not addr.is_link_local
        and not addr.is_multicast
        and not addr.is_reserved
    )


@dataclass(slots=True)
class CandidateProxy:
    protocol: ProxyProtocol
    host: str
    port: int
    source: str
    username: str | None = None
    password: str | None = None
    country: str | None = None

    @property
    def id(self) -> str:
        return f"{self.protocol}://{self.host}:{self.port}"


@dataclass(slots=True)
class AuthPrincipal:
    role: str  # "admin" | "tenant"
    tenant_id: str | None = None
    name: str = "admin"
    key_id: str | None = None
    is_master_admin: bool = True


@dataclass(slots=True)
class InternalApiKey:
    id: str
    label: str
    key_prefix: str
    key_hash: str
    created_at: datetime
    last_used_at: datetime | None = None
    revoked_at: datetime | None = None
    status: str = "active"


@dataclass(slots=True)
class InternalTenantState:
    record: TenantRecord
    key_hash: str
    passcode_salt: str | None = None
    passcode_hash: str | None = None
    recovery_token_salt: str | None = None
    recovery_token_hash: str | None = None
    passcode_vault: str | None = None
    api_keys: list[InternalApiKey] | None = None
    updated_at: datetime | None = None


@dataclass(slots=True)
class PendingReinstatement:
    token_id: str
    tenant_id: str
    user_id: str
    email: str
    reset_code_hash: str
    expires_at: datetime
    used: bool = False


class PaymentRequiredError(Exception):
    """Raised when Paid Team Mode blocks free self-service key minting."""


@dataclass(slots=True)
class StickyBinding:
    proxy_id: str
    expires_at: float


class ProxyPoolManager:
    """High-concurrency asyncio proxy pool with persistence, SSRF checks, rate limits, and alerting."""

    def __init__(self, cfg: Settings = settings) -> None:
        self._settings = cfg
        self._store = StateStore(cfg.state_db_path)
        self._rate_limiter = BoundedRateLimiter(max_buckets=5000)

        self._session: aiohttp.ClientSession | None = None
        self._lock = asyncio.Lock()
        self._background_tasks: set[asyncio.Task[Any]] = set()
        self._replenish_task: asyncio.Task[None] | None = None
        self._sweep_task: asyncio.Task[None] | None = None

        # Bounded state structures
        self._proxies: dict[str, ProxyRecord] = {}
        self._geoip_cache: OrderedDict[str, tuple[str | None, float]] = OrderedDict()
        self._proxy_auth: dict[str, tuple[str, str]] = {}
        self._quarantine: OrderedDict[str, datetime] = OrderedDict()
        self._sticky_sessions: OrderedDict[str, StickyBinding] = OrderedDict()
        self._events: deque[AuditEvent] = deque(maxlen=cfg.max_audit_events)

        # Tenant registry (keyed by id, bounded lookup by sha256 & user_id)
        self._tenants_by_id: dict[str, InternalTenantState] = {}
        self._tenant_hash_to_id: dict[str, str] = {}
        self._admin_api_keys: dict[str, InternalApiKey] = {}
        self._admin_key_hash_to_id: dict[str, str] = {}
        self._tenant_userid_to_id: dict[str, str] = {}
        self._pending_reinstatements: dict[str, PendingReinstatement] = {}

        # Mutable configuration
        self.echo_url: str = cfg.echo_url
        self.echo_mode: EchoMode = cfg.echo_validation_mode
        self.tenant_mode: TenantMode = cfg.tenant_mode
        self.pool_visibility: str = cfg.pool_visibility
        self.expose_sources: bool = cfg.expose_sources
        self.validation_timeout_sec: float = cfg.validation_timeout_sec
        self.max_concurrency: int = cfg.max_concurrency
        self.min_pool_size: int = cfg.min_pool_size
        self.max_pool_size: int = cfg.max_pool_size
        self.quarantine_ttl_sec: int = cfg.quarantine_ttl_sec
        self.inactive_ttl_days: int = cfg.inactive_ttl_days
        self.auto_evict_inactive: bool = cfg.auto_evict_inactive
        self.health_sweep_interval_sec: int = cfg.health_sweep_interval_sec
        self.tenant_rpm_limit: int = cfg.tenant_rpm_limit
        self.max_tenants: int = cfg.max_tenants
        self.session_ttl_sec: int = cfg.session_ttl_sec
        self.allow_private_relay: bool = cfg.allow_private_relay
        self.telegram_bot_token: str = cfg.telegram_bot_token
        self.telegram_chat_id: str = cfg.telegram_chat_id
        self.discord_webhook_url: str = cfg.discord_webhook_url
        self.enabled_protocols: list[ProxyProtocol] = ["http", "https", "socks4", "socks5"]
        self.enabled_sources: list[str] = list(DEFAULT_PROXY_SOURCES)
        self._manual_source_history: dict[str, set[str]] = {}

        # Monetization & CSV ledger configuration
        self.charge_for_team_mode: bool = cfg.charge_for_team_mode
        self.team_price_monthly: float = cfg.team_price_monthly
        self.team_price_yearly: float = cfg.team_price_yearly
        self.team_currency: str = (cfg.team_currency or "USD").strip().upper()[:3]
        self.plan_grace_days: int = cfg.plan_grace_days
        parsed_providers = [
            p.strip().lower()
            for p in cfg.payment_providers.split(",")
            if p.strip().lower() in {"stripe", "paypal", "flutterwave"}
        ]
        self.enabled_payment_providers: list[PaymentProvider] = (
            parsed_providers or ["stripe", "paypal", "flutterwave"]  # type: ignore[assignment]
        )

        # Optional Advertising & Sponsorships configuration
        self.ads_enabled: bool = False
        self.ads_provider: AdsProvider = "none"
        self.ads_hide_for_paid_tenants: bool = True
        self.adsense_client: str = ""
        self.adsense_slot_top: str = ""
        self.adsense_slot_bottom: str = ""
        self.custom_ad_badge: str = "sponsored"
        self.custom_ad_title: str = ""
        self.custom_ad_description: str = ""
        self.custom_ad_cta: str = "Learn More"
        self.custom_ad_url: str = ""
        self.custom_ad_image_url: str = ""

        # Metrics & alert throttling
        self.total_leases: int = 0
        self.total_evictions: int = 0
        self.total_relays: int = 0
        self.successful_relays: int = 0
        self.last_replenish_at: datetime | None = None
        self._replenish_cooldowns: dict[str, float] = {}
        self._eviction_reports: dict[str, dict[str, float]] = {}
        self._caller_avoided_proxies: dict[str, dict[str, float]] = {}
        self._host_public_ip: str | None = None
        self._last_alert_ts: float = 0.0
        self.gateway_active_connections_fn: Any = lambda: 0
        self.gateway_port_fn: Any = lambda: cfg.proxy_gateway_port if cfg.proxy_gateway_enabled else 0

        self._restore_persisted_state()

    def _restore_persisted_state(self) -> None:
        saved_cfg = self._store.load_kv("config")
        if isinstance(saved_cfg, dict):
            self.echo_url = str(saved_cfg.get("echo_url", self.echo_url))
            if saved_cfg.get("echo_mode") in {"auto", "http", "https"}:
                self.echo_mode = saved_cfg["echo_mode"]
            if saved_cfg.get("tenant_mode") in {"personal", "team"}:
                self.tenant_mode = saved_cfg["tenant_mode"]
            if saved_cfg.get("pool_visibility") in {"admin_only", "authenticated"}:
                self.pool_visibility = saved_cfg["pool_visibility"]
            if isinstance(saved_cfg.get("expose_sources"), bool):
                self.expose_sources = saved_cfg["expose_sources"]
            if isinstance(saved_cfg.get("validation_timeout_sec"), (int, float)):
                self.validation_timeout_sec = float(saved_cfg["validation_timeout_sec"])
            if isinstance(saved_cfg.get("max_concurrency"), int):
                self.max_concurrency = saved_cfg["max_concurrency"]
            if isinstance(saved_cfg.get("min_pool_size"), int):
                self.min_pool_size = saved_cfg["min_pool_size"]
            if isinstance(saved_cfg.get("max_pool_size"), int):
                self.max_pool_size = saved_cfg["max_pool_size"]
            if isinstance(saved_cfg.get("quarantine_ttl_sec"), int):
                self.quarantine_ttl_sec = saved_cfg["quarantine_ttl_sec"]
            if isinstance(saved_cfg.get("inactive_ttl_days"), int):
                self.inactive_ttl_days = saved_cfg["inactive_ttl_days"]
            if isinstance(saved_cfg.get("auto_evict_inactive"), bool):
                self.auto_evict_inactive = saved_cfg["auto_evict_inactive"]
            if isinstance(saved_cfg.get("health_sweep_interval_sec"), int):
                self.health_sweep_interval_sec = saved_cfg["health_sweep_interval_sec"]
            if isinstance(saved_cfg.get("tenant_rpm_limit"), int):
                self.tenant_rpm_limit = saved_cfg["tenant_rpm_limit"]
            if isinstance(saved_cfg.get("max_tenants"), int):
                self.max_tenants = saved_cfg["max_tenants"]
            if isinstance(saved_cfg.get("session_ttl_sec"), int):
                self.session_ttl_sec = saved_cfg["session_ttl_sec"]
            if isinstance(saved_cfg.get("telegram_bot_token"), str):
                self.telegram_bot_token = saved_cfg["telegram_bot_token"]
            if isinstance(saved_cfg.get("telegram_chat_id"), str):
                self.telegram_chat_id = saved_cfg["telegram_chat_id"]
            if isinstance(saved_cfg.get("discord_webhook_url"), str):
                self.discord_webhook_url = saved_cfg["discord_webhook_url"]
            if isinstance(saved_cfg.get("enabled_protocols"), list) and saved_cfg["enabled_protocols"]:
                self.enabled_protocols = [
                    p
                    for p in saved_cfg["enabled_protocols"]
                    if p in {"http", "https", "socks4", "socks5"}
                ] or self.enabled_protocols
            if isinstance(saved_cfg.get("enabled_sources"), list):
                self.enabled_sources = [str(s) for s in saved_cfg["enabled_sources"] if str(s).strip()]
            if isinstance(saved_cfg.get("charge_for_team_mode"), bool):
                self.charge_for_team_mode = saved_cfg["charge_for_team_mode"]
            if isinstance(saved_cfg.get("team_price_monthly"), (int, float)):
                self.team_price_monthly = float(saved_cfg["team_price_monthly"])
            if isinstance(saved_cfg.get("team_price_yearly"), (int, float)):
                self.team_price_yearly = float(saved_cfg["team_price_yearly"])
            if isinstance(saved_cfg.get("team_currency"), str) and len(saved_cfg["team_currency"].strip()) == 3:
                self.team_currency = saved_cfg["team_currency"].strip().upper()
            if isinstance(saved_cfg.get("plan_grace_days"), int):
                self.plan_grace_days = saved_cfg["plan_grace_days"]
            if isinstance(saved_cfg.get("enabled_payment_providers"), list):
                valid_p = [
                    p
                    for p in saved_cfg["enabled_payment_providers"]
                    if p in {"stripe", "paypal", "flutterwave"}
                ]
                self.enabled_payment_providers = valid_p  # type: ignore[assignment]
            if isinstance(saved_cfg.get("ads_enabled"), bool):
                self.ads_enabled = saved_cfg["ads_enabled"]
            if saved_cfg.get("ads_provider") in VALID_ADS_PROVIDERS:
                self.ads_provider = saved_cfg["ads_provider"]
            if isinstance(saved_cfg.get("ads_hide_for_paid_tenants"), bool):
                self.ads_hide_for_paid_tenants = saved_cfg["ads_hide_for_paid_tenants"]
            if isinstance(saved_cfg.get("adsense_client"), str):
                self.adsense_client = _sanitize_adsense_client(saved_cfg["adsense_client"])
            if isinstance(saved_cfg.get("adsense_slot_top"), str):
                self.adsense_slot_top = _sanitize_ad_slot(saved_cfg["adsense_slot_top"])
            if isinstance(saved_cfg.get("adsense_slot_bottom"), str):
                self.adsense_slot_bottom = _sanitize_ad_slot(saved_cfg["adsense_slot_bottom"])
            if isinstance(saved_cfg.get("custom_ad_badge"), str):
                self.custom_ad_badge = saved_cfg["custom_ad_badge"].strip()[:24] or "sponsored"
            if isinstance(saved_cfg.get("custom_ad_title"), str):
                self.custom_ad_title = saved_cfg["custom_ad_title"].strip()[:90]
            if isinstance(saved_cfg.get("custom_ad_description"), str):
                self.custom_ad_description = saved_cfg["custom_ad_description"].strip()[:200]
            if isinstance(saved_cfg.get("custom_ad_cta"), str):
                self.custom_ad_cta = saved_cfg["custom_ad_cta"].strip()[:32] or "Learn More"
            if isinstance(saved_cfg.get("custom_ad_url"), str):
                self.custom_ad_url = _sanitize_https_url(saved_cfg["custom_ad_url"])
            if isinstance(saved_cfg.get("custom_ad_image_url"), str):
                self.custom_ad_image_url = _sanitize_https_url(saved_cfg["custom_ad_image_url"])

        saved_manual = self._store.load_kv("manual_sources")
        if isinstance(saved_manual, dict):
            for k, vals in saved_manual.items():
                if isinstance(vals, list):
                    self._manual_source_history[str(k)] = {str(u) for u in vals}

        saved_metrics = self._store.load_kv("metrics")
        if isinstance(saved_metrics, dict):
            self.total_leases = int(saved_metrics.get("total_leases", 0))
            self.total_evictions = int(saved_metrics.get("total_evictions", 0))
            self.total_relays = int(saved_metrics.get("total_relays", 0))
            self.successful_relays = int(saved_metrics.get("successful_relays", 0))

        for raw_t in self._store.load_tenants():
            try:
                rec = TenantRecord.model_validate(raw_t["record"])
                updated_raw = raw_t.get("updated_at")
                updated_dt = (
                    datetime.fromisoformat(updated_raw)
                    if isinstance(updated_raw, str)
                    else rec.created_at
                )
                state = InternalTenantState(
                    record=rec,
                    key_hash=str(raw_t["key_hash"]),
                    passcode_salt=raw_t.get("passcode_salt"),
                    passcode_hash=raw_t.get("passcode_hash"),
                    recovery_token_salt=raw_t.get("recovery_token_salt"),
                    recovery_token_hash=raw_t.get("recovery_token_hash"),
                    passcode_vault=raw_t.get("passcode_vault"),
                    updated_at=updated_dt,
                )
                self._tenants_by_id[rec.id] = state
                self._tenant_hash_to_id[state.key_hash] = rec.id
                self._tenant_userid_to_id[rec.user_id] = rec.id
            except Exception:
                continue

        for raw_p, uname, pwd in self._store.load_proxies():
            try:
                rec = ProxyRecord.model_validate(raw_p)
                self._proxies[rec.id] = rec
                if uname is not None and pwd is not None:
                    self._proxy_auth[rec.id] = (uname, pwd)
            except Exception:
                continue

        now = _utcnow()
        for q_id, until in self._store.load_quarantine():
            if until > now:
                self._quarantine[q_id] = until

    def _persist_config(self) -> None:
        self._store.save_kv(
            "config",
            {
                "echo_url": self.echo_url,
                "echo_mode": self.echo_mode,
                "tenant_mode": self.tenant_mode,
                "pool_visibility": self.pool_visibility,
                "expose_sources": self.expose_sources,
                "validation_timeout_sec": self.validation_timeout_sec,
                "max_concurrency": self.max_concurrency,
                "min_pool_size": self.min_pool_size,
                "max_pool_size": self.max_pool_size,
                "quarantine_ttl_sec": self.quarantine_ttl_sec,
                "inactive_ttl_days": self.inactive_ttl_days,
                "auto_evict_inactive": self.auto_evict_inactive,
                "health_sweep_interval_sec": self.health_sweep_interval_sec,
                "tenant_rpm_limit": self.tenant_rpm_limit,
                "max_tenants": self.max_tenants,
                "session_ttl_sec": self.session_ttl_sec,
                "telegram_bot_token": self.telegram_bot_token,
                "telegram_chat_id": self.telegram_chat_id,
                "discord_webhook_url": self.discord_webhook_url,
                "enabled_protocols": self.enabled_protocols,
                "enabled_sources": self.enabled_sources,
                "charge_for_team_mode": self.charge_for_team_mode,
                "team_price_monthly": self.team_price_monthly,
                "team_price_yearly": self.team_price_yearly,
                "team_currency": self.team_currency,
                "plan_grace_days": self.plan_grace_days,
                "enabled_payment_providers": self.enabled_payment_providers,
                "ads_enabled": self.ads_enabled,
                "ads_provider": self.ads_provider,
                "ads_hide_for_paid_tenants": self.ads_hide_for_paid_tenants,
                "adsense_client": self.adsense_client,
                "adsense_slot_top": self.adsense_slot_top,
                "adsense_slot_bottom": self.adsense_slot_bottom,
                "custom_ad_badge": self.custom_ad_badge,
                "custom_ad_title": self.custom_ad_title,
                "custom_ad_description": self.custom_ad_description,
                "custom_ad_cta": self.custom_ad_cta,
                "custom_ad_url": self.custom_ad_url,
                "custom_ad_image_url": self.custom_ad_image_url,
            },
        )
        self._store.save_kv(
            "manual_sources",
            {k: sorted(v) for k, v in self._manual_source_history.items()},
        )

    def _vault_secret(self) -> str:
        return self._settings.passcode_vault_secret.strip() or self._settings.proxy_pool_api_key

    def _build_csv_rows(self) -> list[CsvLedgerRow]:
        rows: list[CsvLedgerRow] = []
        for state in sorted(
            self._tenants_by_id.values(), key=lambda s: s.record.created_at, reverse=True
        ):
            rec = state.record
            rows.append(
                CsvLedgerRow(
                    user_id=rec.user_id,
                    email=rec.email or "",
                    name=rec.name,
                    tenant_id=rec.id,
                    key_prefix=rec.key_prefix,
                    status=rec.status,
                    plan_interval=rec.plan_interval,
                    billing_status=rec.billing_status,
                    payment_provider=rec.payment_provider or "",
                    payment_ref=rec.payment_ref or "",
                    paid_until=rec.paid_until.isoformat() if rec.paid_until else "",
                    grace_until=rec.grace_until.isoformat() if rec.grace_until else "",
                    recovery_token_hash=state.recovery_token_hash or "",
                    passcode_vault=state.passcode_vault or "",
                    created_at=rec.created_at.isoformat(),
                    updated_at=(state.updated_at or rec.created_at).isoformat(),
                )
            )
        return rows

    def _sync_csv_ledger(self) -> None:
        if not self._settings.users_csv_path.strip():
            return
        try:
            write_csv_ledger_file(self._settings.users_csv_path, self._build_csv_rows())
        except Exception:
            pass

    def _persist_tenant(self, state: InternalTenantState) -> None:
        state.updated_at = _utcnow()
        self._store.upsert_tenant(
            state.record.id,
            state.record.user_id,
            {
                "record": state.record.model_dump(mode="json"),
                "key_hash": state.key_hash,
                "passcode_salt": state.passcode_salt,
                "passcode_hash": state.passcode_hash,
                "recovery_token_salt": state.recovery_token_salt,
                "recovery_token_hash": state.recovery_token_hash,
                "passcode_vault": state.passcode_vault,
                "updated_at": state.updated_at.isoformat(),
            },
        )
        self._sync_csv_ledger()

    def _persist_proxies_and_quarantine(self) -> None:
        proxy_rows: list[tuple[str, dict[str, Any], str | None, str | None]] = []
        for pid, rec in self._proxies.items():
            creds = self._proxy_auth.get(pid)
            proxy_rows.append(
                (
                    pid,
                    rec.model_dump(mode="json"),
                    creds[0] if creds else None,
                    creds[1] if creds else None,
                )
            )
        self._store.replace_proxies(proxy_rows)
        self._store.replace_quarantine(list(self._quarantine.items()))
        self._store.save_kv(
            "metrics",
            {
                "total_leases": self.total_leases,
                "total_evictions": self.total_evictions,
                "total_relays": self.total_relays,
                "successful_relays": self.successful_relays,
            },
        )

    async def startup(self) -> None:
        if self._session is None or self._session.closed:
            connector = aiohttp.TCPConnector(
                limit=max(100, self.max_concurrency * 2),
                limit_per_host=25,
                ttl_dns_cache=300,
                enable_cleanup_closed=True,
            )
            self._session = aiohttp.ClientSession(
                connector=connector,
                headers={"User-Agent": "IPcraze/1.0 (+self-hosted-proxy-pool)"},
            )
        if self.health_sweep_interval_sec > 0 and (
            self._sweep_task is None or self._sweep_task.done()
        ):
            self._sweep_task = self._spawn_task(self._sweep_loop())

    async def shutdown(self) -> None:
        self._persist_proxies_and_quarantine()
        for task in list(self._background_tasks):
            task.cancel()
        if self._background_tasks:
            await asyncio.gather(*self._background_tasks, return_exceptions=True)
        self._background_tasks.clear()
        self._sweep_task = None

        if self._session is not None and not self._session.closed:
            await self._session.close()
            self._session = None

    def _spawn_task(self, coro: Any) -> asyncio.Task[Any]:
        task = asyncio.create_task(coro)
        self._background_tasks.add(task)
        task.add_done_callback(self._background_tasks.discard)
        return task

    async def _sweep_loop(self) -> None:
        while True:
            interval = max(30, self.health_sweep_interval_sec or 180)
            await asyncio.sleep(interval)
            try:
                await self.run_health_sweep()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self._record_event("validate", "Background sweep error", str(exc)[:120])

    async def run_health_sweep(self) -> dict[str, int]:
        """Re-probe stale active proxies and replenish pool if below watermark."""
        await self.startup()
        self._purge_expired_quarantine()
        self.purge_inactive_tenants(force=False)

        stale_cutoff = _utcnow() - timedelta(seconds=max(60, self.health_sweep_interval_sec or 180))
        stale_proxies = sorted(
            (p for p in self._proxies.values() if p.last_checked_at <= stale_cutoff),
            key=lambda p: p.last_checked_at,
        )[: self.max_concurrency]

        evicted_count = 0
        if stale_proxies:
            sem = asyncio.Semaphore(min(self.max_concurrency, 20))

            async def _recheck(existing: ProxyRecord) -> bool:
                creds = self._proxy_auth.get(existing.id)
                cand = CandidateProxy(
                    protocol=existing.protocol,
                    host=existing.host,
                    port=existing.port,
                    source=existing.source,
                    username=creds[0] if creds else None,
                    password=creds[1] if creds else None,
                    country=existing.country,
                )
                updated = await self.validate_candidate(cand, sem)
                if updated is None:
                    self.evict_proxy(existing.id, reason="health_sweep_failed")
                    return False
                updated.success_count = existing.success_count + 1
                updated.last_leased_at = existing.last_leased_at
                self._proxies[existing.id] = updated
                return True

            results = await asyncio.gather(*(_recheck(p) for p in stale_proxies), return_exceptions=True)
            evicted_count = sum(1 for r in results if r is False)

        admitted = 0
        if len(self._proxies) < self.min_pool_size:
            admitted = await self.replenish_pool()

        if stale_proxies or admitted:
            self._persist_proxies_and_quarantine()
            self._record_event(
                "validate",
                f"Health sweep checked {len(stale_proxies)} stale proxy(s)",
                f"evicted={evicted_count}, admitted={admitted}",
            )
        return {"checked": len(stale_proxies), "evicted": evicted_count, "admitted": admitted}

    def _record_event(
        self, kind: AuditEventKind, message: str, detail: str | None = None
    ) -> None:
        self._events.appendleft(
            AuditEvent(
                id=secrets.token_hex(6),
                timestamp=_utcnow(),
                kind=kind,
                message=message,
                detail=detail,
            )
        )

    def _purge_expired_quarantine(self) -> None:
        now = _utcnow()
        expired = [k for k, until in self._quarantine.items() if until <= now]
        for key in expired:
            self._quarantine.pop(key, None)

    def _is_quarantined(self, proxy_id: str) -> bool:
        until = self._quarantine.get(proxy_id)
        if until is None:
            return False
        if until <= _utcnow():
            self._quarantine.pop(proxy_id, None)
            return False
        return True

    def _add_quarantine(self, proxy_id: str) -> datetime:
        until = _utcnow() + timedelta(seconds=self.quarantine_ttl_sec)
        self._quarantine[proxy_id] = until
        self._quarantine.move_to_end(proxy_id)
        while len(self._quarantine) > self._settings.max_quarantine_entries:
            self._quarantine.popitem(last=False)
        return until

    def _resolve_echo_url(self, protocol: ProxyProtocol) -> str:
        parsed = urlparse(self.echo_url)
        scheme = parsed.scheme or "https"
        if self.echo_mode == "http":
            scheme = "http"
        elif self.echo_mode == "https":
            scheme = "https"
        else:
            scheme = "http" if protocol == "http" else "https"
        return urlunparse(parsed._replace(scheme=scheme))

    def get_proxy_auth(self, proxy_id: str) -> tuple[str, str] | None:
        return self._proxy_auth.get(proxy_id)

    def format_proxy_url(self, rec: ProxyRecord, include_auth: bool = False) -> str:
        if include_auth and rec.id in self._proxy_auth:
            user, pwd = self._proxy_auth[rec.id]
            return f"{rec.protocol}://{user}:{pwd}@{rec.host}:{rec.port}"
        return rec.id

    # --- Rate Limiting & Alerts ---

    def check_principal_rate_limit(self, principal: AuthPrincipal) -> tuple[bool, int]:
        if principal.role == "admin" and principal.is_master_admin:
            return True, 0
        if principal.role == "admin":
            app_limit = max(240, self.tenant_rpm_limit * 2)
            key = f"app_admin:{principal.key_id or principal.name}"
            return self._rate_limiter.check(key, limit=app_limit, window_sec=60.0)
        key = f"tenant:{principal.tenant_id or principal.name}"
        return self._rate_limiter.check(key, limit=self.tenant_rpm_limit, window_sec=60.0)

    def check_self_service_rate_limit(
        self, client_ip: str, user_id: str | None = None
    ) -> tuple[bool, int]:
        ip_clean = client_ip.strip() or "unknown"
        ip_allowed, ip_retry = self._rate_limiter.check(
            f"selfsvc_ip:{ip_clean}",
            limit=self._settings.self_service_rpm_limit,
            window_sec=60.0,
        )
        if not ip_allowed:
            return False, ip_retry
        if user_id:
            return self._rate_limiter.check(
                f"selfsvc:{ip_clean}:{user_id.strip().lower()}",
                limit=self._settings.self_service_rpm_limit,
                window_sec=60.0,
            )
        return True, 0

    def check_gateway_auth_fail_rate_limit(self, peer_ip: str) -> tuple[bool, int]:
        return self._rate_limiter.check(
            f"gw_auth_fail:{peer_ip.strip() or 'unknown'}",
            limit=20,
            window_sec=60.0,
        )

    def _alerts_enabled(self) -> bool:
        has_tg = bool(self.telegram_bot_token.strip() and self.telegram_chat_id.strip())
        has_dc = bool(self.discord_webhook_url.strip())
        return has_tg or has_dc

    async def send_test_alert(self) -> tuple[bool, bool, list[str]]:
        await self.startup()
        assert self._session is not None
        if not self._alerts_enabled():
            return False, False, ["No Telegram bot token/chat ID or Discord webhook URL configured."]
        tg_ok, dc_ok, errors = await dispatch_alerts(
            self._session,
            telegram_bot_token=self.telegram_bot_token,
            telegram_chat_id=self.telegram_chat_id,
            discord_webhook_url=self.discord_webhook_url,
            title="Test Notification",
            message=(
                f"Healthy proxies: {len(self._proxies)} | "
                f"Quarantined: {len(self._quarantine)} | "
                f"Mode: {self.tenant_mode}"
            ),
            level="info",
        )
        if tg_ok or dc_ok:
            channels = [c for c, ok in [("Telegram", tg_ok), ("Discord", dc_ok)] if ok]
            self._record_event("alert", f"Dispatched test alert ({', '.join(channels)})")
        return tg_ok, dc_ok, errors

    def _maybe_trigger_low_pool_alert(self, reason: str) -> None:
        if not self._alerts_enabled():
            return
        if len(self._proxies) > 0:
            return
        now = time.monotonic()
        if now - self._last_alert_ts < self._settings.alert_cooldown_sec:
            return
        self._last_alert_ts = now
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return
        self._spawn_task(self._dispatch_low_pool_alert(reason))

    async def _dispatch_low_pool_alert(self, reason: str) -> None:
        if self._session is None or self._session.closed:
            return
        tg_ok, dc_ok, errs = await dispatch_alerts(
            self._session,
            telegram_bot_token=self.telegram_bot_token,
            telegram_chat_id=self.telegram_chat_id,
            discord_webhook_url=self.discord_webhook_url,
            title="Pool Exhausted (0 Healthy Proxies)",
            message=(
                f"Reason: {reason}\n"
                f"Healthy: {len(self._proxies)} / Min: {self.min_pool_size}\n"
                f"Quarantined: {len(self._quarantine)}"
            ),
            level="critical",
        )
        if tg_ok or dc_ok:
            self._record_event("alert", "Sent low-pool alert", f"tg={tg_ok}, dc={dc_ok}")
        elif errs:
            self._record_event("alert", "Alert delivery failed", errs[0][:120])

    # --- Authentication & Multi-Tenancy ---

    def _compute_inactive_days(self, record: TenantRecord, now: datetime) -> int:
        ref = record.last_used_at or record.created_at
        return max(0, int((now - ref).total_seconds() // 86400))

    def _apply_billing_lifecycle(self, state: InternalTenantState, now: datetime) -> bool:
        """Enforce paid plan expiry and 3-day grace window -> auto-pause."""
        rec = state.record
        if rec.status == "evicted" or rec.plan_interval == "free" or rec.paid_until is None:
            return False
        changed = False
        grace_until = rec.grace_until or (rec.paid_until + timedelta(days=self.plan_grace_days))
        if rec.grace_until != grace_until:
            rec.grace_until = grace_until
            changed = True

        new_billing: BillingStatus
        new_status = rec.status
        if now <= rec.paid_until:
            new_billing = "active"
            if rec.status == "paused":
                new_status = "active"
        elif now <= grace_until:
            new_billing = "grace_period"
            if rec.status == "paused":
                new_status = "active"
        else:
            new_billing = "paused"
            new_status = "paused"

        if rec.billing_status != new_billing or rec.status != new_status:
            rec.billing_status = new_billing
            rec.status = new_status
            changed = True
        return changed

    def _to_public_tenant(
        self, state: InternalTenantState, now: datetime | None = None
    ) -> TenantRecord:
        now_dt = now or _utcnow()
        inactive_days = self._compute_inactive_days(state.record, now_dt)
        stale = (
            state.record.status == "active"
            and inactive_days >= self.inactive_ttl_days
            and state.record.success_count == 0
        )
        return state.record.model_copy(
            update={
                "inactive_days": inactive_days,
                "stale_for_eviction": stale,
                "has_recovery_token": bool(state.recovery_token_hash),
            }
        )

    def purge_inactive_tenants(self, force: bool = False) -> TenantPruneResponse:
        now = _utcnow()
        # Always enforce paid subscription grace period transitions first
        for state in self._tenants_by_id.values():
            if self._apply_billing_lifecycle(state, now):
                self._persist_tenant(state)

        if not self.auto_evict_inactive and not force:
            return TenantPruneResponse(
                evicted_count=0,
                evicted_user_ids=[],
                inactive_ttl_days=self.inactive_ttl_days,
            )
        evicted_ids: list[str] = []
        for state in self._tenants_by_id.values():
            rec = state.record
            if rec.status != "active":
                continue
            inactive_days = self._compute_inactive_days(rec, now)
            if inactive_days >= self.inactive_ttl_days and (rec.success_count == 0 or force):
                rec.status = "evicted"
                rec.evicted_at = now
                rec.evict_reason = f"inactive_{self.inactive_ttl_days}d_no_response"
                evicted_ids.append(rec.user_id)
                self._persist_tenant(state)

        if evicted_ids:
            self._record_event(
                "tenant",
                f"Pruned {len(evicted_ids)} inactive tenant key(s)",
                f">{self.inactive_ttl_days}d idle",
            )
        return TenantPruneResponse(
            evicted_count=len(evicted_ids),
            evicted_user_ids=evicted_ids,
            inactive_ttl_days=self.inactive_ttl_days,
        )

    @staticmethod
    def _to_public_api_key(item: InternalApiKey) -> ApiKeyRecord:
        return ApiKeyRecord(
            id=item.id,
            label=item.label,
            key_prefix=item.key_prefix,
            created_at=item.created_at,
            last_used_at=item.last_used_at,
            revoked_at=item.revoked_at,
            status="revoked" if item.status == "revoked" else "active",
        )

    @staticmethod
    def _ensure_tenant_keys(state: InternalTenantState) -> list[InternalApiKey]:
        if not state.api_keys:
            state.api_keys = [
                InternalApiKey(
                    id=f"key_{hashlib.sha256(state.key_hash.encode('utf-8')).hexdigest()[:8]}",
                    label="Primary Key",
                    key_prefix=state.record.key_prefix,
                    key_hash=state.key_hash,
                    created_at=state.record.created_at,
                    last_used_at=state.record.last_used_at,
                    revoked_at=None,
                    status="active",
                )
            ]
        return state.api_keys

    def authenticate_token(self, token: str, require_admin: bool = False) -> AuthPrincipal | None:
        if not token:
            return None
        if hmac.compare_digest(token, self._settings.proxy_pool_api_key):
            return AuthPrincipal(role="admin", tenant_id=None, name="admin", is_master_admin=True)
        admin_login = self._settings.admin_login.strip()
        if (
            admin_login
            and len(admin_login) >= 6
            and ":" in admin_login
            and not admin_login.startswith(":")
            and not admin_login.endswith(":")
            and hmac.compare_digest(token, admin_login)
        ):
            return AuthPrincipal(role="admin", tenant_id=None, name="admin", is_master_admin=True)

        token_hash = _sha256_hex(token)
        admin_key_id = self._admin_key_hash_to_id.get(token_hash)
        if admin_key_id:
            admin_key = self._admin_api_keys.get(admin_key_id)
            if admin_key and admin_key.status == "active":
                if require_admin:
                    return None
                admin_key.last_used_at = _utcnow()
                return AuthPrincipal(
                    role="admin",
                    tenant_id=None,
                    name=f"admin:{admin_key.label}",
                    key_id=admin_key.id,
                    is_master_admin=False,
                )

        if require_admin or self.tenant_mode != "team":
            return None

        self.purge_inactive_tenants(force=False)
        tenant_id = self._tenant_hash_to_id.get(token_hash)
        if not tenant_id:
            return None
        state = self._tenants_by_id.get(tenant_id)
        if not state:
            return None
        keys = self._ensure_tenant_keys(state)
        matched_key = next((k for k in keys if k.key_hash == token_hash and k.status == "active"), None)
        if matched_key is None:
            self._tenant_hash_to_id.pop(token_hash, None)
            return None
        if self._apply_billing_lifecycle(state, _utcnow()):
            self._persist_tenant(state)
        if state.record.status != "active":
            return None
        now_dt = _utcnow()
        matched_key.last_used_at = now_dt
        state.record.last_used_at = now_dt
        self._persist_tenant(state)
        return AuthPrincipal(
            role="tenant",
            tenant_id=state.record.id,
            name=state.record.name,
            key_id=matched_key.id,
            is_master_admin=False,
        )

    def list_api_keys(
        self, principal: AuthPrincipal, target_tenant_id: str | None = None
    ) -> ApiKeyListResponse:
        if principal.role == "admin" and not target_tenant_id:
            if not principal.is_master_admin:
                own = self._admin_api_keys.get(principal.key_id or "")
                items = [self._to_public_api_key(own)] if own else []
                return ApiKeyListResponse(
                    role="admin",
                    owner_label=principal.name,
                    max_active_keys=None,
                    active_count=sum(1 for k in items if k.status == "active"),
                    keys=items,
                )
            all_keys = [
                self._to_public_api_key(k)
                for k in sorted(self._admin_api_keys.values(), key=lambda x: x.created_at, reverse=True)
            ]
            return ApiKeyListResponse(
                role="admin",
                owner_label="Admin (Unlimited)",
                max_active_keys=None,
                active_count=sum(1 for k in all_keys if k.status == "active"),
                keys=all_keys,
            )

        tenant_id = (
            target_tenant_id
            if (principal.role == "admin" and principal.is_master_admin and target_tenant_id)
            else principal.tenant_id
        )
        if not tenant_id or tenant_id not in self._tenants_by_id:
            raise ValueError("Tenant not found")
        state = self._tenants_by_id[tenant_id]
        keys = [
            self._to_public_api_key(k)
            for k in sorted(self._ensure_tenant_keys(state), key=lambda x: x.created_at, reverse=True)
        ]
        return ApiKeyListResponse(
            role="admin" if principal.role == "admin" else "tenant",
            owner_label=state.record.user_id,
            max_active_keys=None if principal.role == "admin" else MAX_USER_API_KEYS,
            active_count=sum(1 for k in keys if k.status == "active"),
            keys=keys,
        )

    def create_api_key(
        self, principal: AuthPrincipal, raw_label: str, target_tenant_id: str | None = None
    ) -> ApiKeyCreateResponse:
        label = (raw_label or "").strip()[:48] or "App Key"
        now_dt = _utcnow()

        if principal.role == "admin" and not target_tenant_id:
            if not principal.is_master_admin:
                raise PermissionError("Use your master admin key or ADMIN_LOGIN to mint Admin App Keys.")
            raw_secret = f"ipa_{secrets.token_hex(20)}"
            key_hash = _sha256_hex(raw_secret)
            entry = InternalApiKey(
                id=f"key_{secrets.token_hex(6)}",
                label=label,
                key_prefix=raw_secret[:12],
                key_hash=key_hash,
                created_at=now_dt,
            )
            self._admin_api_keys[entry.id] = entry
            self._admin_key_hash_to_id[key_hash] = entry.id
            self._record_event("tenant", f'Admin created revocable app key "{label}"', entry.key_prefix)
            active_count = sum(1 for k in self._admin_api_keys.values() if k.status == "active")
            return ApiKeyCreateResponse(
                key=self._to_public_api_key(entry),
                api_key=raw_secret,
                active_count=active_count,
                max_active_keys=None,
            )

        is_master_admin = principal.role == "admin" and principal.is_master_admin
        tenant_id = target_tenant_id if (is_master_admin and target_tenant_id) else principal.tenant_id
        if not tenant_id or tenant_id not in self._tenants_by_id:
            raise ValueError("Tenant account not found")
        state = self._tenants_by_id[tenant_id]
        if state.record.status == "evicted":
            raise ValueError("Tenant account is evicted")
        if not is_master_admin and state.record.status != "active":
            raise ValueError("Account subscription is paused; renew before creating new API keys.")

        keys = self._ensure_tenant_keys(state)
        active_count = sum(1 for k in keys if k.status == "active")
        if not is_master_admin and active_count >= MAX_USER_API_KEYS:
            raise ValueError(
                f"Maximum of {MAX_USER_API_KEYS} active API keys reached for your account. Revoke an unused key before creating another."
            )

        raw_secret = f"ipc_{secrets.token_hex(20)}"
        key_hash = _sha256_hex(raw_secret)
        entry = InternalApiKey(
            id=f"key_{secrets.token_hex(6)}",
            label=label,
            key_prefix=raw_secret[:12],
            key_hash=key_hash,
            created_at=now_dt,
        )
        keys.append(entry)
        self._tenant_hash_to_id[key_hash] = state.record.id
        self._persist_tenant(state)
        self._record_event("tenant", f'Created API key "{label}" for {state.record.user_id}', entry.key_prefix)
        return ApiKeyCreateResponse(
            key=self._to_public_api_key(entry),
            api_key=raw_secret,
            active_count=active_count + 1,
            max_active_keys=None if is_master_admin else MAX_USER_API_KEYS,
        )

    def revoke_api_key(
        self, principal: AuthPrincipal, key_id: str, target_tenant_id: str | None = None
    ) -> ApiKeyListResponse:
        clean_id = (key_id or "").strip()
        now_dt = _utcnow()
        if principal.role == "admin" and not target_tenant_id:
            if not principal.is_master_admin:
                raise PermissionError("Use your master admin key or ADMIN_LOGIN to revoke Admin App Keys.")
            existing = self._admin_api_keys.get(clean_id)
            if existing is None:
                raise KeyError("API key not found")
            if existing.status != "revoked":
                existing.status = "revoked"
                existing.revoked_at = now_dt
                self._admin_key_hash_to_id.pop(existing.key_hash, None)
                self._record_event("tenant", f'Admin revoked app key "{existing.label}"', existing.key_prefix)
            return self.list_api_keys(principal)

        is_master_admin = principal.role == "admin" and principal.is_master_admin
        tenant_id = target_tenant_id if (is_master_admin and target_tenant_id) else principal.tenant_id
        if not tenant_id or tenant_id not in self._tenants_by_id:
            raise KeyError("Tenant not found")
        state = self._tenants_by_id[tenant_id]
        keys = self._ensure_tenant_keys(state)
        target = next((k for k in keys if k.id == clean_id), None)
        if target is None:
            raise KeyError("API key not found on this account")
        if target.status != "revoked":
            target.status = "revoked"
            target.revoked_at = now_dt
            self._tenant_hash_to_id.pop(target.key_hash, None)
            self._persist_tenant(state)
            self._record_event("tenant", f'Revoked API key "{target.label}" for {state.record.user_id}', target.key_prefix)
        return self.list_api_keys(principal, target_tenant_id)

    def list_tenants(self) -> list[TenantRecord]:
        self.purge_inactive_tenants(force=False)
        now = _utcnow()
        return sorted(
            (self._to_public_tenant(s, now) for s in self._tenants_by_id.values()),
            key=lambda t: t.created_at,
            reverse=True,
        )

    def _mint_recovery_token(self, state: InternalTenantState) -> str:
        token = f"ipr_{secrets.token_hex(16)}"
        salt = secrets.token_hex(12)
        state.recovery_token_salt = salt
        state.recovery_token_hash = _sha256_hex(f"{salt}:{token}")
        state.record.has_recovery_token = True
        return token

    def issue_tenant_key(
        self, name: str, raw_user_id: str | None = None, email: str | None = None
    ) -> TenantCreateResponse:
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("Tenant name cannot be empty")
        if len(self._tenants_by_id) >= self.max_tenants:
            raise ValueError(f"Tenant limit reached ({self.max_tenants})")

        user_id = re.sub(
            r"[^a-z0-9._-]", "", (raw_user_id or clean_name).strip().lower().replace(" ", "-")
        )
        if len(user_id) < 2:
            user_id = f"user_{secrets.token_hex(3)}"
        if user_id in self._tenant_userid_to_id:
            user_id = f"{user_id[:40]}_{secrets.token_hex(2)}"

        clean_email = email.strip().lower() if email and "@" in email else None
        raw_secret = f"ipc_{secrets.token_hex(20)}"
        key_hash = _sha256_hex(raw_secret)
        tenant_id = f"ten_{secrets.token_hex(6)}"
        record = TenantRecord(
            id=tenant_id,
            user_id=user_id,
            name=clean_name,
            email=clean_email,
            key_prefix=raw_secret[:12],
            status="active",
            created_at=_utcnow(),
        )
        state = InternalTenantState(record=record, key_hash=key_hash)
        recovery_token = self._mint_recovery_token(state)
        self._tenants_by_id[tenant_id] = state
        self._tenant_hash_to_id[key_hash] = tenant_id
        self._tenant_userid_to_id[user_id] = tenant_id
        self._persist_tenant(state)
        self._record_event("tenant", f"Admin issued key for {user_id}", record.key_prefix)
        return TenantCreateResponse(
            tenant=self._to_public_tenant(state),
            api_key=raw_secret,
            action="created",
            recovery_token=recovery_token,
        )

    def self_service_tenant_key(
        self,
        raw_user_id: str,
        passcode: str,
        optional_name: str | None = None,
        optional_email: str | None = None,
    ) -> TenantCreateResponse:
        if self.tenant_mode != "team":
            raise PermissionError("Host is in Personal mode. Ask admin to switch to Team Mode.")
        self.purge_inactive_tenants(force=False)

        user_id = re.sub(r"\s+", "-", raw_user_id.strip().lower())
        if not USER_ID_RE.match(user_id):
            raise ValueError(
                "User ID must be 2-48 chars (letters, numbers, dots, underscores, hyphens)."
            )
        if not passcode or len(passcode) < 4:
            raise ValueError("Passcode must be at least 4 characters.")

        clean_email = (
            optional_email.strip().lower()
            if optional_email and "@" in optional_email.strip()
            else None
        )

        existing_id = self._tenant_userid_to_id.get(user_id)
        if existing_id and existing_id in self._tenants_by_id:
            state = self._tenants_by_id[existing_id]
            if not state.passcode_hash or not state.passcode_salt:
                raise PermissionError("This User ID is admin-managed. Choose a new User ID.")
            matched, needs_upgrade = _verify_passcode(
                passcode, state.passcode_salt, state.passcode_hash
            )
            if not matched:
                raise PermissionError("Passcode did not match this User ID.")
            if state.record.status == "evicted":
                raise PermissionError(
                    f"This User ID was evicted ({state.record.evict_reason or 'admin action'})."
                )
            if self.charge_for_team_mode and state.record.status == "paused":
                raise PaymentRequiredError(
                    "Your Team Mode subscription expired past its renewal grace window. Renew to unpause your key."
                )
            if needs_upgrade:
                state.passcode_hash = _hash_passcode_scrypt(passcode, state.passcode_salt)
            state.passcode_vault = encrypt_passcode_vault(passcode, self._vault_secret())

            self._tenant_hash_to_id.pop(state.key_hash, None)
            new_secret = f"ipc_{secrets.token_hex(20)}"
            new_hash = _sha256_hex(new_secret)
            state.key_hash = new_hash
            state.record.key_prefix = new_secret[:12]
            if optional_name and optional_name.strip():
                state.record.name = optional_name.strip()[:64]
            if clean_email:
                state.record.email = clean_email
            recovery_token = self._mint_recovery_token(state)
            self._tenant_hash_to_id[new_hash] = state.record.id
            self._persist_tenant(state)
            self._record_event(
                "tenant", f"User {user_id} rotated self-service key", state.record.key_prefix
            )
            return TenantCreateResponse(
                tenant=self._to_public_tenant(state),
                api_key=new_secret,
                action="rotated",
                recovery_token=recovery_token,
            )

        if self.charge_for_team_mode:
            raise PaymentRequiredError(
                f"Paid Team Mode is active on this server ({self.team_currency} {self.team_price_monthly:.2f}/mo or {self.team_currency} {self.team_price_yearly:.2f}/yr). Complete checkout or self-host IPcraze free via GitHub / pip install ipcraze."
            )

        if len(self._tenants_by_id) >= self.max_tenants:
            raise ValueError(f"Host tenant limit reached ({self.max_tenants}). Contact admin.")

        salt = secrets.token_hex(16)
        passcode_hash = _hash_passcode_scrypt(passcode, salt)
        raw_secret = f"ipc_{secrets.token_hex(20)}"
        key_hash = _sha256_hex(raw_secret)
        tenant_id = f"ten_{secrets.token_hex(6)}"
        display_name = (
            optional_name.strip()[:64] if optional_name and optional_name.strip() else user_id
        )

        record = TenantRecord(
            id=tenant_id,
            user_id=user_id,
            name=display_name,
            email=clean_email,
            key_prefix=raw_secret[:12],
            status="active",
            created_at=_utcnow(),
        )
        state = InternalTenantState(
            record=record,
            key_hash=key_hash,
            passcode_salt=salt,
            passcode_hash=passcode_hash,
            passcode_vault=encrypt_passcode_vault(passcode, self._vault_secret()),
        )
        recovery_token = self._mint_recovery_token(state)
        self._tenants_by_id[tenant_id] = state
        self._tenant_hash_to_id[key_hash] = tenant_id
        self._tenant_userid_to_id[user_id] = tenant_id
        self._persist_tenant(state)
        self._record_event("tenant", f"Self-service key minted for {user_id}", record.key_prefix)
        return TenantCreateResponse(
            tenant=self._to_public_tenant(state),
            api_key=raw_secret,
            action="created",
            recovery_token=recovery_token,
        )

    def request_passcode_reinstatement(
        self,
        raw_user_id: str,
        raw_email: str,
        recovery_token: str,
        payment_ref: str | None = None,
        base_url: str = "",
    ) -> ReinstatementRequestResponse:
        user_id = re.sub(r"\s+", "-", raw_user_id.strip().lower())
        email = raw_email.strip().lower()
        tenant_id = self._tenant_userid_to_id.get(user_id)
        if not tenant_id or tenant_id not in self._tenants_by_id:
            raise PermissionError("Recovery details did not match any active ledger record.")
        state = self._tenants_by_id[tenant_id]
        if state.record.status == "evicted":
            raise PermissionError("This User ID was evicted and cannot be reinstated automatically.")
        if not state.record.email or not hmac.compare_digest(state.record.email.lower(), email):
            raise PermissionError("Recovery details did not match any active ledger record.")
        if not state.recovery_token_salt or not state.recovery_token_hash:
            raise PermissionError("No recovery token is registered for this User ID.")
        expected = _sha256_hex(f"{state.recovery_token_salt}:{recovery_token.strip()}")
        if not hmac.compare_digest(expected, state.recovery_token_hash):
            raise PermissionError("Recovery token did not match our CSV ledger.")
        if payment_ref and payment_ref.strip() and state.record.payment_ref:
            if not hmac.compare_digest(payment_ref.strip(), state.record.payment_ref):
                raise PermissionError("Payment reference did not match our CSV ledger.")

        now = _utcnow()
        expires_at = now + timedelta(minutes=15)
        token_id = secrets.token_hex(16)
        sig = hmac.new(
            self._vault_secret().encode("utf-8"),
            f"{token_id}:{tenant_id}:{int(expires_at.timestamp())}".encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()[:32]
        signed_token = f"{token_id}.{sig}"
        reset_code = secrets.token_hex(3).upper()

        self._pending_reinstatements[token_id] = PendingReinstatement(
            token_id=token_id,
            tenant_id=tenant_id,
            user_id=user_id,
            email=email,
            reset_code_hash=_sha256_hex(f"{user_id}:{reset_code}"),
            expires_at=expires_at,
        )
        # Bound pending reinstatement cache
        if len(self._pending_reinstatements) > 500:
            expired_keys = [
                k for k, v in self._pending_reinstatements.items() if v.used or v.expires_at <= now
            ]
            for k in expired_keys:
                self._pending_reinstatements.pop(k, None)

        link_prefix = base_url.rstrip("/")
        reinstatement_link = f"{link_prefix}/?reinstate={signed_token}"
        self._record_event(
            "tenant", f"Verified reinstatement request for {user_id}", f"expires={expires_at.isoformat()}"
        )
        return ReinstatementRequestResponse(
            verified=True,
            user_id=user_id,
            email=email,
            reinstatement_link=reinstatement_link,
            reset_code=reset_code,
            expires_at=expires_at,
        )

    def complete_passcode_reinstatement(
        self,
        new_passcode: str,
        reinstatement_token: str | None = None,
        user_id: str | None = None,
        reset_code: str | None = None,
    ) -> TenantCreateResponse:
        if not new_passcode or len(new_passcode) < 4:
            raise ValueError("New passcode must be at least 4 characters.")

        now = _utcnow()
        matched_entry: PendingReinstatement | None = None

        if reinstatement_token and "." in reinstatement_token:
            token_id, provided_sig = reinstatement_token.strip().split(".", 1)
            entry = self._pending_reinstatements.get(token_id)
            if entry and not entry.used and entry.expires_at > now:
                expected_sig = hmac.new(
                    self._vault_secret().encode("utf-8"),
                    f"{entry.token_id}:{entry.tenant_id}:{int(entry.expires_at.timestamp())}".encode("utf-8"),
                    hashlib.sha256,
                ).hexdigest()[:32]
                if hmac.compare_digest(provided_sig, expected_sig):
                    matched_entry = entry
        elif user_id and reset_code:
            clean_uid = re.sub(r"\s+", "-", user_id.strip().lower())
            code_hash = _sha256_hex(f"{clean_uid}:{reset_code.strip().upper()}")
            for entry in self._pending_reinstatements.values():
                if (
                    not entry.used
                    and entry.expires_at > now
                    and entry.user_id == clean_uid
                    and hmac.compare_digest(entry.reset_code_hash, code_hash)
                ):
                    matched_entry = entry
                    break

        if matched_entry is None:
            raise PermissionError("Reinstatement link or reset code is invalid or expired.")

        state = self._tenants_by_id.get(matched_entry.tenant_id)
        if state is None or state.record.status == "evicted":
            raise PermissionError("Account is no longer eligible for reinstatement.")

        matched_entry.used = True
        salt = secrets.token_hex(16)
        state.passcode_salt = salt
        state.passcode_hash = _hash_passcode_scrypt(new_passcode, salt)
        state.passcode_vault = encrypt_passcode_vault(new_passcode, self._vault_secret())

        self._tenant_hash_to_id.pop(state.key_hash, None)
        new_secret = f"ipc_{secrets.token_hex(20)}"
        new_hash = _sha256_hex(new_secret)
        state.key_hash = new_hash
        state.record.key_prefix = new_secret[:12]
        recovery_token = self._mint_recovery_token(state)
        self._tenant_hash_to_id[new_hash] = state.record.id
        self._persist_tenant(state)
        self._record_event(
            "tenant", f"Reinstated passcode & rotated key for {state.record.user_id}", state.record.key_prefix
        )
        return TenantCreateResponse(
            tenant=self._to_public_tenant(state),
            api_key=new_secret,
            action="rotated",
            recovery_token=recovery_token,
        )

    def get_csv_ledger_snapshot(self, query: str = "") -> tuple[list[CsvLedgerRow], str]:
        self.purge_inactive_tenants(force=False)
        rows = self._build_csv_rows()
        q = query.strip().lower()
        if q:
            rows = [
                r
                for r in rows
                if q in r.user_id.lower()
                or q in r.email.lower()
                or q in r.name.lower()
                or q in r.tenant_id.lower()
                or q in r.payment_ref.lower()
                or q in r.key_prefix.lower()
            ]
        return rows, render_csv_ledger(rows)

    def evict_tenant(self, tenant_id: str, reason: str) -> TenantRecord:
        state = self._tenants_by_id.get(tenant_id)
        if state is None:
            raise KeyError(tenant_id)
        state.record.status = "evicted"
        state.record.evicted_at = _utcnow()
        state.record.evict_reason = reason
        self._persist_tenant(state)
        self._record_event("tenant", f"Evicted tenant {state.record.user_id}", reason)
        return self._to_public_tenant(state)

    def restore_tenant(self, tenant_id: str) -> TenantRecord:
        state = self._tenants_by_id.get(tenant_id)
        if state is None:
            raise KeyError(tenant_id)
        state.record.status = "active"
        state.record.evicted_at = None
        state.record.evict_reason = None
        state.record.last_used_at = _utcnow()
        self._persist_tenant(state)
        self._record_event("tenant", f"Restored tenant {state.record.user_id}")
        return self._to_public_tenant(state)

    # --- Configuration & Snapshot ---

    def get_config_view(self, is_admin: bool = False) -> PoolConfigView:
        default_set = set(DEFAULT_PROXY_SOURCES)
        revealed_for_caller = is_admin and self.expose_sources
        if revealed_for_caller:
            visible_sources = list(self.enabled_sources)
            hidden_count = 0
        else:
            visible_sources = [s for s in self.enabled_sources if s not in default_set]
            hidden_count = sum(1 for s in self.enabled_sources if s in default_set)

        providers_status = [
            PaymentProviderStatus(
                provider="stripe",
                enabled="stripe" in self.enabled_payment_providers,
                configured=bool(self._settings.stripe_secret_key.strip()),
                mode="live"
                if self._settings.stripe_secret_key.strip().startswith("sk_live_")
                else "sandbox",
            ),
            PaymentProviderStatus(
                provider="paypal",
                enabled="paypal" in self.enabled_payment_providers,
                configured=bool(
                    self._settings.paypal_client_id.strip()
                    and self._settings.paypal_client_secret.strip()
                ),
                mode=self._settings.paypal_mode,
            ),
            PaymentProviderStatus(
                provider="flutterwave",
                enabled="flutterwave" in self.enabled_payment_providers,
                configured=bool(
                    self._settings.flutterwave_client_id.strip()
                    and self._settings.flutterwave_client_secret.strip()
                ),
                mode=self._settings.flutterwave_mode,
            ),
        ]

        return PoolConfigView(
            echo_url=self.echo_url,
            echo_mode=self.echo_mode,
            tenant_mode=self.tenant_mode,
            pool_visibility=self.pool_visibility,  # type: ignore[arg-type]
            expose_sources=revealed_for_caller,
            validation_timeout_sec=self.validation_timeout_sec,
            max_concurrency=self.max_concurrency,
            min_pool_size=self.min_pool_size,
            max_pool_size=self.max_pool_size,
            quarantine_ttl_sec=self.quarantine_ttl_sec,
            inactive_ttl_days=self.inactive_ttl_days,
            auto_evict_inactive=self.auto_evict_inactive,
            health_sweep_interval_sec=self.health_sweep_interval_sec,
            tenant_rpm_limit=self.tenant_rpm_limit,
            max_tenants=self.max_tenants,
            session_ttl_sec=self.session_ttl_sec,
            gateway_enabled=self._settings.proxy_gateway_enabled,
            gateway_port=int(self.gateway_port_fn()),
            telegram_configured=bool(self.telegram_bot_token.strip() and self.telegram_chat_id.strip()),
            discord_configured=bool(self.discord_webhook_url.strip()),
            telegram_chat_id=self.telegram_chat_id if is_admin else "",
            telegram_bot_token_masked=_mask_secret(self.telegram_bot_token) if is_admin else "",
            discord_webhook_masked=_mask_secret(self.discord_webhook_url) if is_admin else "",
            enabled_protocols=list(self.enabled_protocols),
            enabled_sources=visible_sources,
            hidden_source_count=hidden_count,
            charge_for_team_mode=self.charge_for_team_mode,
            team_price_monthly=self.team_price_monthly,
            team_price_yearly=self.team_price_yearly,
            team_currency=self.team_currency,
            plan_grace_days=self.plan_grace_days,
            enabled_payment_providers=list(self.enabled_payment_providers),
            payment_providers_status=providers_status,
            users_csv_path=self._settings.users_csv_path if is_admin else "",
            ads_enabled=self.ads_enabled,
            ads_provider=self.ads_provider,
            ads_hide_for_paid_tenants=self.ads_hide_for_paid_tenants,
            adsense_client=self.adsense_client,
            adsense_slot_top=self.adsense_slot_top,
            adsense_slot_bottom=self.adsense_slot_bottom,
            custom_ad_badge=self.custom_ad_badge,
            custom_ad_title=self.custom_ad_title,
            custom_ad_description=self.custom_ad_description,
            custom_ad_cta=self.custom_ad_cta,
            custom_ad_url=self.custom_ad_url,
            custom_ad_image_url=self.custom_ad_image_url,
        )

    def _record_manual_sources(self, owner_key: str, urls: list[str]) -> None:
        if not urls:
            return
        default_set = set(DEFAULT_PROXY_SOURCES)
        bucket = self._manual_source_history.setdefault(owner_key, set())
        for url in urls:
            if url not in default_set:
                bucket.add(url)

    def update_config(
        self,
        patch: PoolConfigUpdate,
        is_admin: bool = True,
        owner_key: str = "admin",
    ) -> PoolConfigView:
        if is_admin:
            if patch.echo_url is not None:
                self.echo_url = patch.echo_url.strip()
            if patch.echo_mode is not None:
                self.echo_mode = patch.echo_mode
            if patch.tenant_mode is not None:
                self.tenant_mode = patch.tenant_mode
            if patch.pool_visibility is not None:
                self.pool_visibility = patch.pool_visibility
            if patch.expose_sources is not None:
                self.expose_sources = patch.expose_sources
            if patch.validation_timeout_sec is not None:
                self.validation_timeout_sec = patch.validation_timeout_sec
            if patch.max_concurrency is not None:
                self.max_concurrency = patch.max_concurrency
            if patch.min_pool_size is not None:
                self.min_pool_size = patch.min_pool_size
            if patch.max_pool_size is not None:
                self.max_pool_size = patch.max_pool_size
            if patch.quarantine_ttl_sec is not None:
                self.quarantine_ttl_sec = patch.quarantine_ttl_sec
            if patch.inactive_ttl_days is not None:
                self.inactive_ttl_days = patch.inactive_ttl_days
            if patch.auto_evict_inactive is not None:
                self.auto_evict_inactive = patch.auto_evict_inactive
            if patch.health_sweep_interval_sec is not None:
                self.health_sweep_interval_sec = patch.health_sweep_interval_sec
            if patch.tenant_rpm_limit is not None:
                self.tenant_rpm_limit = patch.tenant_rpm_limit
            if patch.max_tenants is not None:
                self.max_tenants = patch.max_tenants
            if patch.session_ttl_sec is not None:
                self.session_ttl_sec = patch.session_ttl_sec
            if patch.telegram_bot_token is not None:
                self.telegram_bot_token = patch.telegram_bot_token.strip()
            if patch.telegram_chat_id is not None:
                self.telegram_chat_id = patch.telegram_chat_id.strip()
            if patch.discord_webhook_url is not None:
                self.discord_webhook_url = validate_discord_webhook_url(patch.discord_webhook_url)
            if patch.enabled_protocols is not None and len(patch.enabled_protocols) > 0:
                self.enabled_protocols = list(dict.fromkeys(patch.enabled_protocols))
            if patch.charge_for_team_mode is not None:
                self.charge_for_team_mode = patch.charge_for_team_mode
            if patch.team_price_monthly is not None:
                self.team_price_monthly = round(float(patch.team_price_monthly), 2)
            if patch.team_price_yearly is not None:
                self.team_price_yearly = round(float(patch.team_price_yearly), 2)
            if patch.team_currency is not None:
                self.team_currency = patch.team_currency.strip().upper()[:3]
            if patch.plan_grace_days is not None:
                self.plan_grace_days = patch.plan_grace_days
            if patch.enabled_payment_providers is not None:
                self.enabled_payment_providers = list(dict.fromkeys(patch.enabled_payment_providers))
            if patch.ads_enabled is not None:
                self.ads_enabled = patch.ads_enabled
            if patch.ads_provider is not None and patch.ads_provider in VALID_ADS_PROVIDERS:
                self.ads_provider = patch.ads_provider
            if patch.ads_hide_for_paid_tenants is not None:
                self.ads_hide_for_paid_tenants = patch.ads_hide_for_paid_tenants
            if patch.adsense_client is not None:
                self.adsense_client = _sanitize_adsense_client(patch.adsense_client)
            if patch.adsense_slot_top is not None:
                self.adsense_slot_top = _sanitize_ad_slot(patch.adsense_slot_top)
            if patch.adsense_slot_bottom is not None:
                self.adsense_slot_bottom = _sanitize_ad_slot(patch.adsense_slot_bottom)
            if patch.custom_ad_badge is not None:
                self.custom_ad_badge = patch.custom_ad_badge.strip()[:24] or "sponsored"
            if patch.custom_ad_title is not None:
                self.custom_ad_title = patch.custom_ad_title.strip()[:90]
            if patch.custom_ad_description is not None:
                self.custom_ad_description = patch.custom_ad_description.strip()[:200]
            if patch.custom_ad_cta is not None:
                self.custom_ad_cta = patch.custom_ad_cta.strip()[:32] or "Learn More"
            if patch.custom_ad_url is not None:
                self.custom_ad_url = _sanitize_https_url(patch.custom_ad_url)
            if patch.custom_ad_image_url is not None:
                self.custom_ad_image_url = _sanitize_https_url(patch.custom_ad_image_url)

        if patch.enabled_sources is not None:
            cleaned = [s.strip() for s in patch.enabled_sources if s.strip()]
            default_set = set(DEFAULT_PROXY_SOURCES)
            custom_urls = [s for s in cleaned if s not in default_set]
            self._record_manual_sources(owner_key, custom_urls)

            if is_admin and self.expose_sources:
                self.enabled_sources = list(dict.fromkeys(cleaned))
            else:
                kept_builtins = [s for s in self.enabled_sources if s in default_set]
                self.enabled_sources = list(dict.fromkeys(kept_builtins + custom_urls))

        self._persist_config()
        self._record_event(
            "config",
            "Updated pool configuration" if is_admin else f"Updated custom sources ({owner_key})",
            f"echo={self.echo_mode}",
        )
        return self.get_config_view(is_admin=is_admin)

    def reinject_default_sources(
        self, is_admin: bool = True, owner_key: str = "admin"
    ) -> PoolConfigView:
        active_set = set(self.enabled_sources)
        if is_admin:
            all_manual = [u for bucket in self._manual_source_history.values() for u in bucket]
            self.enabled_sources = list(
                dict.fromkeys(DEFAULT_PROXY_SOURCES + self.enabled_sources + all_manual)
            )
            self._persist_config()
            self._record_event("config", "Admin reinjected default & saved scraping sources")
            return self.get_config_view(is_admin=True)

        owner_manual = list(self._manual_source_history.get(owner_key, set()))
        deleted_manual = [u for u in owner_manual if u not in active_set]
        if not deleted_manual:
            raise PermissionError(
                "Admin PROXY_POOL_API_KEY required to reinject built-in scraping sources (no deleted manual directory URLs found for your key)."
            )
        self.enabled_sources = list(dict.fromkeys(self.enabled_sources + deleted_manual))
        self._persist_config()
        self._record_event(
            "config",
            f"Restored {len(deleted_manual)} deleted manual source(s)",
            owner_key,
        )
        return self.get_config_view(is_admin=False)

    def _purge_expired_sticky_sessions(self) -> None:
        now = time.monotonic()
        expired = [k for k, v in self._sticky_sessions.items() if v.expires_at <= now]
        for k in expired:
            self._sticky_sessions.pop(k, None)

    @staticmethod
    def _redact_endpoint_text(text: str) -> str:
        scrubbed = re.sub(
            r"\b(?:https?|socks[45])://[^\s,;)]+",
            "[redacted-endpoint]",
            text,
            flags=re.IGNORECASE,
        )
        return re.sub(r"\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b", "[redacted-ip]", scrubbed)

    def get_snapshot(
        self, is_admin: bool = False, viewer_role: str | None = None
    ) -> PoolSnapshot:
        role = viewer_role if viewer_role in {"anonymous", "tenant", "admin"} else (
            "admin" if is_admin else "anonymous"
        )
        is_admin_flag = role == "admin"
        can_view_raw = is_admin_flag or (
            role == "tenant" and self.pool_visibility == "authenticated"
        )

        self._purge_expired_quarantine()
        self._purge_expired_sticky_sessions()
        self.purge_inactive_tenants(force=False)
        proxies = sorted(self._proxies.values(), key=lambda p: p.latency_ms)
        latencies = [p.latency_ms for p in proxies]
        med = int(median(latencies)) if latencies else None
        active_tenants = sum(
            1 for s in self._tenants_by_id.values() if s.record.status == "active"
        )
        evicted_tenants = sum(
            1 for s in self._tenants_by_id.values() if s.record.status == "evicted"
        )

        metrics = PoolMetrics(
            healthy_count=len(proxies),
            quarantined_count=len(self._quarantine),
            median_latency_ms=med,
            total_leases=self.total_leases,
            total_evictions=self.total_evictions,
            total_relays=self.total_relays,
            successful_relays=self.successful_relays,
            active_tenants_count=active_tenants,
            evicted_tenants_count=evicted_tenants,
            gateway_active_connections=int(self.gateway_active_connections_fn()),
            active_sticky_sessions=len(self._sticky_sessions),
            replenish_in_flight=self._replenish_task is not None and not self._replenish_task.done(),
            last_replenish_at=self.last_replenish_at,
        )

        default_set = set(DEFAULT_PROXY_SOURCES)
        reveal_builtins = is_admin_flag and self.expose_sources
        masked_proxies: list[ProxyRecord] = []
        for p in proxies:
            safe_source = (
                "built-in-directory"
                if (not reveal_builtins and p.source in default_set)
                else ("custom-directory" if not can_view_raw else p.source)
            )
            if not can_view_raw:
                masked_proxies.append(
                    p.model_copy(
                        update={
                            "id": f"redacted:{_sha256_hex(p.id)[:12]}",
                            "host": "•••.•••.•••.•••",
                            "port": 0,
                            "exit_ip": None,
                            "source": safe_source,
                        }
                    )
                )
            elif safe_source != p.source:
                masked_proxies.append(p.model_copy(update={"source": safe_source}))
            else:
                masked_proxies.append(p)

        visible_events = (
            list(self._events)
            if can_view_raw
            else [
                evt.model_copy(
                    update={
                        "message": self._redact_endpoint_text(evt.message),
                        "detail": self._redact_endpoint_text(evt.detail)
                        if evt.detail
                        else None,
                    }
                )
                for evt in self._events
            ]
        )

        return PoolSnapshot(
            runtime="fastapi",
            viewer={  # type: ignore[arg-type]
                "authenticated": role != "anonymous",
                "role": role,
                "proxies_redacted": not can_view_raw,
            },
            metrics=metrics,
            config=self.get_config_view(is_admin=is_admin_flag),
            proxies=masked_proxies,
            events=visible_events,
        )

    def render_prometheus_metrics(self) -> str:
        self._purge_expired_quarantine()
        self._purge_expired_sticky_sessions()
        latencies = [p.latency_ms for p in self._proxies.values()]
        med = int(median(latencies)) if latencies else 0
        active_tenants = sum(
            1 for s in self._tenants_by_id.values() if s.record.status == "active"
        )
        evicted_tenants = sum(
            1 for s in self._tenants_by_id.values() if s.record.status == "evicted"
        )
        lines = [
            "# HELP ipcraze_healthy_proxies Current validated healthy proxies in pool",
            "# TYPE ipcraze_healthy_proxies gauge",
            f"ipcraze_healthy_proxies {len(self._proxies)}",
            "# HELP ipcraze_quarantined_proxies Current proxies in cooldown quarantine",
            "# TYPE ipcraze_quarantined_proxies gauge",
            f"ipcraze_quarantined_proxies {len(self._quarantine)}",
            "# HELP ipcraze_median_latency_ms Median proxy echo latency in milliseconds",
            "# TYPE ipcraze_median_latency_ms gauge",
            f"ipcraze_median_latency_ms {med}",
            "# HELP ipcraze_leases_total Total proxy leases served",
            "# TYPE ipcraze_leases_total counter",
            f"ipcraze_leases_total {self.total_leases}",
            "# HELP ipcraze_evictions_total Total proxy evictions recorded",
            "# TYPE ipcraze_evictions_total counter",
            f"ipcraze_evictions_total {self.total_evictions}",
            "# HELP ipcraze_relays_total Total relay attempts",
            "# TYPE ipcraze_relays_total counter",
            f"ipcraze_relays_total {self.total_relays}",
            "# HELP ipcraze_relays_successful_total Total successful relay responses",
            "# TYPE ipcraze_relays_successful_total counter",
            f"ipcraze_relays_successful_total {self.successful_relays}",
            "# HELP ipcraze_active_tenants Active multi-tenant API keys",
            "# TYPE ipcraze_active_tenants gauge",
            f"ipcraze_active_tenants {active_tenants}",
            "# HELP ipcraze_evicted_tenants Evicted multi-tenant API keys",
            "# TYPE ipcraze_evicted_tenants gauge",
            f"ipcraze_evicted_tenants {evicted_tenants}",
            "# HELP ipcraze_gateway_active_connections Open connections on the forward proxy port",
            "# TYPE ipcraze_gateway_active_connections gauge",
            f"ipcraze_gateway_active_connections {int(self.gateway_active_connections_fn())}",
            "# HELP ipcraze_active_sticky_sessions Active sticky session bindings",
            "# TYPE ipcraze_active_sticky_sessions gauge",
            f"ipcraze_active_sticky_sessions {len(self._sticky_sessions)}",
        ]
        return "\n".join(lines) + "\n"

    # --- Ingestion, Validation, Rotation, Eviction ---

    def _parse_candidates_from_text(self, text: str, source_url: str) -> list[CandidateProxy]:
        lower_url = source_url.lower()
        inferred_proto: ProxyProtocol = (
            "socks4" if "socks4" in lower_url else "socks5" if "socks" in lower_url else "http"
        )
        found: list[CandidateProxy] = []
        seen: set[str] = set()

        for host, port_str, country in HTML_TABLE_RE.findall(text):
            port = int(port_str)
            if 1 <= port <= 65535 and _is_public_ipv4(host):
                proto: ProxyProtocol = "https" if "sslproxies" in lower_url else inferred_proto
                cid = f"{proto}://{host}:{port}"
                if cid not in seen:
                    seen.add(cid)
                    found.append(
                        CandidateProxy(
                            protocol=proto,
                            host=host,
                            port=port,
                            source=source_url,
                            country=country.upper() if country else None,
                        )
                    )

        for match in IP_PORT_RE.finditer(text):
            raw_proto = match.group("proto")
            proto_str = raw_proto.lower() if raw_proto else inferred_proto
            if proto_str not in {"http", "https", "socks4", "socks5"}:
                proto_str = inferred_proto
            proto = proto_str  # type: ignore[assignment]
            host = match.group("host")
            port = int(match.group("port"))
            uname = match.group("user")
            pwd = match.group("pass")
            country = match.group("country")
            if 1 <= port <= 65535 and _is_public_ipv4(host):
                cid = f"{proto}://{host}:{port}"
                if cid not in seen:
                    seen.add(cid)
                    found.append(
                        CandidateProxy(
                            protocol=proto,
                            host=host,
                            port=port,
                            source=source_url,
                            username=uname,
                            password=pwd,
                            country=country.upper() if country else None,
                        )
                    )

        return found

    async def _scrape_source(self, source_url: str) -> list[CandidateProxy]:
        await self.startup()
        assert self._session is not None
        try:
            current_url = source_url
            timeout = aiohttp.ClientTimeout(total=8.0, connect=4.0)
            for _hop in range(3):
                await validate_outbound_url(current_url, allow_private=self.allow_private_relay)
                async with self._session.get(
                    current_url, timeout=timeout, allow_redirects=False
                ) as resp:
                    if resp.status in {301, 302, 303, 307, 308}:
                        location = resp.headers.get("Location")
                        if not location:
                            return []
                        current_url = urljoin(current_url, location.strip())
                        continue
                    if resp.status >= 400:
                        return []
                    body = await resp.text(errors="ignore")
                    return self._parse_candidates_from_text(body, source_url)
            return []
        except Exception:
            return []

    def _classify_anonymity(self, raw_body: str, exit_ip: str | None) -> AnonymityLevel:
        lower = raw_body.lower()
        if self._host_public_ip and exit_ip and exit_ip == self._host_public_ip:
            return "transparent"
        if "x-forwarded-for" in lower or "x-real-ip" in lower or '"via"' in lower:
            if self._host_public_ip and self._host_public_ip in raw_body:
                return "transparent"
            return "anonymous"
        if exit_ip:
            return "elite"
        return "unknown"

    async def validate_candidate(
        self, candidate: CandidateProxy, semaphore: asyncio.Semaphore
    ) -> ProxyRecord | None:
        await self.startup()
        if candidate.protocol not in self.enabled_protocols:
            return None
        if self._is_quarantined(candidate.id):
            return None

        target_url = self._resolve_echo_url(candidate.protocol)
        timeout = aiohttp.ClientTimeout(
            total=self.validation_timeout_sec,
            connect=min(3.0, self.validation_timeout_sec),
        )

        async with semaphore:
            started = time.perf_counter()
            if candidate.protocol in {"socks4", "socks5"}:
                auth_part = (
                    f"{candidate.username}:{candidate.password}@"
                    if (candidate.username and candidate.password and candidate.protocol == "socks5")
                    else ""
                )
                socks_url = f"{candidate.protocol}://{auth_part}{candidate.host}:{candidate.port}"
                connector = ProxyConnector.from_url(socks_url, rdns=True)
                try:
                    async with aiohttp.ClientSession(connector=connector) as socks_session:
                        async with socks_session.get(
                            target_url, timeout=timeout, ssl=False
                        ) as resp:
                            if resp.status >= 400:
                                return None
                            raw = await resp.text(errors="ignore")
                except Exception:
                    return None
                finally:
                    await connector.close()
            else:
                assert self._session is not None
                proxy_url = f"http://{candidate.host}:{candidate.port}"
                proxy_auth = (
                    aiohttp.BasicAuth(candidate.username, candidate.password)
                    if (candidate.username is not None and candidate.password is not None)
                    else None
                )
                try:
                    async with self._session.get(
                        target_url,
                        proxy=proxy_url,
                        proxy_auth=proxy_auth,
                        timeout=timeout,
                        ssl=False,
                    ) as resp:
                        if resp.status >= 400:
                            return None
                        raw = await resp.text(errors="ignore")
                except Exception:
                    return None

            latency_ms = max(1, int((time.perf_counter() - started) * 1000))
            exit_ip, detected_country = self._extract_exit_info(raw)
            anonymity = self._classify_anonymity(raw, exit_ip)
            resolved_country = _normalize_iso2(candidate.country) or detected_country
            if not resolved_country:
                resolved_country = await self._lookup_ip_country(exit_ip or candidate.host)
            supports_https = (
                target_url.lower().startswith("https://")
                or candidate.protocol in {"socks5", "https"}
            )
            if candidate.username is not None and candidate.password is not None:
                self._proxy_auth[candidate.id] = (candidate.username, candidate.password)
            return ProxyRecord(
                id=candidate.id,
                protocol=candidate.protocol,
                host=candidate.host,
                port=candidate.port,
                latency_ms=latency_ms,
                success_count=1,
                failure_count=0,
                last_checked_at=_utcnow(),
                last_leased_at=None,
                source=candidate.source,
                exit_ip=exit_ip,
                anonymity=anonymity,
                country=resolved_country,
                has_auth=bool(candidate.username and candidate.password),
                supports_https=supports_https,
            )

    async def _lookup_ip_country(self, ip_or_host: str | None) -> str | None:
        clean = (ip_or_host or "").strip()
        if not _is_public_ip(clean):
            return None
        now_mono = time.monotonic()
        cached = self._geoip_cache.get(clean)
        if cached is not None and cached[1] > now_mono:
            self._geoip_cache.move_to_end(clean)
            return cached[0]

        country: str | None = None
        if self._session is not None and not self._session.closed:
            geo_timeout = aiohttp.ClientTimeout(total=1.5)
            try:
                async with self._session.get(
                    f"https://api.country.is/{clean}",
                    timeout=geo_timeout,
                    headers={"Accept": "application/json", "User-Agent": "IPcraze/1.0"},
                ) as resp:
                    if resp.status == 200:
                        data = await resp.json(content_type=None)
                        if isinstance(data, dict):
                            country = _normalize_iso2(data.get("country"))
            except Exception:
                pass
            if not country:
                try:
                    async with self._session.get(
                        f"http://ip-api.com/json/{clean}?fields=status,countryCode",
                        timeout=geo_timeout,
                        headers={"Accept": "application/json", "User-Agent": "IPcraze/1.0"},
                    ) as resp:
                        if resp.status == 200:
                            data = await resp.json(content_type=None)
                            if isinstance(data, dict) and data.get("status") == "success":
                                country = _normalize_iso2(data.get("countryCode"))
                except Exception:
                    pass

        self._geoip_cache[clean] = (country, now_mono + GEOIP_CACHE_TTL_SEC)
        self._geoip_cache.move_to_end(clean)
        while len(self._geoip_cache) > GEOIP_CACHE_MAX_ENTRIES:
            self._geoip_cache.popitem(last=False)
        return country

    @staticmethod
    def _extract_exit_info(raw_body: str) -> tuple[str | None, str | None]:
        snippet = raw_body.strip()[:512]
        try:
            parsed = json.loads(snippet)
            if isinstance(parsed, dict):
                ip_val = parsed.get("ip") or parsed.get("origin") or parsed.get("query")
                country_val = (
                    parsed.get("country")
                    or parsed.get("country_code")
                    or parsed.get("countryCode")
                    or parsed.get("cc")
                    or parsed.get("loc")
                )
                exit_ip = (
                    ip_val.split(",")[0].strip() if isinstance(ip_val, str) and ip_val else None
                )
                country = _normalize_iso2(country_val)
                return exit_ip, country
        except Exception:
            pass
        match = re.search(r"\b(?:\d{1,3}\.){3}\d{1,3}\b", snippet)
        loc_match = re.search(r"(?:^|\n)loc=([A-Z]{2})(?:\r?\n|$)", snippet, re.IGNORECASE)
        return (
            (match.group(0) if match else None),
            (_normalize_iso2(loc_match.group(1)) if loc_match else None),
        )

    VISITOR_REPLENISH_COOLDOWN_SEC = 2 * 60 * 60  # 2 hours
    ADMIN_REPLENISH_COOLDOWN_SEC = 5 * 60  # 5 minutes
    MAX_REPLENISH_COOLDOWN_ENTRIES = 4096

    @staticmethod
    def _format_cooldown_duration(total_seconds: int) -> str:
        secs = max(1, int(total_seconds))
        hours = secs // 3600
        mins = (secs % 3600) // 60
        rem_secs = secs % 60
        if hours > 0:
            return f"{hours}h {mins}m" if mins > 0 else f"{hours}h"
        if mins > 0:
            return f"{mins}m {rem_secs}s" if rem_secs > 0 else f"{mins}m"
        return f"{rem_secs}s"

    def _replenish_cooldown_scope(
        self, principal: AuthPrincipal | None, client_ip: str
    ) -> tuple[bool, int, list[str]]:
        if principal is not None and principal.role == "admin":
            return True, self.ADMIN_REPLENISH_COOLDOWN_SEC, ["admin"]
        clean_ip = (client_ip or "").strip() or "local"
        keys = [f"visitor_ip:{clean_ip}"]
        if principal is not None and principal.tenant_id:
            keys.append(f"visitor_tenant:{principal.tenant_id}")
        return False, self.VISITOR_REPLENISH_COOLDOWN_SEC, keys

    def _prune_replenish_cooldowns(self, now_ts: float) -> None:
        max_window = float(self.VISITOR_REPLENISH_COOLDOWN_SEC)
        expired = [k for k, ts in self._replenish_cooldowns.items() if now_ts - ts >= max_window]
        for k in expired:
            self._replenish_cooldowns.pop(k, None)
        while len(self._replenish_cooldowns) > self.MAX_REPLENISH_COOLDOWN_ENTRIES:
            oldest = next(iter(self._replenish_cooldowns))
            self._replenish_cooldowns.pop(oldest, None)

    def check_replenish_cooldown(
        self, principal: AuthPrincipal | None, client_ip: str
    ) -> dict[str, Any]:
        now_ts = time.time()
        is_admin, cooldown_sec, keys = self._replenish_cooldown_scope(principal, client_ip)
        self._prune_replenish_cooldowns(now_ts)

        if self._replenish_task is not None and not self._replenish_task.done():
            next_at = datetime.fromtimestamp(now_ts + 15, tz=timezone.utc).isoformat()
            return {
                "allowed": False,
                "in_flight": True,
                "retry_after_sec": 15,
                "cooldown_sec": cooldown_sec,
                "next_allowed_at": next_at,
                "detail": "A pool validation pass is already running automatically. Please wait a moment.",
            }

        max_remaining = 0
        for key in keys:
            last_ts = self._replenish_cooldowns.get(key)
            if last_ts is not None:
                remaining = cooldown_sec - int(now_ts - last_ts)
                if remaining > max_remaining:
                    max_remaining = remaining

        if max_remaining > 0:
            next_at = datetime.fromtimestamp(now_ts + max_remaining, tz=timezone.utc).isoformat()
            wait_label = self._format_cooldown_duration(max_remaining)
            detail = (
                f"Admin manual run is limited to once every 5 minutes (pool refreshes automatically). Wait {wait_label} before running again."
                if is_admin
                else f"The pool refreshes automatically. Manual runs are limited to once every 2 hours for visitors — wait {wait_label} before running again."
            )
            return {
                "allowed": False,
                "in_flight": False,
                "retry_after_sec": max_remaining,
                "cooldown_sec": cooldown_sec,
                "next_allowed_at": next_at,
                "detail": detail,
            }

        return {
            "allowed": True,
            "in_flight": False,
            "retry_after_sec": 0,
            "cooldown_sec": cooldown_sec,
            "next_allowed_at": None,
        }

    def record_replenish_cooldown(
        self, principal: AuthPrincipal | None, client_ip: str
    ) -> tuple[int, str]:
        now_ts = time.time()
        _, cooldown_sec, keys = self._replenish_cooldown_scope(principal, client_ip)
        self._prune_replenish_cooldowns(now_ts)
        for key in keys:
            self._replenish_cooldowns.pop(key, None)
            self._replenish_cooldowns[key] = now_ts
        next_at = datetime.fromtimestamp(now_ts + cooldown_sec, tz=timezone.utc).isoformat()
        return cooldown_sec, next_at

    async def replenish_pool(self) -> int:
        async with self._lock:
            if self._replenish_task is not None and not self._replenish_task.done():
                return 0
            self._replenish_task = asyncio.current_task()

        try:
            self._purge_expired_quarantine()
            results = await asyncio.gather(
                *(self._scrape_source(url) for url in self.enabled_sources),
                return_exceptions=True,
            )

            candidates_map: dict[str, CandidateProxy] = {}
            for item in results:
                if isinstance(item, list):
                    for cand in item:
                        if (
                            cand.protocol in self.enabled_protocols
                            and cand.id not in self._proxies
                            and not self._is_quarantined(cand.id)
                        ):
                            candidates_map[cand.id] = cand

            pool_candidates = list(candidates_map.values())
            random.shuffle(pool_candidates)
            pool_candidates = pool_candidates[: self._settings.max_candidates_per_scrape]

            self._record_event(
                "ingest",
                f"Scraped {len(pool_candidates)} candidate proxies",
                f"{len(self.enabled_sources)} sources",
            )

            if not pool_candidates:
                self.last_replenish_at = _utcnow()
                self._maybe_trigger_low_pool_alert("Scrape returned 0 candidates")
                return 0

            sem = asyncio.Semaphore(self.max_concurrency)
            validated = await asyncio.gather(
                *(self.validate_candidate(c, sem) for c in pool_candidates),
                return_exceptions=True,
            )

            admitted = 0
            for record in validated:
                if isinstance(record, ProxyRecord):
                    if len(self._proxies) >= self.max_pool_size:
                        slowest = max(self._proxies.values(), key=lambda p: p.latency_ms)
                        if record.latency_ms >= slowest.latency_ms:
                            continue
                        self._proxies.pop(slowest.id, None)
                        self._proxy_auth.pop(slowest.id, None)
                    self._proxies[record.id] = record
                    admitted += 1

            self.last_replenish_at = _utcnow()
            self._persist_proxies_and_quarantine()
            self._record_event(
                "replenish",
                f"Admitted {admitted} validated proxies",
                f"healthy={len(self._proxies)}",
            )
            if len(self._proxies) == 0:
                self._maybe_trigger_low_pool_alert("Validation admitted 0 healthy proxies")
            return admitted
        finally:
            self._replenish_task = None

    def trigger_background_replenish(self) -> bool:
        if len(self._proxies) >= self.min_pool_size:
            return False
        if self._replenish_task is not None and not self._replenish_task.done():
            return False
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return False
        self._replenish_task = self._spawn_task(self._run_bg_replenish())
        return True

    async def _run_bg_replenish(self) -> None:
        try:
            await self.replenish_pool()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self._record_event("replenish", "Background replenish error", str(exc)[:120])

    def lease_proxy(
        self,
        protocols: list[ProxyProtocol] | None = None,
        exclude_ids: set[str] | None = None,
        tenant_id: str | None = None,
        session_id: str | None = None,
        anonymity: AnonymityLevel | None = None,
        country: str | None = None,
        prefer_https: bool = False,
    ) -> LeaseResponse | None:
        self._purge_expired_sticky_sessions()
        clean_session = session_id.strip() if session_id and session_id.strip() else None
        clean_country = country.strip().upper() if country and country.strip() else None
        use_https_pref = bool(prefer_https) and not protocols

        chosen: ProxyRecord | None = None
        if clean_session:
            binding = self._sticky_sessions.get(clean_session)
            if binding and binding.expires_at > time.monotonic():
                pinned = self._proxies.get(binding.proxy_id)
                if (
                    pinned is not None
                    and (not protocols or pinned.protocol in protocols)
                    and (not exclude_ids or pinned.id not in exclude_ids)
                    and (not anonymity or pinned.anonymity == anonymity)
                    and (not clean_country or pinned.country == clean_country)
                    and (not use_https_pref or pinned.supports_https is not False)
                ):
                    chosen = pinned
                    self._sticky_sessions.move_to_end(clean_session)

        if chosen is None:
            all_eligible = [
                p
                for p in self._proxies.values()
                if (not protocols or p.protocol in protocols)
                and (not exclude_ids or p.id not in exclude_ids)
                and (not anonymity or p.anonymity == anonymity)
                and (not clean_country or p.country == clean_country)
            ]
            if not all_eligible:
                self.trigger_background_replenish()
                self._maybe_trigger_low_pool_alert("Lease pool empty")
                return None

            eligible = all_eligible
            if use_https_pref:
                https_primary = [p for p in all_eligible if p.protocol in {"socks5", "https"}]
                if https_primary:
                    eligible = https_primary
                else:
                    https_confirmed = [p for p in all_eligible if p.supports_https is True]
                    if https_confirmed:
                        eligible = https_confirmed
                    else:
                        not_broken = [p for p in all_eligible if p.supports_https is not False]
                        if not_broken:
                            eligible = not_broken

            now_dt = _utcnow()
            weights: list[float] = []
            for p in eligible:
                base = 1.0 / max(25.0, float(p.latency_ms))
                # Soft cooldown fairness: discourage hammering the exact same proxy within 3s
                if p.last_leased_at and (now_dt - p.last_leased_at).total_seconds() < 3.0:
                    base *= 0.25
                weights.append(base)

            chosen = random.choices(eligible, weights=weights, k=1)[0]
            if clean_session:
                self._sticky_sessions[clean_session] = StickyBinding(
                    proxy_id=chosen.id,
                    expires_at=time.monotonic() + self.session_ttl_sec,
                )
                self._sticky_sessions.move_to_end(clean_session)
                while len(self._sticky_sessions) > 2000:
                    self._sticky_sessions.popitem(last=False)

        chosen.last_leased_at = _utcnow()
        self.total_leases += 1

        if tenant_id and tenant_id in self._tenants_by_id:
            state = self._tenants_by_id[tenant_id]
            state.record.lease_count += 1
            state.record.success_count += 1
            self._persist_tenant(state)

        return LeaseResponse(
            proxy_id=chosen.id,
            proxy_url=self.format_proxy_url(chosen, include_auth=True),
            protocol=chosen.protocol,
            host=chosen.host,
            port=chosen.port,
            latency_ms=chosen.latency_ms,
            exit_ip=chosen.exit_ip,
            anonymity=chosen.anonymity,
            country=chosen.country,
            supports_https=chosen.supports_https,
            session_id=clean_session,
            remaining_healthy=len(self._proxies),
        )

    EVICT_QUORUM_REQUIRED = 3
    EVICT_REPORT_WINDOW_SEC = 30 * 60
    CALLER_AVOID_TTL_SEC = 15 * 60

    def report_proxy_eviction(
        self,
        proxy_id: str,
        reason: str = "client_reported_failure",
        reporter_key: str = "anonymous",
        force: bool = False,
    ) -> EvictResponse:
        if force:
            return self.evict_proxy(proxy_id, reason)

        now_ts = time.time()
        clean_reporter = (reporter_key or "anonymous").strip() or "anonymous"
        avoid_map = self._caller_avoided_proxies.setdefault(clean_reporter, {})
        avoid_map[proxy_id] = now_ts + self.CALLER_AVOID_TTL_SEC

        if proxy_id not in self._proxies:
            return EvictResponse(
                evicted=False,
                proxy_id=proxy_id,
                quarantined_until=None,
                replenish_triggered=False,
                remaining_healthy=len(self._proxies),
                deferred=False,
                reports_count=0,
                reports_required=self.EVICT_QUORUM_REQUIRED,
                note="Proxy is already removed from the active pool.",
            )

        report_map = self._eviction_reports.setdefault(proxy_id, {})
        for key in list(report_map.keys()):
            if now_ts - report_map[key] >= self.EVICT_REPORT_WINDOW_SEC:
                report_map.pop(key, None)
        report_map[clean_reporter] = now_ts

        report_count = len(report_map)
        if report_count >= self.EVICT_QUORUM_REQUIRED:
            self._eviction_reports.pop(proxy_id, None)
            res = self.evict_proxy(proxy_id, f"quorum({report_count}):{reason}")
            return res.model_copy(
                update={
                    "deferred": False,
                    "reports_count": report_count,
                    "reports_required": self.EVICT_QUORUM_REQUIRED,
                    "note": f"Evicted globally after {report_count} distinct callers reported failures.",
                }
            )

        self._record_event(
            "evict",
            f"Deferred eviction for {proxy_id} ({report_count}/{self.EVICT_QUORUM_REQUIRED} reporters)",
            reason,
        )
        return EvictResponse(
            evicted=False,
            proxy_id=proxy_id,
            quarantined_until=None,
            replenish_triggered=(
                self.trigger_background_replenish()
                if len(self._proxies) < self.min_pool_size
                else False
            ),
            remaining_healthy=len(self._proxies),
            deferred=True,
            reports_count=report_count,
            reports_required=self.EVICT_QUORUM_REQUIRED,
            note=f"Avoided for your app for 15m; global eviction requires {self.EVICT_QUORUM_REQUIRED} distinct callers ({report_count}/{self.EVICT_QUORUM_REQUIRED}).",
        )

    def evict_proxy(self, proxy_id: str, reason: str = "client_reported_failure") -> EvictResponse:
        removed = self._proxies.pop(proxy_id, None)
        self._proxy_auth.pop(proxy_id, None)
        self._eviction_reports.pop(proxy_id, None)
        # Drop any sticky sessions bound to the evicted proxy
        for sid in [k for k, v in self._sticky_sessions.items() if v.proxy_id == proxy_id]:
            self._sticky_sessions.pop(sid, None)

        until = self._add_quarantine(proxy_id)
        if removed is not None:
            self.total_evictions += 1
        self._persist_proxies_and_quarantine()
        self._record_event("evict", f"Evicted {proxy_id}", reason)
        triggered = self.trigger_background_replenish()
        if len(self._proxies) == 0:
            self._maybe_trigger_low_pool_alert(f"Evicted last proxy ({reason})")
        return EvictResponse(
            evicted=removed is not None,
            proxy_id=proxy_id,
            quarantined_until=until,
            replenish_triggered=triggered,
            remaining_healthy=len(self._proxies),
        )

    async def probe_proxy(self, proxy_id: str) -> ProbeResponse:
        existing = self._proxies.get(proxy_id)
        if existing is None:
            return ProbeResponse(
                proxy_id=proxy_id,
                alive=False,
                evicted=False,
                error="Proxy not found in active pool",
            )
        creds = self._proxy_auth.get(proxy_id)
        cand = CandidateProxy(
            protocol=existing.protocol,
            host=existing.host,
            port=existing.port,
            source=existing.source,
            username=creds[0] if creds else None,
            password=creds[1] if creds else None,
            country=existing.country,
        )
        sem = asyncio.Semaphore(1)
        updated = await self.validate_candidate(cand, sem)
        if updated is None:
            self.evict_proxy(proxy_id, reason="manual_probe_failed")
            return ProbeResponse(
                proxy_id=proxy_id,
                alive=False,
                evicted=True,
                error="Timed out or rejected by echo endpoint",
            )
        updated.success_count = existing.success_count + 1
        updated.last_leased_at = existing.last_leased_at
        self._proxies[proxy_id] = updated
        self._persist_proxies_and_quarantine()
        self._record_event("validate", f"Probe passed for {proxy_id}", f"{updated.latency_ms} ms")
        return ProbeResponse(
            proxy_id=proxy_id,
            alive=True,
            latency_ms=updated.latency_ms,
            exit_ip=updated.exit_ip,
            anonymity=updated.anonymity,
            evicted=False,
        )

    async def import_proxies(
        self, entries: list[str], validate_now: bool = True
    ) -> ImportProxiesResponse:
        parsed_candidates: list[CandidateProxy] = []
        seen: set[str] = set()
        for line in entries:
            for cand in self._parse_candidates_from_text(line, "manual-import"):
                if cand.id not in seen and cand.protocol in self.enabled_protocols:
                    seen.add(cand.id)
                    parsed_candidates.append(cand)

        added = 0
        rejected = 0
        if not validate_now:
            for cand in parsed_candidates:
                if len(self._proxies) >= self.max_pool_size:
                    rejected += 1
                    continue
                if cand.username is not None and cand.password is not None:
                    self._proxy_auth[cand.id] = (cand.username, cand.password)
                self._proxies[cand.id] = ProxyRecord(
                    id=cand.id,
                    protocol=cand.protocol,
                    host=cand.host,
                    port=cand.port,
                    latency_ms=500,
                    last_checked_at=_utcnow(),
                    source="manual-import",
                    anonymity="unknown",
                    country=cand.country,
                    has_auth=bool(cand.username and cand.password),
                )
                added += 1
        else:
            sem = asyncio.Semaphore(self.max_concurrency)
            results = await asyncio.gather(
                *(self.validate_candidate(c, sem) for c in parsed_candidates),
                return_exceptions=True,
            )
            for item in results:
                if isinstance(item, ProxyRecord) and len(self._proxies) < self.max_pool_size:
                    self._proxies[item.id] = item
                    added += 1
                else:
                    rejected += 1

        self._persist_proxies_and_quarantine()
        self._record_event("ingest", f"Manual import added {added} proxies", f"rejected={rejected}")
        return ImportProxiesResponse(parsed=len(parsed_candidates), added=added, rejected=rejected)

    async def relay_request(
        self, req: RelayRequest, tenant_id: str | None = None
    ) -> RelayResponse:
        await self.startup()
        await validate_outbound_url(req.target_url, allow_private=self.allow_private_relay)
        safe_headers = _sanitize_relay_headers(req.headers)

        self.total_relays += 1
        if tenant_id and tenant_id in self._tenants_by_id:
            self._tenants_by_id[tenant_id].record.relay_count += 1

        is_https_target = req.target_url.strip().lower().startswith("https://")
        wants_full_body = bool(req.include_body) or req.max_body_bytes is not None
        effective_max_body_bytes = min(
            MAX_RELAY_RESPONSE_BODY_BYTES,
            max(1, req.max_body_bytes if req.max_body_bytes is not None else MAX_RELAY_RESPONSE_BODY_BYTES),
        )
        read_limit = (effective_max_body_bytes + 1) if wants_full_body else 16384
        retry_status_set = {
            int(code) for code in (req.retry_on_status or [])[:20] if 100 <= int(code) <= 599
        }

        tried: set[str] = set()
        evicted_list: list[str] = []
        last_error: str = "No healthy proxies available"
        last_retryable_response: RelayResponse | None = None

        def _build_response(
            status_code: int,
            resp_headers: dict[str, str],
            raw_bytes: bytes,
            lease_id: str,
            latency_ms: int,
            attempt: int,
        ) -> RelayResponse:
            decoded_text = raw_bytes.decode("utf-8", errors="replace")
            full_body: str | None = None
            body_truncated: bool | None = None
            if wants_full_body:
                full_body, body_truncated = _truncate_utf8_bytes(
                    decoded_text, effective_max_body_bytes
                )
            return RelayResponse(
                status_code=status_code,
                proxy_id=lease_id,
                proxy_url=lease_id,
                latency_ms=latency_ms,
                attempts=attempt,
                evicted_proxies=list(evicted_list),
                headers=resp_headers,
                body_preview=decoded_text[:1500],
                body=full_body,
                body_truncated=body_truncated,
            )

        for attempt in range(1, req.max_attempts + 1):
            lease = self.lease_proxy(
                protocols=req.protocols,
                exclude_ids=tried,
                session_id=req.session_id,
                anonymity=req.anonymity,
                country=req.country,
                prefer_https=is_https_target and not req.protocols,
            )
            if lease is None:
                break
            tried.add(lease.proxy_id)
            timeout = aiohttp.ClientTimeout(total=req.timeout_sec)
            started = time.perf_counter()

            try:
                if lease.protocol in {"socks4", "socks5"}:
                    connector = ProxyConnector.from_url(lease.proxy_url, rdns=True)
                    try:
                        async with aiohttp.ClientSession(connector=connector) as socks_session:
                            async with socks_session.request(
                                req.method,
                                req.target_url,
                                headers=safe_headers,
                                data=req.body,
                                timeout=timeout,
                                ssl=False,
                                allow_redirects=False,
                            ) as resp:
                                raw_bytes = await resp.content.read(read_limit)
                                resp_status = resp.status
                                resp_headers = dict(list(resp.headers.items())[:24])
                    finally:
                        await connector.close()
                else:
                    assert self._session is not None
                    proxy_url = f"http://{lease.host}:{lease.port}"
                    creds = self._proxy_auth.get(lease.proxy_id)
                    proxy_auth = aiohttp.BasicAuth(creds[0], creds[1]) if creds else None
                    async with self._session.request(
                        req.method,
                        req.target_url,
                        headers=safe_headers,
                        data=req.body,
                        proxy=proxy_url,
                        proxy_auth=proxy_auth,
                        timeout=timeout,
                        ssl=False,
                        allow_redirects=False,
                    ) as resp:
                        raw_bytes = await resp.content.read(read_limit)
                        resp_status = resp.status
                        resp_headers = dict(list(resp.headers.items())[:24])

                latency_ms = max(1, int((time.perf_counter() - started) * 1000))
                if is_https_target and lease.proxy_id in self._proxies:
                    self._proxies[lease.proxy_id].supports_https = True

                # Rotate without evicting when upstream returns a caller-configured retry status
                if resp_status in retry_status_set and attempt < req.max_attempts:
                    last_retryable_response = _build_response(
                        resp_status, resp_headers, raw_bytes, lease.proxy_id, latency_ms, attempt
                    )
                    self._record_event(
                        "relay",
                        f"Rotating after HTTP {resp_status} via {lease.proxy_id}",
                        f"attempt={attempt}/{req.max_attempts}",
                    )
                    continue

                self.successful_relays += 1
                if tenant_id and tenant_id in self._tenants_by_id:
                    state = self._tenants_by_id[tenant_id]
                    state.record.success_count += 1
                    self._persist_tenant(state)
                return _build_response(
                    resp_status, resp_headers, raw_bytes, lease.proxy_id, latency_ms, attempt
                )
            except Exception as exc:
                last_error = f"{type(exc).__name__}: {exc}"
                if is_https_target and lease.protocol == "http" and lease.proxy_id in self._proxies:
                    self._proxies[lease.proxy_id].supports_https = False
                self.evict_proxy(lease.proxy_id, reason=f"relay_failed:{type(exc).__name__}")
                evicted_list.append(lease.proxy_id)

        if last_retryable_response is not None:
            return last_retryable_response

        raise RuntimeError(last_error)


pool_manager = ProxyPoolManager()
