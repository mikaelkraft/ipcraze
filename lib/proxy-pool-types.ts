export type ProxyProtocol = 'http' | 'https' | 'socks4' | 'socks5';

export type AnonymityLevel = 'elite' | 'anonymous' | 'transparent' | 'unknown';

export type EchoMode = 'auto' | 'http' | 'https';

export type TenantMode = 'personal' | 'team';

export type PoolVisibility = 'admin_only' | 'authenticated';

export type TenantStatus = 'active' | 'evicted' | 'paused';

export type BillingStatus = 'free' | 'active' | 'grace_period' | 'paused';

export type PlanInterval = 'free' | 'monthly' | 'yearly';

export type PaymentProvider = 'stripe' | 'paypal' | 'flutterwave';

export type AdsProvider = 'none' | 'adsense' | 'custom';

export type AuditEventKind =
  | 'ingest'
  | 'validate'
  | 'lease'
  | 'evict'
  | 'replenish'
  | 'relay'
  | 'config'
  | 'tenant'
  | 'alert'
  | 'billing'
  | 'workspace';

export interface ProxyRecord {
  id: string;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  latency_ms: number;
  success_count: number;
  failure_count: number;
  last_checked_at: string;
  last_leased_at: string | null;
  source: string;
  exit_ip: string | null;
  anonymity: AnonymityLevel;
  country: string | null;
  has_auth: boolean;
  supports_https?: boolean;
  is_preview?: boolean;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  kind: AuditEventKind;
  message: string;
  detail: string | null;
}

export interface PaymentProviderStatus {
  stripe: boolean;
  paypal: boolean;
  flutterwave: boolean;
}

export interface PoolConfigView {
  echo_url: string;
  echo_mode: EchoMode;
  tenant_mode: TenantMode;
  pool_visibility: PoolVisibility;
  expose_sources: boolean;
  validation_timeout_sec: number;
  max_concurrency: number;
  min_pool_size: number;
  max_pool_size: number;
  quarantine_ttl_sec: number;
  inactive_ttl_days: number;
  auto_evict_inactive: boolean;
  health_sweep_interval_sec: number;
  tenant_rpm_limit: number;
  max_tenants: number;
  session_ttl_sec: number;
  gateway_enabled: boolean;
  gateway_port: number;
  telegram_configured: boolean;
  discord_configured: boolean;
  telegram_chat_id: string;
  telegram_bot_token_masked: string;
  discord_webhook_masked: string;
  enabled_protocols: ProxyProtocol[];
  enabled_sources: string[];
  hidden_source_count: number;
  charge_for_team_mode: boolean;
  team_price_monthly: number;
  team_price_yearly: number;
  team_currency: string;
  plan_grace_days: number;
  enabled_payment_providers: PaymentProvider[];
  provider_status: PaymentProviderStatus;
  ads_enabled?: boolean;
  ads_provider?: AdsProvider;
  ads_hide_for_paid_tenants?: boolean;
  adsense_client?: string;
  adsense_slot_top?: string;
  adsense_slot_bottom?: string;
  custom_ad_badge?: string;
  custom_ad_title?: string;
  custom_ad_description?: string;
  custom_ad_cta?: string;
  custom_ad_url?: string;
  custom_ad_image_url?: string;
}

export interface PoolConfigUpdate {
  echo_url?: string;
  echo_mode?: EchoMode;
  tenant_mode?: TenantMode;
  pool_visibility?: PoolVisibility;
  expose_sources?: boolean;
  validation_timeout_sec?: number;
  max_concurrency?: number;
  min_pool_size?: number;
  max_pool_size?: number;
  quarantine_ttl_sec?: number;
  inactive_ttl_days?: number;
  auto_evict_inactive?: boolean;
  health_sweep_interval_sec?: number;
  tenant_rpm_limit?: number;
  max_tenants?: number;
  session_ttl_sec?: number;
  telegram_bot_token?: string;
  telegram_chat_id?: string;
  discord_webhook_url?: string;
  enabled_protocols?: ProxyProtocol[];
  enabled_sources?: string[];
  charge_for_team_mode?: boolean;
  team_price_monthly?: number;
  team_price_yearly?: number;
  team_currency?: string;
  plan_grace_days?: number;
  enabled_payment_providers?: PaymentProvider[];
  ads_enabled?: boolean;
  ads_provider?: AdsProvider;
  ads_hide_for_paid_tenants?: boolean;
  adsense_client?: string;
  adsense_slot_top?: string;
  adsense_slot_bottom?: string;
  custom_ad_badge?: string;
  custom_ad_title?: string;
  custom_ad_description?: string;
  custom_ad_cta?: string;
  custom_ad_url?: string;
  custom_ad_image_url?: string;
}

export interface PoolMetrics {
  healthy_count: number;
  quarantined_count: number;
  median_latency_ms: number | null;
  total_leases: number;
  total_evictions: number;
  total_relays: number;
  successful_relays: number;
  active_tenants_count: number;
  evicted_tenants_count: number;
  gateway_active_connections: number;
  active_sticky_sessions: number;
  replenish_in_flight: boolean;
  last_replenish_at: string | null;
}

