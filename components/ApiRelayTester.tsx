'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  KeyRound,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Terminal,
  Zap,
} from './UiIcons';
import type {
  AnonymityLevel,
  LeaseResponse,
  PoolSnapshot,
  ProxyProtocol,
  RelayResponse,
} from '@/lib/proxy-pool-types';

interface ApiRelayTesterProps {
  apiBaseUrl: string;
  apiKey: string;
  snapshot: PoolSnapshot | null;
  onNavigateToTenants: () => void;
  onAfterMutation: () => Promise<void>;
}

const ALL_PROTOCOLS: ProxyProtocol[] = ['http', 'https', 'socks4', 'socks5'];

export default function ApiRelayTester({
  apiBaseUrl,
  apiKey,
  snapshot,
  onNavigateToTenants,
  onAfterMutation,
}: ApiRelayTesterProps) {
  const [targetUrl, setTargetUrl] = useState('https://api.ipify.org?format=json');
  const [method, setMethod] = useState<'GET' | 'POST' | 'HEAD'>('GET');
  const [protocols, setProtocols] = useState<ProxyProtocol[]>([]);
  const [anonymity, setAnonymity] = useState<'' | AnonymityLevel>('');
  const [country, setCountry] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [maxAttempts, setMaxAttempts] = useState(2);
  const [timeoutSec, setTimeoutSec] = useState(6);
  const [includeBody, setIncludeBody] = useState(true);
  const [retryOnStatusText, setRetryOnStatusText] = useState('403, 429, 502, 503');
  const [headersText, setHeadersText] = useState('{\n  "Accept": "application/json"\n}');
  const [bodyText, setBodyText] = useState('');

  const [busyMode, setBusyMode] = useState<'relay' | 'lease' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [relayResult, setRelayResult] = useState<RelayResponse | null>(null);
  const [leaseResult, setLeaseResult] = useState<LeaseResponse | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');
  const healthyCount = snapshot?.metrics.healthy_count ?? 0;

  const toggleProtocol = (proto: ProxyProtocol) => {
    setProtocols((prev) =>
      prev.includes(proto) ? prev.filter((p) => p !== proto) : [...prev, proto]
    );
  };

  const parsedHeaders = useMemo(() => {
    const trimmed = headersText.trim();
    if (!trimmed) return { ok: true as const, value: undefined };
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          clean[String(k)] = String(v);
        }
        return { ok: true as const, value: clean };
      }
      return { ok: false as const, error: 'Headers must be a JSON object.' };
    } catch {
      return { ok: false as const, error: 'Invalid JSON in custom headers.' };
    }
  }, [headersText]);

  const parsedRetryStatuses = useMemo(() => {
    const nums = retryOnStatusText
      .split(/[,\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 100 && n <= 599);
    return Array.from(new Set(nums)).slice(0, 20);
  }, [retryOnStatusText]);

  const curlSnippet = useMemo(() => {
    const origin =
      typeof window !== 'undefined' && normalizedBase.startsWith('/')
        ? `${window.location.origin}${normalizedBase}`
        : normalizedBase;
    const payload: Record<string, unknown> = {
      target_url: targetUrl.trim() || 'https://api.ipify.org?format=json',
      method,
      max_attempts: maxAttempts,
      timeout_sec: timeoutSec,
    };
    if (includeBody) payload.include_body = true;
    if (parsedRetryStatuses.length > 0) payload.retry_on_status = parsedRetryStatuses;
    if (protocols.length > 0) payload.protocols = protocols;
    if (anonymity) payload.anonymity = anonymity;
    if (country.trim()) payload.country = country.trim().toUpperCase();
    if (sessionId.trim()) payload.session_id = sessionId.trim();
    if (method === 'POST' && bodyText.trim()) payload.body = bodyText;

    return [
      `curl -X POST "${origin}/relay" \\`,
      `  -H "Authorization: Bearer ${apiKey ? '<YOUR_API_KEY>' : 'ipc_your_api_key'}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '${JSON.stringify(payload)}'`,
    ].join('\n');
  }, [
    apiKey,
    anonymity,
    bodyText,
    country,
    includeBody,
    maxAttempts,
    method,
    normalizedBase,
    parsedRetryStatuses,
    protocols,
    sessionId,
    targetUrl,
    timeoutSec,
  ]);

  const handleRelay = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRelayResult(null);

    if (!apiKey.trim()) {
      setError('Set an Admin or Tenant API key in Tenants & Keys before calling /relay.');
      return;
    }
    if (!parsedHeaders.ok) {
      setError(parsedHeaders.error);
      return;
    }

    setBusyMode('relay');
    try {
      const res = await fetch(`${normalizedBase}/relay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({
          target_url: targetUrl.trim(),
          method,
          headers: parsedHeaders.value,
          body: method === 'POST' && bodyText.length > 0 ? bodyText : undefined,
          timeout_sec: timeoutSec,
          max_attempts: maxAttempts,
          protocols: protocols.length > 0 ? protocols : undefined,
          session_id: sessionId.trim() || undefined,
          anonymity: anonymity || undefined,
          country: country.trim() ? country.trim().toUpperCase() : undefined,
          include_body: includeBody,
          retry_on_status: parsedRetryStatuses.length > 0 ? parsedRetryStatuses : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as RelayResponse & { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      setRelayResult(data);
      await onAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Relay request failed');
    } finally {
      setBusyMode(null);
    }
  };

  const handleLease = async () => {
    setError(null);
    setLeaseResult(null);

    if (!apiKey.trim()) {
      setError('Set an Admin or Tenant API key in Tenants & Keys before calling /proxies/lease.');
      return;
    }

    setBusyMode('lease');
    try {
      const res = await fetch(`${normalizedBase}/proxies/lease`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({
          protocols: protocols.length > 0 ? protocols : undefined,
          session_id: sessionId.trim() || undefined,
          anonymity: anonymity || undefined,
          country: country.trim() ? country.trim().toUpperCase() : undefined,
          include_body: includeBody,
          retry_on_status: parsedRetryStatuses.length > 0 ? parsedRetryStatuses : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as LeaseResponse & { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      setLeaseResult(data);
      await onAfterMutation();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lease request failed');
    } finally {
      setBusyMode(null);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            API Relay & Lease Tester
          </h2>
          <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300">
            Test single-call automatic failover via{' '}
            <code className="font-mono text-xs text-orange-600 dark:text-orange-400">
              POST /relay
            </code>{' '}
            or lease a latency-weighted proxy directly from the pool.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium ${
              healthyCount > 0
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900'
                : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900'
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            {healthyCount} healthy {healthyCount === 1 ? 'proxy' : 'proxies'}
          </span>
          {!apiKey.trim() && (
            <button
              type="button"
              onClick={onNavigateToTenants}
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-orange-600"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Get API Key
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleRelay}
          className="space-y-4 rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45 lg:col-span-7"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="sm:col-span-1">
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Method
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as 'GET' | 'POST' | 'HEAD')}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="HEAD">HEAD</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Target URL
              </label>
              <div className="relative">
                <Globe className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-600 dark:text-slate-300" />
                <input
                  type="url"
                  required
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://api.ipify.org?format=json"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 font-mono text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
              Protocol Filter (leave empty for any)
            </label>
            <div className="flex flex-wrap gap-2">
              {ALL_PROTOCOLS.map((proto) => {
                const selected = protocols.includes(proto);
                return (
                  <button
                    key={proto}
                    type="button"
                    onClick={() => toggleProtocol(proto)}
                    className={`rounded-lg px-3 py-1.5 font-mono text-xs font-semibold uppercase transition-colors ${
                      selected
                        ? 'bg-orange-500 text-white shadow-xs'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {proto}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Anonymity
              </label>
              <select
                value={anonymity}
                onChange={(e) => setAnonymity(e.target.value as '' | AnonymityLevel)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="">Any</option>
                <option value="elite">Elite</option>
                <option value="anonymous">Anonymous</option>
                <option value="transparent">Transparent</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Country (ISO-2)
              </label>
              <input
                type="text"
                maxLength={2}
                value={country}
                onChange={(e) => setCountry(e.target.value.toUpperCase())}
                placeholder="US, DE..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm uppercase text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Sticky Session ID
              </label>
              <input
                type="text"
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                placeholder="optional-session-1"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Max Failover Attempts (1–5)
              </label>
              <input
                type="number"
                min={1}
                max={5}
                value={maxAttempts}
                onChange={(e) => setMaxAttempts(Math.min(5, Math.max(1, Number(e.target.value) || 1)))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Timeout Seconds (1–15)
              </label>
              <input
                type="number"
                min={1}
                max={15}
                value={timeoutSec}
                onChange={(e) => setTimeoutSec(Math.min(15, Math.max(1, Number(e.target.value) || 5)))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                Retry on Status Codes
              </label>
              <input
                type="text"
                value={retryOnStatusText}
                onChange={(e) => setRetryOnStatusText(e.target.value)}
                placeholder="403, 429, 502, 503"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <label className="flex items-center gap-2.5 self-end rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-200">
              <input
                type="checkbox"
                checked={includeBody}
                onChange={(e) => setIncludeBody(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-[#f05e0c]"
              />
              <span>Return full decoded body (up to 128 KB)</span>
            </label>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
              Custom Headers (JSON)
            </label>
            <textarea
              rows={3}
              value={headersText}
              onChange={(e) => setHeadersText(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {method === 'POST' && (
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                POST Request Body
              </label>
              <textarea
                rows={3}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                placeholder='{"hello":"world"}'
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="submit"
              disabled={busyMode !== null}
              className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-orange-600 disabled:opacity-60"
            >
              {busyMode === 'relay' ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {busyMode === 'relay' ? 'Relaying...' : 'Run Rotating Relay'}
            </button>

            <button
              type="button"
              onClick={handleLease}
              disabled={busyMode !== null}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              {busyMode === 'lease' ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              {busyMode === 'lease' ? 'Leasing...' : 'Lease Proxy Only'}
            </button>
          </div>
        </form>

        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                <Terminal className="h-3.5 w-3.5 text-orange-500" />
                cURL Command
              </div>
              <button
                type="button"
                onClick={handleCopySnippet}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {copiedSnippet ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedSnippet ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-100">
              {curlSnippet}
            </pre>
          </div>

          {leaseResult && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 dark:border-emerald-900/60 dark:bg-emerald-950/20">
              <h3 className="font-display text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                Leased Proxy Result
              </h3>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <dt className="text-slate-700 dark:text-slate-300">Proxy URL</dt>
                  <dd className="break-all font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {leaseResult.proxy_url}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-700 dark:text-slate-300">Latency</dt>
                  <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {leaseResult.latency_ms} ms
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-700 dark:text-slate-300">Exit IP / Country</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100">
                    {leaseResult.exit_ip ?? 'n/a'} {leaseResult.country ? `(${leaseResult.country})` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-700 dark:text-slate-300">Anonymity</dt>
                  <dd className="capitalize text-slate-900 dark:text-slate-100">
                    {leaseResult.anonymity}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {relayResult && (
            <div className="rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Relay Response
                </h3>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  HTTP {relayResult.status_code}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950">
                  <div className="text-slate-700 dark:text-slate-300">Proxy Used</div>
                  <div className="truncate font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {relayResult.proxy_id}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950">
                  <div className="text-slate-700 dark:text-slate-300">Latency / Attempts</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {relayResult.latency_ms} ms ({relayResult.attempts}x)
                  </div>
                </div>
              </div>
              {relayResult.evicted_proxies.length > 0 && (
                <p className="mt-2.5 text-xs text-amber-700 dark:text-amber-300">
                  Auto-evicted during failover: {relayResult.evicted_proxies.join(', ')}
                </p>
              )}
              <div className="mt-3">
                <div className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>
                    {relayResult.body !== undefined ? 'Decoded Response Body' : 'Body Preview'}
                  </span>
                  {relayResult.body !== undefined && (
                    <span className="font-mono text-[11px] font-normal">
                      {relayResult.body.length.toLocaleString()} chars
                      {relayResult.body_truncated ? ' (capped at limit)' : ''}
                    </span>
                  )}
                </div>
                <pre className="max-h-64 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-xs text-emerald-300">
                  {(relayResult.body ?? relayResult.body_preview) || '(empty response body)'}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
