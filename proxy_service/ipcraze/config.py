from typing import Literal
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


DEFAULT_PROXY_SOURCES: list[str] = [
    "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=5000&country=all&ssl=all&anonymity=all",
    "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&timeout=5000&country=all",
    "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks4&timeout=5000&country=all",
    "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt",
    "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt",
    "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt",
    "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt",
    "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt",
    "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks4.txt",
    "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt",
    "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt",
    "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/socks4/data.txt",
    "https://raw.githubusercontent.com/mmpx12/proxy-list/master/https.txt",
    "https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks5.txt",
    "https://raw.githubusercontent.com/clarketm/proxy-list/master/proxy-list-raw.txt",
    "https://free-proxy-list.net/",
    "https://www.sslproxies.org/",
    "https://www.socks-proxy.net/",
]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    proxy_pool_api_key: str = Field(default="rp_dev_local_secret_key_change_me")
    admin_login: str = Field(default="")
    cron_secret: str = Field(default="")
    echo_url: str = Field(default="https://api.ipify.org?format=json")
    echo_validation_mode: Literal["auto", "http", "https"] = Field(default="auto")
    tenant_mode: Literal["personal", "team"] = Field(default="personal")
    pool_visibility: Literal["admin_only", "authenticated"] = Field(default="admin_only")
    expose_sources: bool = Field(default=False)

    validation_timeout_sec: float = Field(default=4.0, ge=3.0, le=5.0)
    max_concurrency: int = Field(default=35, ge=5, le=200)
    min_pool_size: int = Field(default=12, ge=1, le=500)
    max_pool_size: int = Field(default=150, ge=10, le=1000)
    quarantine_ttl_sec: int = Field(default=900, ge=30, le=86400)
    inactive_ttl_days: int = Field(default=90, ge=1, le=90)
    auto_evict_inactive: bool = Field(default=True)

    # Production hardening: persistence, rate limits, background sweep & sticky sessions
    state_db_path: str = Field(default="data/ipcraze.db")
    health_sweep_interval_sec: int = Field(default=180, ge=0, le=3600)
    tenant_rpm_limit: int = Field(default=120, ge=10, le=10000)
    self_service_rpm_limit: int = Field(default=12, ge=3, le=200)
    max_tenants: int = Field(default=500, ge=10, le=50000)
    session_ttl_sec: int = Field(default=900, ge=30, le=86400)
    allow_private_relay: bool = Field(default=False)

    # Drop-in HTTP/HTTPS Forward Proxy Gateway
    proxy_gateway_enabled: bool = Field(default=True)
    proxy_gateway_host: str = Field(default="0.0.0.0")
    proxy_gateway_port: int = Field(default=8080, ge=0, le=65535)

    # Paid Team Mode Monetization & Grace Period
    charge_for_team_mode: bool = Field(default=False)
    team_price_monthly: float = Field(default=2.0, ge=0.5, le=10000.0)
    team_price_yearly: float = Field(default=20.0, ge=1.0, le=100000.0)
    team_currency: str = Field(default="USD")
    plan_grace_days: int = Field(default=3, ge=0, le=30)
    payment_providers: str = Field(default="stripe,paypal,flutterwave")

    # Zero-Database User Ledger CSV & Encrypted Passcode Vault
    users_csv_path: str = Field(default="data/ipcraze-users.csv")
    passcode_vault_secret: str = Field(default="")

    # Payment Provider Credentials (Stripe, PayPal Orders v2, Flutterwave v4)
    stripe_secret_key: str = Field(default="")
    stripe_webhook_secret: str = Field(default="")
    paypal_client_id: str = Field(default="")
    paypal_client_secret: str = Field(default="")
    paypal_webhook_id: str = Field(default="")
    paypal_mode: Literal["sandbox", "live"] = Field(default="sandbox")
    flutterwave_client_id: str = Field(default="")
    flutterwave_client_secret: str = Field(default="")
    flutterwave_encryption_key: str = Field(default="")
    flutterwave_secret_hash: str = Field(default="")
    flutterwave_mode: Literal["sandbox", "live"] = Field(default="sandbox")
    flutterwave_base_url: str = Field(default="")

    # Alert Notifications (Telegram and/or Discord)
    telegram_bot_token: str = Field(default="")
    telegram_chat_id: str = Field(default="")
    discord_webhook_url: str = Field(default="")
    alert_cooldown_sec: int = Field(default=900, ge=60, le=86400)

    max_quarantine_entries: int = Field(default=2000, ge=100, le=50000)
    max_audit_events: int = Field(default=250, ge=25, le=2000)
    max_candidates_per_scrape: int = Field(default=400, ge=20, le=2000)
    cors_origins: str = Field(default="*")


settings = Settings()