export interface PoolViewerContext {
  authenticated: boolean;
  role: 'anonymous' | 'tenant' | 'admin';
  proxies_redacted: boolean;
  preview_only?: boolean;
  preview_limit?: number;
  hidden_proxies_count?: number;
}

export interface PoolSnapshot {
  runtime: 'fastapi' | 'nextjs-runtime';
  viewer?: PoolViewerContext;
  metrics: PoolMetrics;
  config: PoolConfigView;
  proxies: ProxyRecord[];
  events: AuditEvent[];
}

export interface ApiKeyRecord {
  id: string;
  label: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  status: 'active' | 'revoked';
}

export interface ApiKeyListResponse {
  role: 'admin' | 'tenant';
  owner_label: string;
  max_active_keys: number | null;
  active_count: number;
  keys: ApiKeyRecord[];
}

export interface ApiKeyCreateResponse {
  key: ApiKeyRecord;
  api_key: string;
  active_count: number;
  max_active_keys: number | null;
}

export interface TenantRecord {
  id: string;
  user_id: string;
  name: string;
  email: string | null;
  key_prefix: string;
  active_key_count?: number;
  api_keys?: ApiKeyRecord[];
  status: TenantStatus;
  billing_status: BillingStatus;
  plan_interval: PlanInterval;
  amount_paid: number;
  currency: string;
  payment_provider: PaymentProvider | 'free' | 'admin';
  payment_ref: string | null;
  plan_expires_at: string | null;
  grace_until: string | null;
  grace_days_remaining: number | null;
  created_at: string;
  last_used_at: string | null;
  evicted_at: string | null;
  evict_reason: string | null;
  last_reinstatement_at: string | null;
  lease_count: number;
  relay_count: number;
  success_count: number;
  inactive_days: number;
  stale_for_eviction: boolean;
}

export interface TenantCreateResponse {
  tenant: TenantRecord;
  api_key: string;
  recovery_token?: string;
  previous_user_id?: string;
  action?: 'created' | 'rotated' | 'renewed';
  email_queued?: boolean;
  email_sent?: boolean;
  email_provider?: string | null;
  email_error?: string | null;
}

export interface TenantPruneResponse {
  evicted_count: number;
  evicted_user_ids: string[];
  inactive_ttl_days: number;
}

export interface CsvLedgerRow {
  user_id: string;
  email: string;
  display_name: string;
  key_prefix: string;
  plan_interval: PlanInterval;
  billing_status: BillingStatus;
  amount_paid: string;
  currency: string;
  payment_provider: string;
  payment_ref: string;
  created_at: string;
  plan_expires_at: string;
  grace_until: string;
  last_reinstatement_at: string;
  has_passcode_vault: boolean;
}

export interface PendingEmailItem {
  id: string;
  kind: 'welcome_token' | 'passcode_reinstatement' | 'user_id_recovery';
  user_id: string;
  to_email: string;
  subject: string;
  body_text: string;
  created_at: string;
  sent_at: string | null;
  status: 'pending' | 'sent';
}

export interface ReinstatementRequestResponse {
  verified: boolean;
  user_id: string;
  email_masked: string;
  reinstatement_link: string;
  reset_token: string;
  reset_code: string;
  expires_at: string;
  email_queued: boolean;
  email_sent?: boolean;
  email_provider?: string | null;
  email_error?: string | null;
  message: string;
}

export interface UserIdRecoveryResponse {
  verified: boolean;
  regenerated?: boolean;
  previous_user_id?: string;
  user_id?: string;
  email_masked?: string;
  reinstatement_link?: string;
  reset_token?: string;
  reset_code?: string;
  recovery_token?: string;
  expires_at?: string;
  email_queued: boolean;
  email_sent: boolean;
  email_provider: string | null;
  email_error: string | null;
  message: string;
}

export interface CheckoutSessionResponse {
  provider: PaymentProvider;
  checkout_url: string;
  session_id: string;
  reference: string;
  amount: number;
  currency: string;
  interval: 'monthly' | 'yearly';
}

export interface LeaseResponse {
  proxy_id: string;
  proxy_url: string;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  latency_ms: number;
  exit_ip: string | null;
  anonymity: AnonymityLevel;
  country: string | null;
  supports_https?: boolean;
  session_id: string | null;
  remaining_healthy: number;
}

export interface EvictResponse {
  evicted: boolean;
  proxy_id: string;
  quarantined_until: string | null;
  replenish_triggered: boolean;
  remaining_healthy: number;
  deferred?: boolean;
  reports_count?: number;
  reports_required?: number;
  note?: string;
}

export interface ProbeResponse {
  proxy_id: string;
  alive: boolean;
  latency_ms: number | null;
  exit_ip: string | null;
  anonymity: AnonymityLevel;
  evicted: boolean;
  error: string | null;
}

export interface ImportProxiesResponse {
  parsed: number;
  added: number;
  rejected: number;
}

export interface RelayResponse {
  status_code: number;
  proxy_id: string;
  proxy_url: string;
  latency_ms: number;
  attempts: number;
  evicted_proxies: string[];
  headers: Record<string, string>;
  body_preview: string;
  body?: string;
  body_truncated?: boolean;
}

export interface AlertTestResponse {
  sent_telegram: boolean;
  sent_discord: boolean;
  errors: string[];
}

export interface BundleFile {
  path: string;
  language: string;
  content: string;
}
