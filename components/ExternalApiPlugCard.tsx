'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Link2,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

interface ExternalApiPlugCardProps {
  apiBaseUrl: string;
  activeKey: string;
  isAdmin: boolean;
}

type LangTab = 'typescript' | 'python' | 'curl';

export default function ExternalApiPlugCard({
  apiBaseUrl,
  activeKey,
  isAdmin,
}: ExternalApiPlugCardProps) {
  const [lang, setLang] = useState<LangTab>('typescript');
  const [revealKey, setRevealKey] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');
  const fullApiBase = useMemo(() => {
    if (/^https?:\/\//i.test(normalizedBase)) return normalizedBase;
    if (typeof window !== 'undefined') {
      return `${window.location.origin}${normalizedBase.startsWith('/') ? '' : '/'}${normalizedBase}`;
    }
    return `https://ipcraze.onrender.com${normalizedBase.startsWith('/') ? '' : '/'}${normalizedBase}`;
  }, [normalizedBase]);

  const effectiveKey = activeKey.trim();
  const displayKeyInSnippet = effectiveKey
    ? revealKey
      ? effectiveKey
      : `${effectiveKey.slice(0, Math.min(10, effectiveKey.length))}••••••••`
    : '<YOUR_IPCRAZE_API_KEY>';

  const copySnippet = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const buildSnippet = (forCopy: boolean): string => {
    const keyVal = forCopy
      ? effectiveKey || '<YOUR_IPCRAZE_API_KEY>'
      : displayKeyInSnippet;

    if (lang === 'typescript') {
      return `// Drop into Norra AI, Scores, or any Next.js / Node.js server route
const IPCRAZE_API_BASE = process.env.IPCRAZE_API_BASE || "${fullApiBase}";
const IPCRAZE_API_KEY  = process.env.IPCRAZE_API_KEY  || "${keyVal}";

// 1) Rotating failover fetch (recommended — handles retries & dead-proxy eviction automatically)
export async function relayViaIPcraze(targetUrl: string, sessionId?: string) {
  const res = await fetch(\`\${IPCRAZE_API_BASE}/relay\`, {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${IPCRAZE_API_KEY}\`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      target_url: targetUrl,
      method: "GET",
      max_attempts: 3,
      session_id: sessionId,
    }),
  });
  if (!res.ok) throw new Error(\`IPcraze HTTP \${res.status}\`);
  return res.json(); // { status_code, proxy_id, latency_ms, body_preview }
}

// 2) Or lease a raw proxy URL (http / https / socks4 / socks5)
export async function leaseProxy(country?: string) {
  const res = await fetch(\`\${IPCRAZE_API_BASE}/proxies/lease\`, {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${IPCRAZE_API_KEY}\`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ country }),
  });
  return res.json(); // { proxy_url, host, port, protocol, exit_ip, latency_ms }
}`;
    }

    if (lang === 'python') {
      return `import os, requests

IPCRAZE_API_BASE = os.getenv("IPCRAZE_API_BASE", "${fullApiBase}")
IPCRAZE_API_KEY  = os.getenv("IPCRAZE_API_KEY",  "${keyVal}")
HEADERS = {"Authorization": f"Bearer {IPCRAZE_API_KEY}"}

# 1) Single-call rotating relay with automatic failover
relay = requests.post(
    f"{IPCRAZE_API_BASE}/relay",
    headers=HEADERS,
    json={"target_url": "https://api.ipify.org?format=json", "max_attempts": 3},
    timeout=20,
).json()
print("Relay:", relay)

# 2) Lease a live proxy for direct use
lease = requests.post(f"{IPCRAZE_API_BASE}/proxies/lease", headers=HEADERS, json={}, timeout=10).json()
print("Leased:", lease.get("proxy_url"))`;
    }

    return `# Verify auth & pool status
curl -H "Authorization: Bearer ${keyVal}" "${fullApiBase}/pool"

# Single-call rotating relay (auto-failover)
curl -X POST "${fullApiBase}/relay" \\
  -H "Authorization: Bearer ${keyVal}" \\
  -H "Content-Type: application/json" \\
  -d '{"target_url":"https://api.ipify.org?format=json","max_attempts":3}'

# Lease a single proxy URL
curl -X POST "${fullApiBase}/proxies/lease" \\
  -H "Authorization: Bearer ${keyVal}" \\
  -H "Content-Type: application/json" \\
  -d '{}'`;
  };

  const handleTestAuth = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(`${normalizedBase}/pool`, {
        headers: effectiveKey ? { Authorization: `Bearer ${effectiveKey}` } : undefined,
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as {
        viewer?: { authenticated?: boolean; role?: string };
        metrics?: { healthy_count?: number };
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      const role = data.viewer?.role ?? 'anonymous';
      const authOk = Boolean(data.viewer?.authenticated);
      setTestResult({
        ok: authOk,
        text: authOk
          ? `Connected & authenticated as ${role.toUpperCase()} · ${data.metrics?.healthy_count ?? 0} healthy proxies ready`
          : `Endpoint reachable (HTTP 200), but no valid Bearer key active yet (${data.metrics?.healthy_count ?? 0} healthy proxies).`,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to reach API endpoint',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0f1623]/90 backdrop-blur-sm p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-500/10 text-[#f05e0c]">
            <Link2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Plug-In API Endpoint (Norra AI, Scores &amp; External Apps)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Connect any external app by calling this base URL with{' '}
              <span className="font-mono text-slate-700 dark:text-slate-200">
                Authorization: Bearer &lt;YOUR_KEY&gt;
              </span>
              . Issue a dedicated app key below (e.g. <span className="font-mono">norra-ai</span>,{' '}
              <span className="font-mono">scores-app</span>) or use your Admin key.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleTestAuth()}
          disabled={testing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
        >
          {testing ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5 text-emerald-500" />
          )}
          Test API Auth
        </button>
      </div>

      {/* Live Endpoint URL + Active Key Row */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            <span>Base API URL</span>
            <button
              type="button"
              onClick={() => void copySnippet('url', fullApiBase)}
              className="inline-flex items-center gap-1 text-[#f05e0c] hover:underline"
            >
              {copiedId === 'url' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copiedId === 'url' ? 'Copied' : 'Copy URL'}
            </button>
          </div>
          <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
            {fullApiBase}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
            <span className="rounded bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5">POST /relay</span>
            <span className="rounded bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5">POST /proxies/lease</span>
            <span className="rounded bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5">POST /proxies/evict</span>
            <span className="rounded bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5">GET /pool</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            <span>Active Session Key ({isAdmin ? 'Admin' : effectiveKey ? 'Tenant' : 'None'})</span>
            {effectiveKey && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRevealKey((v) => !v)}
                  className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                >
                  {revealKey ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  {revealKey ? 'Hide' : 'Show'}
                </button>
                <button
                  type="button"
                  onClick={() => void copySnippet('key', effectiveKey)}
                  className="inline-flex items-center gap-1 text-[#f05e0c] hover:underline"
                >
                  {copiedId === 'key' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedId === 'key' ? 'Copied' : 'Copy Key'}
                </button>
              </div>
            )}
          </div>
          <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
            {effectiveKey
              ? revealKey
                ? effectiveKey
                : `${effectiveKey.slice(0, Math.min(12, effectiveKey.length))}${'•'.repeat(14)}`
              : 'No key active — unlock Admin or generate a key above'}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            Set <span className="font-mono">IPCRAZE_API_BASE</span> and{' '}
            <span className="font-mono">IPCRAZE_API_KEY</span> in Norra AI / Scores env vars.
          </div>
        </div>
      </div>

      {testResult && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium ${
            testResult.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300'
          }`}
        >
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>{testResult.text}</span>
        </div>
      )}

      {/* Copy-Paste Integration Snippets */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1">
            {(
              [
                { id: 'typescript', label: 'TypeScript / Next.js' },
                { id: 'python', label: 'Python' },
                { id: 'curl', label: 'cURL' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLang(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  lang === tab.id
                    ? 'bg-white dark:bg-slate-800 text-[#f05e0c] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void copySnippet('code', buildSnippet(true))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {copiedId === 'code' ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Code2 className="h-3.5 w-3.5 text-[#f05e0c]" />
            )}
            {copiedId === 'code' ? 'Copied Snippet' : 'Copy Code'}
          </button>
        </div>

        <pre className="max-h-72 overflow-auto rounded-xl bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-100">
          {buildSnippet(false)}
        </pre>
      </div>
    </section>
  );
}
