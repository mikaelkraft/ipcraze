import { IPcrazeError } from './errors.js';
import type {
  ApiKeyCreateResponse,
  ApiKeyListResponse,
  ApiKeyRecord,
  EvictResponse,
  HealthResponse,
  IPcrazeClientOptions,
  LeaseOptions,
  LeaseResponse,
  PoolSnapshot,
  ProbeResponse,
  RelayJsonResult,
  RelayOptions,
  RelayRequest,
  RelayResponse,
  RelayTextResult,
  ReplenishResponse,
} from './types.js';

export const DEFAULT_API_BASE = 'https://ipcraze.onrender.com/api/v1';

function readEnv(key: string): string | undefined {
  if (typeof process === 'undefined' || !process.env) return undefined;
  const value = process.env[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * Normalizes an IPcraze origin or base URL into a clean `/api/v1` (or `/v1`) API base without trailing slash.
 */
export function normalizeApiBase(rawBase?: string): string {
  const input = (rawBase || '').trim() || readEnv('IPCRAZE_API_BASE') || DEFAULT_API_BASE;
  const trimmed = input.replace(/\/+$/, '');
  if (/\/api\/v1$/i.test(trimmed) || /\/v1$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}/api/v1`;
}

function resolveHealthUrl(apiBase: string): string {
  if (/\/api\/v1$/i.test(apiBase)) {
    return `${apiBase.slice(0, -3)}/health`;
  }
  if (/\/v1$/i.test(apiBase)) {
    return `${apiBase.slice(0, -3)}/health`;
  }
  return `${apiBase}/health`;
}

function parseRetryAfterSeconds(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const numeric = Number(headerValue);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return numeric;
  }
  const parsedDate = Date.parse(headerValue);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.ceil((parsedDate - Date.now()) / 1000));
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generateSessionId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `sess_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `sess_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

export interface StickySessionHandle {
  readonly sessionId: string;
  lease(options?: Omit<LeaseOptions, 'session_id'>): Promise<LeaseResponse>;
  relay(targetUrl: string, options?: Omit<RelayOptions, 'target_url' | 'session_id'>): Promise<RelayResponse>;
  relay(request: Omit<RelayRequest, 'session_id'>): Promise<RelayResponse>;
  relayJson<T = unknown>(
    targetUrl: string,
    options?: Omit<RelayOptions, 'target_url' | 'session_id'>
  ): Promise<RelayJsonResult<T>>;
  relayJson<T = unknown>(request: Omit<RelayRequest, 'session_id'>): Promise<RelayJsonResult<T>>;
  relayText(
    targetUrl: string,
    options?: Omit<RelayOptions, 'target_url' | 'session_id'>
  ): Promise<RelayTextResult>;
  relayText(request: Omit<RelayRequest, 'session_id'>): Promise<RelayTextResult>;
}

export class IPcrazeClient {
  public readonly apiBase: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly maxRateLimitRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultHeaders: Record<string, string>;

  public readonly keys: {
    list: (tenantId?: string) => Promise<ApiKeyListResponse>;
    create: (label: string, tenantId?: string) => Promise<ApiKeyCreateResponse>;
    revoke: (keyId: string, tenantId?: string) => Promise<ApiKeyRecord>;
  };

  constructor(options: IPcrazeClientOptions = {}) {
    this.apiBase = normalizeApiBase(options.apiBase);
    this.apiKey = options.apiKey?.trim() || readEnv('IPCRAZE_API_KEY');
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRateLimitRetries = Math.max(0, options.maxRateLimitRetries ?? 2);
    this.defaultHeaders = { ...(options.headers || {}) };

    const resolvedFetch = options.fetch ?? globalThis.fetch;
    if (typeof resolvedFetch !== 'function') {
      throw new Error('Global fetch is unavailable. Pass a custom `fetch` implementation in IPcrazeClientOptions.');
    }
    this.fetchImpl = resolvedFetch.bind(globalThis);

    this.keys = {
      list: (tenantId?: string) => this.listKeys(tenantId),
      create: (label: string, tenantId?: string) => this.createKey(label, tenantId),
      revoke: (keyId: string, tenantId?: string) => this.revokeKey(keyId, tenantId),
    };
  }

  /**
   * Checks backend service health (`/api/health` or `/health`).
   */
  public async health(): Promise<HealthResponse> {
    return this.request<HealthResponse>(resolveHealthUrl(this.apiBase), {
      method: 'GET',
      absoluteUrl: true,
      requireAuth: false,
    });
  }

  /**
   * Fetches the current pool snapshot (`GET /pool`).
   * Works with or without an API key (anonymous callers receive redacted preview rows).
   */
  public async pool(): Promise<PoolSnapshot> {
    return this.request<PoolSnapshot>('/pool', {
      method: 'GET',
      requireAuth: false,
    });
  }

  /**
   * Triggers a pool replenishment sweep (`POST /pool/replenish`).
   * Rate-limited to once every 2 hours for visitors/tenants and once every 5 minutes for Admin.
   */
  public async replenish(): Promise<ReplenishResponse> {
    return this.request<ReplenishResponse>('/pool/replenish', {
      method: 'POST',
      requireAuth: false,
    });
  }

  /**
   * Leases a healthy proxy from the pool (`POST /proxies/lease`).
   */
  public async lease(options: LeaseOptions = {}): Promise<LeaseResponse> {
    return this.request<LeaseResponse>('/proxies/lease', {
      method: 'POST',
      body: options,
      requireAuth: true,
    });
  }

  /**
   * Quarantines a failing or blocked proxy (`POST /proxies/evict`).
   */
  public async evict(proxyId: string, reason = 'client_reported_failure'): Promise<EvictResponse> {
    if (!proxyId || !proxyId.trim()) {
      throw new IPcrazeError({
        status: 400,
        detail: 'proxyId is required',
        endpoint: '/proxies/evict',
      });
    }
    return this.request<EvictResponse>('/proxies/evict', {
      method: 'POST',
      body: { proxy_id: proxyId.trim(), reason },
      requireAuth: true,
    });
  }

  /**
   * Runs a live liveness probe against a specific proxy (`POST /proxies/probe`).
   */
  public async probe(proxyId: string): Promise<ProbeResponse> {
    if (!proxyId || !proxyId.trim()) {
      throw new IPcrazeError({
        status: 400,
        detail: 'proxyId is required',
        endpoint: '/proxies/probe',
      });
    }
    return this.request<ProbeResponse>('/proxies/probe', {
      method: 'POST',
      body: { proxy_id: proxyId.trim() },
      requireAuth: true,
    });
  }

  /**
   * Relays an HTTP/HTTPS request through the rotating proxy pool (`POST /relay`).
   */
  public async relay(targetUrl: string, options?: Omit<RelayOptions, 'target_url'>): Promise<RelayResponse>;
  public async relay(request: RelayRequest): Promise<RelayResponse>;
  public async relay(
    targetUrlOrRequest: string | RelayRequest,
    options?: Omit<RelayOptions, 'target_url'>
  ): Promise<RelayResponse> {
    const payload = this.buildRelayPayload(targetUrlOrRequest, options);
    return this.request<RelayResponse>('/relay', {
      method: 'POST',
      body: payload,
      requireAuth: true,
    });
  }

  /**
   * Relays a request with `include_body: true` and parses the decoded JSON response into `data: T`.
   */
  public async relayJson<T = unknown>(
    targetUrl: string,
    options?: Omit<RelayOptions, 'target_url'>
  ): Promise<RelayJsonResult<T>>;
  public async relayJson<T = unknown>(request: RelayRequest): Promise<RelayJsonResult<T>>;
  public async relayJson<T = unknown>(
    targetUrlOrRequest: string | RelayRequest,
    options?: Omit<RelayOptions, 'target_url'>
  ): Promise<RelayJsonResult<T>> {
    const base = this.normalizeRelayArgs(targetUrlOrRequest, options);
    const mergedHeaders: Record<string, string> = {
      Accept: 'application/json',
      ...(base.headers || {}),
    };

    const relay = await this.relay({
      ...base,
      headers: mergedHeaders,
      include_body: base.include_body ?? true,
    });

    const rawText = relay.body ?? relay.body_preview;
    if (relay.body_truncated) {
      throw new IPcrazeError({
        status: relay.status_code,
        detail:
          'Upstream response body was truncated by max_body_bytes and cannot be safely parsed as JSON. Increase max_body_bytes (up to 131072) or lease a proxy directly.',
        endpoint: '/relay',
        rawBody: rawText,
      });
    }

    try {
      const data = JSON.parse(rawText) as T;
      return { data, relay };
    } catch (err) {
      throw new IPcrazeError({
        status: relay.status_code,
        detail: `Upstream response was not valid JSON (HTTP ${relay.status_code})`,
        endpoint: '/relay',
        rawBody: rawText,
        cause: err,
      });
    }
  }

  /**
   * Relays a request with `include_body: true` and returns the decoded text body alongside relay metadata.
   */
  public async relayText(
    targetUrl: string,
    options?: Omit<RelayOptions, 'target_url'>
  ): Promise<RelayTextResult>;
  public async relayText(request: RelayRequest): Promise<RelayTextResult>;
  public async relayText(
    targetUrlOrRequest: string | RelayRequest,
    options?: Omit<RelayOptions, 'target_url'>
  ): Promise<RelayTextResult> {
    const base = this.normalizeRelayArgs(targetUrlOrRequest, options);
    const relay = await this.relay({
      ...base,
      include_body: base.include_body ?? true,
    });
    return {
      text: relay.body ?? relay.body_preview,
      relay,
    };
  }

  /**
   * Creates a lightweight handle pinned to a single sticky `session_id` so multiple requests share the same exit IP.
   */
  public withStickySession(sessionId: string = generateSessionId()): StickySessionHandle {
    const pinnedId = sessionId.trim() || generateSessionId();

    const relayFn = (
      targetUrlOrReq: string | Omit<RelayRequest, 'session_id'>,
      opts?: Omit<RelayOptions, 'target_url' | 'session_id'>
    ) => {
      if (typeof targetUrlOrReq === 'string') {
        return this.relay(targetUrlOrReq, { ...(opts || {}), session_id: pinnedId });
      }
      return this.relay({ ...targetUrlOrReq, session_id: pinnedId });
    };

    const relayJsonFn = <T = unknown>(
      targetUrlOrReq: string | Omit<RelayRequest, 'session_id'>,
      opts?: Omit<RelayOptions, 'target_url' | 'session_id'>
    ) => {
      if (typeof targetUrlOrReq === 'string') {
        return this.relayJson<T>(targetUrlOrReq, { ...(opts || {}), session_id: pinnedId });
      }
      return this.relayJson<T>({ ...targetUrlOrReq, session_id: pinnedId });
    };

    const relayTextFn = (
      targetUrlOrReq: string | Omit<RelayRequest, 'session_id'>,
      opts?: Omit<RelayOptions, 'target_url' | 'session_id'>
    ) => {
      if (typeof targetUrlOrReq === 'string') {
        return this.relayText(targetUrlOrReq, { ...(opts || {}), session_id: pinnedId });
      }
      return this.relayText({ ...targetUrlOrReq, session_id: pinnedId });
    };

    return {
      sessionId: pinnedId,
      lease: (opts) => this.lease({ ...(opts || {}), session_id: pinnedId }),
      relay: relayFn as StickySessionHandle['relay'],
      relayJson: relayJsonFn as StickySessionHandle['relayJson'],
      relayText: relayTextFn as StickySessionHandle['relayText'],
    };
  }

  private async listKeys(tenantId?: string): Promise<ApiKeyListResponse> {
    const qs = tenantId ? `?tenant_id=${encodeURIComponent(tenantId)}` : '';
    return this.request<ApiKeyListResponse>(`/keys${qs}`, {
      method: 'GET',
      requireAuth: true,
    });
  }

  private async createKey(label: string, tenantId?: string): Promise<ApiKeyCreateResponse> {
    const body: Record<string, string> = { label: label.trim() || 'App Key' };
    if (tenantId) body.tenant_id = tenantId;
    return this.request<ApiKeyCreateResponse>('/keys', {
      method: 'POST',
      body,
      requireAuth: true,
    });
  }

  private async revokeKey(keyId: string, tenantId?: string): Promise<ApiKeyRecord> {
    if (!keyId || !keyId.trim()) {
      throw new IPcrazeError({
        status: 400,
        detail: 'keyId is required',
        endpoint: '/keys/:keyId',
      });
    }
    const qs = tenantId ? `?tenant_id=${encodeURIComponent(tenantId)}` : '';
    return this.request<ApiKeyRecord>(`/keys/${encodeURIComponent(keyId.trim())}${qs}`, {
      method: 'DELETE',
      requireAuth: true,
    });
  }

  private normalizeRelayArgs(
    targetUrlOrRequest: string | RelayRequest,
    options?: Omit<RelayOptions, 'target_url'>
  ): RelayRequest {
    if (typeof targetUrlOrRequest === 'string') {
      return {
        ...(options || {}),
        target_url: targetUrlOrRequest,
      };
    }
    return { ...targetUrlOrRequest };
  }

  private buildRelayPayload(
    targetUrlOrRequest: string | RelayRequest,
    options?: Omit<RelayOptions, 'target_url'>
  ): Record<string, unknown> {
    const req = this.normalizeRelayArgs(targetUrlOrRequest, options);
    const targetUrl = typeof req.target_url === 'string' ? req.target_url.trim() : '';
    if (!targetUrl) {
      throw new IPcrazeError({
        status: 400,
        detail: 'target_url is required',
        endpoint: '/relay',
      });
    }

    const headers: Record<string, string> = { ...(req.headers || {}) };
    let body = req.body;
    if (req.json !== undefined && body === undefined) {
      body = JSON.stringify(req.json);
      const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
      if (!hasContentType) {
        headers['Content-Type'] = 'application/json';
      }
    }

    const payload: Record<string, unknown> = {
      target_url: targetUrl,
    };

    if (req.method !== undefined) payload.method = req.method;
    if (Object.keys(headers).length > 0) payload.headers = headers;
    if (body !== undefined) payload.body = body;
    if (req.timeout_sec !== undefined) payload.timeout_sec = req.timeout_sec;
    if (req.max_attempts !== undefined) payload.max_attempts = req.max_attempts;
    if (req.protocols !== undefined) payload.protocols = req.protocols;
    if (req.session_id !== undefined) payload.session_id = req.session_id;
    if (req.anonymity !== undefined) payload.anonymity = req.anonymity;
    if (req.country !== undefined) payload.country = req.country;
    if (req.include_body !== undefined) payload.include_body = req.include_body;
    if (req.max_body_bytes !== undefined) payload.max_body_bytes = req.max_body_bytes;
    if (req.retry_on_status !== undefined) payload.retry_on_status = req.retry_on_status;

    return payload;
  }

  private async request<T>(
    pathOrUrl: string,
    opts: {
      method: 'GET' | 'POST' | 'DELETE';
      body?: unknown;
      requireAuth: boolean;
      absoluteUrl?: boolean;
    }
  ): Promise<T> {
    if (opts.requireAuth && !this.apiKey) {
      throw new IPcrazeError({
        status: 401,
        detail: 'Missing IPcraze API key. Pass `apiKey` to IPcrazeClient or set IPCRAZE_API_KEY.',
        endpoint: pathOrUrl,
      });
    }

    const url = opts.absoluteUrl ? pathOrUrl : `${this.apiBase}${pathOrUrl}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...this.defaultHeaders,
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let attempt = 0;
    while (true) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;

      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method: opts.method,
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: controller?.signal,
        });
      } catch (err) {
        if (timer) clearTimeout(timer);
        const isAbort = err instanceof Error && err.name === 'AbortError';
        throw new IPcrazeError({
          status: isAbort ? 408 : 0,
          detail: isAbort
            ? `Request timed out after ${this.timeoutMs}ms`
            : err instanceof Error
              ? err.message
              : 'Network request failed',
          endpoint: pathOrUrl,
          cause: err,
        });
      } finally {
        if (timer) clearTimeout(timer);
      }

      const rawText = await res.text();
      let parsed: unknown = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = rawText;
        }
      }

      if (res.ok) {
        return parsed as T;
      }

      const retryAfterSec = parseRetryAfterSeconds(res.headers.get('retry-after'));
      const canRetry =
        attempt < this.maxRateLimitRetries && (res.status === 429 || res.status === 503);

      if (canRetry) {
        attempt += 1;
        const backoffMs =
          retryAfterSec !== null
            ? Math.min(15_000, Math.max(250, retryAfterSec * 1000))
            : Math.min(8_000, 600 * attempt);
        await sleep(backoffMs);
        continue;
      }

      const detail =
        parsed && typeof parsed === 'object' && 'detail' in parsed && typeof (parsed as { detail?: unknown }).detail === 'string'
          ? (parsed as { detail: string }).detail
          : typeof parsed === 'string' && parsed.trim()
            ? parsed.trim()
            : res.statusText || `HTTP ${res.status}`;

      throw new IPcrazeError({
        status: res.status,
        detail,
        endpoint: pathOrUrl,
        retryAfterSec,
        rawBody: parsed,
      });
    }
  }
}

/**
 * Factory helper for creating an `IPcrazeClient` instance.
 */
export function createIPcrazeClient(options?: IPcrazeClientOptions): IPcrazeClient {
  return new IPcrazeClient(options);
}
