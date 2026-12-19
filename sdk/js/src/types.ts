export type ProxyProtocol = 'http' | 'https' | 'socks4' | 'socks5';

export type AnonymityLevel = 'elite' | 'anonymous' | 'transparent' | 'unknown';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

export interface IPcrazeClientOptions {
  /**
   * Base URL for the IPcraze API.
   * Accepts an origin (e.g. "https://ipcraze.onrender.com") or an API base
   * (e.g. "https://ipcraze.onrender.com/api/v1" or "http://localhost:8000/v1").
   * Defaults to `process.env.IPCRAZE_API_BASE` or "https://ipcraze.onrender.com/api/v1".
   */
  apiBase?: string;
  /**
   * Bearer API key (`ipa_...` Admin App Key, `ipc_...` Tenant Key, or master admin key).
   * Defaults to `process.env.IPCRAZE_API_KEY`.
   */
  apiKey?: string;
  /**
   * Default HTTP request timeout in milliseconds for SDK calls.
   * Defaults to 30000 (30 seconds).
   */
  timeoutMs?: number;
  /**
   * Maximum automatic retries on HTTP 429 (honoring Retry-After) or transient 503 responses.
   * Set to 0 to disable automatic retries. Defaults to 2.
   */
  maxRateLimitRetries?: number;
  /**
   * Custom fetch implementation (defaults to globalThis.fetch).
   */
  fetch?: typeof fetch;
  /**
   * Additional default headers sent on every SDK request.
   */
  headers?: Record<string, string>;
}

export interface HealthResponse {
  status: string;
  service?: string;
  runtime?: string;
  storage?: string;
  neon_services?: {
    postgres?: boolean;
    auth?: boolean;
    functions?: boolean;
    realtime?: boolean;
  };
  keep_awake?: {
    enabled?: boolean;
    interval_sec?: number;
    ping_count?: number;
    last_ping_at?: string | null;
  };
  timestamp?: string;
  [key: string]: unknown;
}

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
  config: Record<string, unknown>;
  proxies: ProxyRecord[];
  events: Array<{
    id: string;
    timestamp: string;
    kind: string;
    message: string;
    detail: string | null;
  }>;
}

export interface ReplenishResponse {
  admitted: number;
  role?: 'admin' | 'tenant' | 'anonymous';
  cooldown_sec?: number;
  next_allowed_at?: string;
}

export interface LeaseOptions {
  protocols?: ProxyProtocol[];
  session_id?: string;
  anonymity?: AnonymityLevel;
  country?: string;
  prefer_https?: boolean;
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

export interface RelayOptions {
  target_url?: string;
  method?: HttpMethod | string;
  headers?: Record<string, string>;
  /** Raw request body string. */
  body?: string;
  /** Convenience: JSON value to serialize as body and set Content-Type: application/json. */
  json?: unknown;
  timeout_sec?: number;
  max_attempts?: number;
  protocols?: ProxyProtocol[];
  session_id?: string | null;
  anonymity?: AnonymityLevel | null;
  country?: string | null;
  /** Return the full decoded response body in `body` (in addition to `body_preview`). */
  include_body?: boolean;
  /** Maximum decoded response body bytes to return (capped at 131072 / 128 KB). */
  max_body_bytes?: number;
  /** Upstream HTTP statuses (e.g. [403, 429, 502, 503]) that trigger automatic proxy rotation. */
  retry_on_status?: number[];
}

export interface RelayRequest extends RelayOptions {
  target_url: string;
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

export interface RelayJsonResult<T = unknown> {
  data: T;
  relay: RelayResponse;
}

export interface RelayTextResult {
  text: string;
  relay: RelayResponse;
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
