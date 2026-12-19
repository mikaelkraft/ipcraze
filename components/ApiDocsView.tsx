'use client';

import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Bot,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Github,
  KeyRound,
  Layers,
  Server,
  ShieldCheck,
  Terminal,
} from './UiIcons';
import type { PoolSnapshot } from '@/lib/proxy-pool-types';

interface ApiDocsViewProps {
  apiBaseUrl: string;
  onChangeApiBaseUrl: (nextUrl: string) => void;
  snapshot: PoolSnapshot | null;
  onNavigateToTenants: () => void;
}

type SdkTab = 'npm' | 'typescript' | 'python' | 'httpx' | 'curl';

export default function ApiDocsView({
  apiBaseUrl,
  onChangeApiBaseUrl,
  snapshot,
  onNavigateToTenants,
}: ApiDocsViewProps) {
  const [sdkTab, setSdkTab] = useState<SdkTab>('npm');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showBackendOverride, setShowBackendOverride] = useState(false);
  const [customUrl, setCustomUrl] = useState(apiBaseUrl);
  const [endpointStatus, setEndpointStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');
  const fullApiBase = useMemo(() => {
    if (/^https?:\/\//i.test(normalizedBase)) return normalizedBase;
    if (typeof window !== 'undefined') {
      return `${window.location.origin}${normalizedBase.startsWith('/') ? '' : '/'}${normalizedBase}`;
    }
    return `https://ipcraze.onrender.com${normalizedBase.startsWith('/') ? '' : '/'}${normalizedBase}`;
  }, [normalizedBase]);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const envBlock = `# Server-side environment variables (never expose IPCRAZE_API_KEY in browser code)
# Accepts both ipa_... (Admin App Keys) and ipc_... (Tenant Keys)
IPCRAZE_API_BASE="${fullApiBase}"
IPCRAZE_API_KEY="ipa_or_ipc_your_issued_api_key"`;

  const aiAgentPrompt = useMemo(
    () => `Integrate IPcraze rotating proxy API into this repository's server-side networking layer.

Environment variables (server-side only, never hardcode keys or expose to browser):
- IPCRAZE_API_BASE="${fullApiBase}"
- IPCRAZE_API_KEY="<ipa_... Admin App Key OR ipc_... Tenant Key>"

API Key Formats (do NOT reject ipa_... keys — both prefixes are valid Bearer tokens):
- ipa_... : Revocable Admin App Key (unlimited; works on /relay, /proxies/lease, /proxies/evict, /proxies/probe, /pool, /pool/replenish; returns 403 on master-admin routes like /tenants, /keys create/revoke, /workspace/*)
- ipc_... : Revocable Tenant Key (max 5 per user; works on /relay, /proxies/lease, /proxies/evict, /pool)

Recommended JS/TS Client SDK (zero-dependency, dual ESM/CJS, auto-reads env vars & handles 429/503 backoff):
- Install: npm install ipcraze
- Usage: const ipcraze = createIPcrazeClient(); const { data, relay } = await ipcraze.relayJson(url, { retry_on_status: [403, 429, 502, 503] });

REST API Contract (send header "Authorization: Bearer $IPCRAZE_API_KEY"):
1. POST $IPCRAZE_API_BASE/relay
   - Purpose: Single-call rotating failover HTTP/HTTPS fetch (auto-decodes chunked & gzip/deflate/br bodies, prioritizes socks5/https proxies for https:// targets, auto-retries and quarantines dead proxies).
   - Request JSON: { "target_url": string, "method"?: "GET"|"POST"|"HEAD", "headers"?: Record<string,string>, "body"?: string, "max_attempts"?: 1..5, "timeout_sec"?: 1..15, "protocols"?: ("http"|"https"|"socks4"|"socks5")[], "anonymity"?: "elite"|"anonymous"|"transparent", "country"?: "US"|"DE"|..., "session_id"?: string, "include_body"?: boolean, "max_body_bytes"?: 1..131072, "retry_on_status"?: number[] }
   - Response 200 JSON: { "status_code": number, "proxy_id": string, "proxy_url": string, "latency_ms": number, "attempts": number, "evicted_proxies": string[], "headers": Record<string,string>, "body_preview": string, "body"?: string, "body_truncated"?: boolean }
   - Notes: Pass "include_body": true (optionally with "max_body_bytes", capped at 131072 / 128 KB) when parsing full JSON API responses. Pass "retry_on_status": [403, 429, 502, 503] to rotate to a fresh proxy on WAF/rate-limit codes without evicting healthy proxies.

2. POST $IPCRAZE_API_BASE/proxies/lease
   - Purpose: Lease a latency-weighted proxy URL for direct HTTP/SOCKS client use.
   - Request JSON: { "protocols"?: string[], "anonymity"?: string, "country"?: string, "session_id"?: string, "prefer_https"?: boolean }
   - Response 200 JSON: { "proxy_id": string, "proxy_url": string, "protocol": string, "host": string, "port": number, "latency_ms": number, "exit_ip": string|null, "anonymity": string, "country": string|null, "supports_https"?: boolean, "session_id": string|null, "remaining_healthy": number }

3. POST $IPCRAZE_API_BASE/proxies/evict
   - Purpose: Immediately quarantine a dead/blocked proxy and trigger replenishment.
   - Request JSON: { "proxy_id": string, "reason"?: string }

4. GET $IPCRAZE_API_BASE/pool
   - Purpose: Verify auth ("viewer.authenticated") and healthy pool size ("metrics.healthy_count").

5. GET / POST $IPCRAZE_API_BASE/keys & DELETE $IPCRAZE_API_BASE/keys/:keyId
   - Purpose: List, create, and revoke labeled app API keys on the authenticated account (max 5 active keys for user accounts; unlimited for Admin).

Error Handling Rules:
- On HTTP 429: honor the "Retry-After" response header with backoff.
- On HTTP 503: pool is replenishing; retry with exponential backoff.
- If using leased proxies directly and a target blocks the exit IP, POST /proxies/evict before leasing the next proxy.
- Use a consistent "session_id" string when multiple requests must share the same sticky exit IP.`,
    [fullApiBase]
  );

  const sdkSnippets: Record<SdkTab, string> = {
    npm: `// Install the zero-dependency SDK & CLI:
// npm install ipcraze
import { createIPcrazeClient } from "ipcraze";

// Automatically reads IPCRAZE_API_BASE and IPCRAZE_API_KEY from process.env
const ipcraze = createIPcrazeClient({
  apiBase: process.env.IPCRAZE_API_BASE || "${fullApiBase}",
  apiKey: process.env.IPCRAZE_API_KEY,
});

// 1. Single-call rotating HTTPS JSON relay (auto-decodes chunked/gzip + 429/503 backoff)
const { data, relay } = await ipcraze.relayJson<{ ip: string }>(
  "https://api.ipify.org?format=json",
  {
    max_attempts: 3,
    retry_on_status: [403, 429, 502, 503],
    country: "US",
  }
);
console.log("Exit IP:", data.ip, "via", relay.proxy_url);

// 2. Sticky exit-IP session across multiple requests
const session = ipcraze.withStickySession("worker-job-1");
const page = await session.relayText("https://httpbin.org/headers");

// 3. Lease a raw proxy URL & evict it if blocked
const leased = await ipcraze.lease({ prefer_https: true, country: "DE" });
// await ipcraze.evict(leased.proxy_id, "target_waf_403");`,
    typescript: `// Raw fetch() client (no dependencies required)
const IPCRAZE_API_BASE = (process.env.IPCRAZE_API_BASE || "${fullApiBase}").replace(/\\/+$/, "");
const IPCRAZE_API_KEY = process.env.IPCRAZE_API_KEY!;

export async function ipcrazeRelay(
  targetUrl: string,
  options?: {
    method?: "GET" | "POST" | "HEAD";
    headers?: Record<string, string>;
    body?: string;
    sessionId?: string;
    country?: string;
    maxAttempts?: number;
    includeBody?: boolean;
    maxBodyBytes?: number;
    retryOnStatus?: number[];
  }
) {
  const res = await fetch(\`\${IPCRAZE_API_BASE}/relay\`, {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${IPCRAZE_API_KEY}\`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      target_url: targetUrl,
      method: options?.method ?? "GET",
      headers: options?.headers,
      body: options?.body,
      session_id: options?.sessionId,
      country: options?.country,
      max_attempts: options?.maxAttempts ?? 3,
      include_body: options?.includeBody ?? true,
      max_body_bytes: options?.maxBodyBytes,
      retry_on_status: options?.retryOnStatus ?? [403, 429, 502, 503],
    }),
  });
  if (res.status === 429) {
    const retryAfter = res.headers.get("Retry-After") || "10";
    throw new Error(\`Rate limited by IPcraze — retry after \${retryAfter}s\`);
  }
  if (!res.ok) throw new Error(\`IPcraze HTTP \${res.status}: \${await res.text()}\`);
  return res.json();
}

export async function ipcrazeLease(filters?: {
  country?: string;
  sessionId?: string;
  preferHttps?: boolean;
}) {
  const res = await fetch(\`\${IPCRAZE_API_BASE}/proxies/lease\`, {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${IPCRAZE_API_KEY}\`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      country: filters?.country,
      session_id: filters?.sessionId,
      prefer_https: filters?.preferHttps ?? true,
    }),
  });
  if (!res.ok) throw new Error(\`Lease failed (HTTP \${res.status})\`);
  return res.json();
}`,
    python: `import os
import requests

IPCRAZE_API_BASE = os.getenv("IPCRAZE_API_BASE", "${fullApiBase}").rstrip("/")
IPCRAZE_API_KEY = os.environ["IPCRAZE_API_KEY"]
HEADERS = {"Authorization": f"Bearer {IPCRAZE_API_KEY}"}

# 1. Single-call rotating relay (auto-failover + dead proxy eviction)
relay = requests.post(
    f"{IPCRAZE_API_BASE}/relay",
    headers=HEADERS,
    json={
        "target_url": "https://api.ipify.org?format=json",
        "method": "GET",
        "max_attempts": 3,
        "include_body": True,
        "retry_on_status": [403, 429, 502, 503],
    },
    timeout=20,
)
relay.raise_for_status()
print("Relay result:", relay.json())

# 2. Lease a raw proxy URL, then evict it if blocked
lease = requests.post(
    f"{IPCRAZE_API_BASE}/proxies/lease",
    headers=HEADERS,
    json={"anonymity": "elite"},
    timeout=10,
).json()
proxy_url = lease["proxy_url"]
print("Leased:", proxy_url)`,
    httpx: `import os
import httpx

IPCRAZE_API_BASE = os.getenv("IPCRAZE_API_BASE", "${fullApiBase}").rstrip("/")
IPCRAZE_API_KEY = os.environ["IPCRAZE_API_KEY"]

async def fetch_via_ipcraze(target_url: str, session_id: str | None = None) -> dict:
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            f"{IPCRAZE_API_BASE}/relay",
            headers={"Authorization": f"Bearer {IPCRAZE_API_KEY}"},
            json={
                "target_url": target_url,
                "session_id": session_id,
                "max_attempts": 3,
                "include_body": True,
                "retry_on_status": [403, 429, 502, 503],
            },
        )
        resp.raise_for_status()
        return resp.json()`,
    curl: `# Set credentials in your environment
export IPCRAZE_API_BASE="${fullApiBase}"
export IPCRAZE_API_KEY="ipc_your_issued_scoped_key"

# 1. Verify key auth & healthy pool count
curl -s -H "Authorization: Bearer $IPCRAZE_API_KEY" "$IPCRAZE_API_BASE/pool"

# 2. Rotating relay request with full decoded JSON body & WAF status rotation
curl -s -X POST "$IPCRAZE_API_BASE/relay" \\
  -H "Authorization: Bearer $IPCRAZE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"target_url":"https://api.ipify.org?format=json","max_attempts":3,"include_body":true,"retry_on_status":[403,429,502,503]}'

# 3. Lease a single proxy URL (with optional sticky session)
curl -s -X POST "$IPCRAZE_API_BASE/proxies/lease" \\
  -H "Authorization: Bearer $IPCRAZE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"session_id":"worker-1"}'

# 4. Evict a dead or blocked proxy
curl -s -X POST "$IPCRAZE_API_BASE/proxies/evict" \\
  -H "Authorization: Bearer $IPCRAZE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"proxy_id":"http://1.2.3.4:8080","reason":"target_403"}'`,
  };

  const handleTestCustomBackend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customUrl.trim().replace(/\/+$/, '');
    if (!clean) return;
    setEndpointStatus(null);
    try {
      const res = await fetch(`${clean}/pool`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      onChangeApiBaseUrl(clean);
      setEndpointStatus({ ok: true, msg: `Connected UI to ${clean}` });
    } catch (err) {
      setEndpointStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Unable to reach endpoint',
      });
    }
  };

  const endpoints = [
    {
      method: 'POST',
      path: '/relay',
      auth: 'Bearer Key',
      summary:
        'Single-call rotating failover HTTP/HTTPS fetch. Automatically decodes chunked & gzip/deflate/br bodies, prefers socks5/https proxies for https:// targets, rotates on optional retry_on_status codes without evicting healthy proxies, and supports untruncated bodies via include_body (up to 128 KB).',
      request: `{
  "target_url": "https://api.ipify.org?format=json",
  "method": "GET",
  "headers": { "Accept": "application/json" },
  "max_attempts": 3,
  "timeout_sec": 6,
  "include_body": true,
  "max_body_bytes": 131072,
  "retry_on_status": [403, 429, 502, 503],
  "anonymity": "elite",
  "country": "US",
  "session_id": "sticky-worker-1"
}`,
      response: `{
  "status_code": 200,
  "proxy_id": "socks5://203.0.113.10:1080",
  "proxy_url": "socks5://203.0.113.10:1080",
  "latency_ms": 412,
  "attempts": 1,
  "evicted_proxies": [],
  "headers": { "content-type": "application/json" },
  "body_preview": "{\\"ip\\":\\"203.0.113.10\\"}",
  "body": "{\\"ip\\":\\"203.0.113.10\\"}",
  "body_truncated": false
}`,
    },
    {
      method: 'POST',
      path: '/proxies/lease',
      auth: 'Bearer Key',
      summary:
        'Leases one latency-weighted proxy URL from the active pool. Pass session_id to pin a sticky exit IP or prefer_https: true to prioritize socks5/https tunnels.',
      request: `{
  "prefer_https": true,
  "anonymity": "elite",
  "country": "DE",
  "session_id": "checkout-session-7"
}`,
      response: `{
  "proxy_id": "socks5://198.51.100.42:1080",
  "proxy_url": "socks5://198.51.100.42:1080",
  "protocol": "socks5",
  "host": "198.51.100.42",
  "port": 1080,
  "latency_ms": 285,
  "exit_ip": "198.51.100.42",
  "anonymity": "elite",
  "country": "DE",
  "supports_https": true,
  "session_id": "checkout-session-7",
  "remaining_healthy": 47
}`,
    },
    {
      method: 'POST',
      path: '/proxies/evict',
      auth: 'Bearer Key',
      summary:
        'Immediately quarantines a dead, slow, or blocked proxy and triggers background pool replenishment if healthy count drops below min_pool_size.',
      request: `{
  "proxy_id": "http://203.0.113.10:8080",
  "reason": "upstream_403_blocked"
}`,
      response: `{
  "evicted": true,
  "proxy_id": "http://203.0.113.10:8080",
  "quarantined_until": "2026-12-16T16:15:00.000Z",
  "replenish_triggered": false,
  "remaining_healthy": 46
}`,
    },
    {
      method: 'GET',
      path: '/pool',
      auth: 'Optional Bearer',
      summary:
        'Returns pool health metrics, active viewer authentication role, and pool snapshot (visitors receive 2 live preview samples; authenticated keys receive scoped visibility).',
      request: `GET ${fullApiBase}/pool
Authorization: Bearer $IPCRAZE_API_KEY`,
      response: `{
  "runtime": "nextjs-runtime",
  "viewer": { "authenticated": true, "role": "tenant", "proxies_redacted": true },
  "metrics": { "healthy_count": 48, "quarantined_count": 12, "median_latency_ms": 510 }
}`,
    },
    {
      method: 'POST',
      path: '/keys',
      auth: 'Bearer Key',
      summary:
        'Create a labeled, individually revocable API key for another app or platform (up to 5 active keys per regular user account; unlimited for Admin). List via GET /keys and revoke via DELETE /keys/:keyId.',
      request: `{
  "label": "Production API Worker"
}`,
      response: `{
  "key": { "id": "key_a1b2c3d4e5f6", "label": "Production API Worker", "key_prefix": "ipa_9f4a21c8", "status": "active" },
  "api_key": "ipa_...(shown_once)...",
  "active_count": 2,
  "max_active_keys": 5
}`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-orange-500/10 px-3 py-1 text-xs font-semibold text-[#f05e0c] dark:text-orange-400">
              <BookOpen className="h-3.5 w-3.5" />
              Developer &amp; AI Agent API Documentation
            </div>
            <h2 className="mt-2.5 font-display text-xl font-bold text-slate-900 dark:text-slate-50">
              Integrate IPcraze Into Any App, Scraper, or AI Agent
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Connect any backend service via standard REST + Bearer authentication. Every client
              only needs <code className="font-mono text-xs font-semibold">IPCRAZE_API_BASE</code>{' '}
              and a scoped <code className="font-mono text-xs font-semibold">IPCRAZE_API_KEY</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onNavigateToTenants}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#f05e0c] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#d94e04] transition-colors"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Get API Key
            </button>
            <a
              href="https://github.com/mikaelkraft/ipcraze#readme"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white/75 dark:bg-slate-900/70 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors"
            >
              <Github className="h-3.5 w-3.5" />
              Self-Host / Fork README
              <ExternalLink className="h-3 w-3 opacity-70" />
            </a>
          </div>
        </div>

        {/* Base URL + Env Vars */}
        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/60 bg-slate-50/75 dark:bg-slate-950/60 p-4 lg:col-span-5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
              <span>Live Base API Endpoint</span>
              <button
                type="button"
                onClick={() => void copyText('base-url', fullApiBase)}
                className="inline-flex items-center gap-1 text-[#f05e0c] hover:underline"
              >
                {copiedId === 'base-url' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedId === 'base-url' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="mt-1.5 break-all font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
              {fullApiBase}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                {snapshot?.metrics.healthy_count ?? 0} live proxies
              </span>
              <span className="font-mono">
                Auth: Authorization: Bearer &lt;key&gt;
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/60 bg-slate-950/90 p-4 lg:col-span-7">
            <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              <span>Required Client Environment Variables</span>
              <button
                type="button"
                onClick={() => void copyText('env-block', envBlock)}
                className="inline-flex items-center gap-1 text-orange-400 hover:underline"
              >
                {copiedId === 'env-block' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedId === 'env-block' ? 'Copied' : 'Copy .env'}
              </button>
            </div>
            <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-emerald-300">
              {envBlock}
            </pre>
          </div>
        </div>
      </section>

      {/* AI Coding Agent Ready Prompt */}
      <section className="rounded-xl border border-sky-300/60 dark:border-sky-400/25 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
                One-Click Integration Prompt for AI Coding Agents
              </h3>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                Paste this specification directly into Claude Code, Cursor, Antigravity, Windsurf,
                or Codex in another project to wire IPcraze automatically with proper retries,
                rate-limit backoff, and proxy eviction.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void copyText('agent-prompt', aiAgentPrompt)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition-colors shrink-0"
          >
            {copiedId === 'agent-prompt' ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedId === 'agent-prompt' ? 'Prompt Copied' : 'Copy AI Agent Prompt'}
          </button>
        </div>

        <pre className="mt-4 max-h-60 overflow-auto rounded-xl bg-slate-950/90 p-4 font-mono text-xs leading-relaxed text-sky-100">
          {aiAgentPrompt}
        </pre>
      </section>

      {/* SDK Quickstarts */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#f05e0c]" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
              SDK &amp; Client Code Examples
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100/90 dark:bg-slate-900/80 p-1">
              {(
                [
                  { id: 'npm', label: 'npm SDK (ipcraze)' },
                  { id: 'typescript', label: 'Raw fetch (TS)' },
                  { id: 'python', label: 'Python (requests)' },
                  { id: 'httpx', label: 'Python (async httpx)' },
                  { id: 'curl', label: 'cURL' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSdkTab(t.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    sdkTab === t.id
                      ? 'bg-white dark:bg-slate-800 text-[#f05e0c] shadow-xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void copyText('sdk', sdkSnippets[sdkTab])}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800"
            >
              {copiedId === 'sdk' ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Code2 className="h-3.5 w-3.5 text-[#f05e0c]" />
              )}
              {copiedId === 'sdk' ? 'Copied' : 'Copy Code'}
            </button>
          </div>
        </div>

        <pre className="max-h-96 overflow-auto rounded-xl bg-slate-950/90 p-4 font-mono text-xs leading-relaxed text-slate-100">
          {sdkSnippets[sdkTab]}
        </pre>
      </section>

      {/* Complete REST Endpoint Reference */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-6 shadow-xs space-y-5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#f05e0c]" />
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
            REST API Endpoint Reference
          </h3>
        </div>

        <div className="space-y-4">
          {endpoints.map((ep) => (
            <div
              key={ep.path}
              className="rounded-xl border border-slate-200/80 dark:border-slate-700/60 bg-white/60 dark:bg-slate-950/55 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
                      ep.method === 'POST'
                        ? 'bg-orange-500/15 text-[#f05e0c] dark:text-orange-400'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {ep.method}
                  </span>
                  <code className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {ep.path}
                  </code>
                </div>
                <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:text-slate-300">
                  {ep.auth}
                </span>
              </div>

              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {ep.summary}
              </p>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div>
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                    Request Payload
                  </div>
                  <pre className="overflow-x-auto rounded-lg bg-slate-950/90 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                    {ep.request}
                  </pre>
                </div>
                <div>
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                    Example 200 Response
                  </div>
                  <pre className="overflow-x-auto rounded-lg bg-slate-950/90 p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
                    {ep.response}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Status Codes Summary */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 text-xs">
          {[
            { code: '200 / 201', label: 'Success', tone: 'text-emerald-600 dark:text-emerald-400' },
            { code: '401', label: 'Invalid / Evicted Key', tone: 'text-red-600 dark:text-red-400' },
            { code: '402', label: 'Plan Expired', tone: 'text-amber-600 dark:text-amber-400' },
            { code: '429', label: 'RPM Limit (Retry-After)', tone: 'text-amber-600 dark:text-amber-400' },
            { code: '502 / 503', label: 'Upstream Fail / Replenishing', tone: 'text-sky-600 dark:text-sky-400' },
          ].map((st) => (
            <div
              key={st.code}
              className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white/50 dark:bg-slate-950/50 px-3 py-2"
            >
              <div className={`font-mono font-bold ${st.tone}`}>{st.code}</div>
              <div className="mt-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                {st.label}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Self-Hosters: Optional Custom API Endpoint Switcher & Fork Links */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Server className="h-4 w-4 text-[#f05e0c]" />
            <span>
              Self-hosting your own instance? Full deployment guides live in{' '}
              <a
                href="https://github.com/mikaelkraft/ipcraze#readme"
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-[#f05e0c] hover:underline"
              >
                README.md
              </a>{' '}
              &amp;{' '}
              <a
                href="https://github.com/mikaelkraft/ipcraze/blob/main/HOSTING.md"
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-[#f05e0c] hover:underline"
              >
                HOSTING.md
              </a>{' '}
              (<code className="font-mono">pip install ipcraze</code>).
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowBackendOverride((v) => !v)}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white underline underline-offset-4"
          >
            {showBackendOverride ? 'Hide Backend Switcher' : 'Connect Custom Backend URL'}
          </button>
        </div>

        {showBackendOverride && (
          <form onSubmit={handleTestCustomBackend} className="flex flex-wrap items-center gap-2 pt-1">
            <input
              type="url"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://api.yourdomain.com/v1"
              className="h-9 flex-1 min-w-[220px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-950/80 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-900 dark:bg-[#f05e0c] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              Connect
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeApiBaseUrl('');
                setEndpointStatus({ ok: true, msg: 'Reset to default configured backend.' });
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Reset Default
            </button>
            {endpointStatus && (
              <span
                className={`text-xs font-medium ${
                  endpointStatus.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {endpointStatus.msg}
              </span>
            )}
          </form>
        )}
      </section>
    </div>
  );
}
