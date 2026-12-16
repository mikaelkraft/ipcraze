'use client';

import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Cloud,
  Code2,
  Copy,
  Database,
  ExternalLink,
  RefreshCw,
  Server,
  Terminal,
} from 'lucide-react';
import type { BundleFile, PoolSnapshot } from '@/lib/proxy-pool-types';

interface DeploymentViewProps {
  apiBaseUrl: string;
  onChangeApiBaseUrl: (nextUrl: string) => void;
  snapshot: PoolSnapshot | null;
}

export default function DeploymentView({
  apiBaseUrl,
  onChangeApiBaseUrl,
  snapshot,
}: DeploymentViewProps) {
  const rawDefaultApi = (process.env.NEXT_PUBLIC_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const defaultApiBase = !rawDefaultApi
    ? '/api/v1'
    : rawDefaultApi.startsWith('/') || /^https?:\/\//i.test(rawDefaultApi)
      ? rawDefaultApi
      : `https://${rawDefaultApi}`;
  const [customUrl, setCustomUrl] = useState(
    apiBaseUrl === defaultApiBase ? '' : apiBaseUrl
  );
  const [testingEndpoint, setTestingEndpoint] = useState(false);
  const [endpointFeedback, setEndpointFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [bundleFiles, setBundleFiles] = useState<BundleFile[]>([]);
  const [loadingBundle, setLoadingBundle] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isBuiltIn = apiBaseUrl === defaultApiBase;
  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');

  useEffect(() => {
    let active = true;
    const loadBundle = async () => {
      setLoadingBundle(true);
      try {
        const res = await fetch(`${normalizedBase}/bundle`);
        if (!res.ok) return;
        const data = (await res.json()) as { files?: BundleFile[] };
        if (active && Array.isArray(data.files)) {
          setBundleFiles(data.files);
          if (data.files.length > 0) {
            setSelectedFile(data.files[0].path);
          }
        }
      } catch {
        // Ignore bundle load errors when connected to external backend
      } finally {
        if (active) setLoadingBundle(false);
      }
    };
    void loadBundle();
    return () => {
      active = false;
    };
  }, [normalizedBase]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleConnectExternal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customUrl.trim().replace(/\/+$/, '');
    if (!cleaned) return;
    setTestingEndpoint(true);
    setEndpointFeedback(null);
    try {
      const res = await fetch(`${cleaned}/pool`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Endpoint returned HTTP ${res.status}`);
      }
      onChangeApiBaseUrl(cleaned);
      setEndpointFeedback({
        ok: true,
        message: `Connected Control Plane to ${cleaned}`,
      });
    } catch (err) {
      setEndpointFeedback({
        ok: false,
        message:
          err instanceof Error
            ? `Connection failed: ${err.message}`
            : 'Unable to reach external FastAPI endpoint.',
      });
    } finally {
      setTestingEndpoint(false);
    }
  };

  const handleSwitchBuiltIn = () => {
    onChangeApiBaseUrl(defaultApiBase);
    setEndpointFeedback({
      ok: true,
      message: `Switched back to default runtime (${defaultApiBase}).`,
    });
  };

  const activeBundleFile = bundleFiles.find((f) => f.path === selectedFile) ?? bundleFiles[0];

  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://ipcraze.onrender.com';

  const pythonSnippet = `import requests

API_BASE = "${isBuiltIn ? `${appOrigin}/api/v1` : apiBaseUrl}"
API_KEY = "ipc_your_api_key"

resp = requests.post(
    f"{API_BASE}/relay",
    headers={"Authorization": f"Bearer {API_KEY}"},
    json={
        "target_url": "https://api.ipify.org?format=json",
        "method": "GET",
        "max_attempts": 3,
    },
    timeout=20,
)
print(resp.json())`;

  const gatewaySnippet = `# Rotating exit IP on every request (FastAPI Forward Proxy Gateway :8080)
curl -x "http://ipcraze:<YOUR_KEY>@your-host:8080" https://api.ipify.org?format=json

# Sticky exit IP pinned to session "checkout1"
curl -x "http://session-checkout1:<YOUR_KEY>@your-host:8080" https://api.ipify.org?format=json`;

  return (
    <div className="space-y-6">
      {/* Runtime Connection Selector */}
      <div className="rounded-2xl border border-slate-200/75 bg-white/70 p-6 shadow-xs backdrop-blur-md dark:border-slate-700/50 dark:bg-[#091222]/58">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              Runtime & Hosting Topology
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Run all-in-one on Render + Neon Postgres, or connect this UI to a standalone Python
              FastAPI microservice.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 font-mono text-xs font-semibold text-orange-700 ring-1 ring-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:ring-orange-900">
            <Server className="h-3.5 w-3.5" />
            Active: {snapshot?.runtime ?? (isBuiltIn ? 'nextjs-runtime' : 'fastapi')}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div
            className={`rounded-xl border p-4 ${
              isBuiltIn
                ? 'border-orange-400 bg-orange-50/40 dark:border-orange-500/70 dark:bg-orange-950/20'
                : 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/40'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                <Cloud className="h-4 w-4 text-orange-500" />
                Built-in Next.js Runtime (Render + Neon)
              </div>
              {isBuiltIn ? (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  Connected
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleSwitchBuiltIn}
                  className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-orange-500 dark:hover:bg-orange-400"
                >
                  Use Built-in
                </button>
              )}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Uses <code className="font-mono">/api/v1</code> inside this Next.js server with
              automatic Neon PostgreSQL persistence (via <code className="font-mono">DATABASE_URL</code>),
              built-in Render keep-awake pinging, and zero extra servers.
            </p>
          </div>

          <form
            onSubmit={handleConnectExternal}
            className={`rounded-xl border p-4 ${
              !isBuiltIn
                ? 'border-orange-400 bg-orange-50/40 dark:border-orange-500/70 dark:bg-orange-950/20'
                : 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/40'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
              <Server className="h-4 w-4 text-sky-500" />
              External Python FastAPI Microservice
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
              Point the dashboard to your high-concurrency FastAPI endpoint (e.g.{' '}
              <code className="font-mono">https://api.yourdomain.com/v1</code>).
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="url"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://api.yourdomain.com/v1"
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={testingEndpoint || !customUrl.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-orange-500 dark:hover:bg-orange-400"
              >
                {testingEndpoint && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                Connect
              </button>
            </div>
          </form>
        </div>

        {endpointFeedback && (
          <div
            className={`mt-4 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
              endpointFeedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
            }`}
          >
            {endpointFeedback.message}
          </div>
        )}
      </div>

      {/* Render + Neon + Keep-Awake Checklist */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200/75 bg-white/70 p-5 shadow-xs backdrop-blur-md dark:border-slate-700/50 dark:bg-[#091222]/58">
          <div className="flex items-center gap-2 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            <Database className="h-4 w-4 text-emerald-500" />
            Neon Postgres Persistence on Render
          </div>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li>
              Create a free project at{' '}
              <a
                href="https://console.neon.tech"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 font-semibold text-orange-600 hover:underline dark:text-orange-400"
              >
                console.neon.tech <ExternalLink className="h-3 w-3" />
              </a>{' '}
              and copy your pooled PostgreSQL connection string.
            </li>
            <li>
              In Render Dashboard → <strong>Environment</strong>, set{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                DATABASE_URL
              </code>
              ,{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                PROXY_POOL_API_KEY
              </code>
              , and{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                CRON_SECRET
              </code>
              .
            </li>
            <li>
              IPcraze automatically creates the{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                ipcraze_state
              </code>{' '}
              table and syncs tenants, billing plans, config, and proxies transparently—surviving
              all Render restarts and redeploys at $0/mo.
            </li>
          </ol>
        </div>

        <div className="rounded-2xl border border-slate-200/75 bg-white/70 p-5 shadow-xs backdrop-blur-md dark:border-slate-700/50 dark:bg-[#091222]/58">
          <div className="flex items-center gap-2 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            <Clock className="h-4 w-4 text-orange-500" />
            24/7 Render Keep-Awake (No 15m Sleep)
          </div>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li>
              <strong>Built-in Self-Pinger:</strong> Enabled automatically on Render via{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                KEEP_AWAKE_ENABLED=true
              </code>{' '}
              using Render&apos;s built-in{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                RENDER_EXTERNAL_URL
              </code>{' '}
              every 10 minutes.
            </li>
            <li>
              <strong>External Cron (FastCron / cron-job.org):</strong> Schedule a{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                GET
              </code>{' '}
              every 10 minutes (<code className="font-mono">*/10 * * * *</code>) to{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                /api/v1/cron?mode=ping
              </code>{' '}
              with header{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">
                X-Cron-Secret: &lt;CRON_SECRET&gt;
              </code>{' '}
              to keep Render warm 24/7 and run billing/inactivity checks automatically.
            </li>
          </ul>
        </div>
      </div>

      {/* SDK & Gateway Quickstarts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200/75 bg-white/70 p-5 shadow-xs backdrop-blur-md dark:border-slate-700/50 dark:bg-[#091222]/58">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <Terminal className="h-3.5 w-3.5 text-orange-500" />
              Python Relay Integration
            </div>
            <button
              type="button"
              onClick={() => copyText('py', pythonSnippet)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {copiedKey === 'py' ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKey === 'py' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-xl bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-100">
            {pythonSnippet}
          </pre>
        </div>

        <div className="rounded-2xl border border-slate-200/75 bg-white/70 p-5 shadow-xs backdrop-blur-md dark:border-slate-700/50 dark:bg-[#091222]/58">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <Terminal className="h-3.5 w-3.5 text-sky-500" />
              Drop-in Forward Proxy Gateway (:8080)
            </div>
            <button
              type="button"
              onClick={() => copyText('gw', gatewaySnippet)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {copiedKey === 'gw' ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKey === 'gw' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-xl bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-100">
            {gatewaySnippet}
          </pre>
        </div>
      </div>

      {/* Bundled Python FastAPI Source Viewer */}
      <div className="rounded-2xl border border-slate-200/75 bg-white/70 p-5 shadow-xs backdrop-blur-md dark:border-slate-700/50 dark:bg-[#091222]/58">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-orange-500" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Bundled Python FastAPI Microservice Source ({bundleFiles.length} files)
            </h3>
          </div>
          {activeBundleFile && (
            <button
              type="button"
              onClick={() => copyText('bundle', activeBundleFile.content)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {copiedKey === 'bundle' ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKey === 'bundle' ? 'Copied file' : 'Copy file'}
            </button>
          )}
        </div>

        {loadingBundle ? (
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            Loading microservice bundle...
          </p>
        ) : bundleFiles.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            Bundle preview unavailable on this runtime.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="max-h-80 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950 lg:col-span-4">
              {bundleFiles.map((file) => {
                const active = activeBundleFile?.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedFile(file.path)}
                    className={`w-full truncate rounded-lg px-2.5 py-1.5 text-left font-mono text-xs transition-colors ${
                      active
                        ? 'bg-orange-500 font-semibold text-white'
                        : 'text-slate-700 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {file.path}
                  </button>
                );
              })}
            </div>
            <pre className="max-h-80 overflow-auto rounded-xl bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 lg:col-span-8">
              {activeBundleFile?.content}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
