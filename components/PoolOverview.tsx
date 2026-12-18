'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Github,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  Zap,
} from './UiIcons';
import type {
  EchoMode,
  PoolSnapshot,
  ProxyProtocol,
  ProxyRecord,
} from '@/lib/proxy-pool-types';

interface PoolOverviewProps {
  snapshot: PoolSnapshot | null;
  loading: boolean;
  replenishing: boolean;
  replenishCooldownSec?: number;
  error: string | null;
  apiKey: string;
  onApiKeyChange: (key: string) => void;
  onNavigateToTenants: () => void;
  onNavigateToTester: () => void;
  onReplenish: () => Promise<void>;
  onProbeProxy: (proxyId: string) => Promise<void>;
  onEvictProxy: (proxyId: string) => Promise<void>;
  onImportProxies: (entries: string[], validateNow: boolean) => Promise<{ added: number; rejected: number }>;
  onSwitchEchoMode: (mode: EchoMode) => Promise<void>;
  onRetryLoad: () => Promise<void>;
}

type ProtocolFilter = 'all' | ProxyProtocol;

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  return `${Math.floor(diffSec / 3600)}h ago`;
}

function getLatencyTone(latencyMs: number): { label: string; className: string } {
  if (latencyMs <= 600) {
    return { label: 'Fast', className: 'text-emerald-700 dark:text-emerald-400' };
  }
  if (latencyMs <= 2000) {
    return { label: 'Moderate', className: 'text-amber-700 dark:text-amber-400' };
  }
  return { label: 'Slow', className: 'text-red-700 dark:text-red-400' };
}

function getAnonymityTone(level: ProxyRecord['anonymity']): { label: string; className: string } {
  switch (level) {
    case 'elite':
      return { label: 'Elite', className: 'text-emerald-700 dark:text-emerald-400' };
    case 'anonymous':
      return { label: 'Anonymous', className: 'text-amber-700 dark:text-amber-400' };
    case 'transparent':
      return { label: 'Transparent', className: 'text-red-700 dark:text-red-400' };
    default:
      return { label: 'Unknown', className: 'text-slate-700 dark:text-slate-300' };
  }
}

export default function PoolOverview({
  snapshot,
  loading,
  replenishing,
  replenishCooldownSec = 0,
  error,
  apiKey,
  onApiKeyChange,
  onNavigateToTenants,
  onNavigateToTester,
  onReplenish,
  onProbeProxy,
  onEvictProxy,
  onImportProxies,
  onSwitchEchoMode,
  onRetryLoad,
}: PoolOverviewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [protocolFilter, setProtocolFilter] = useState<ProtocolFilter>('all');
  const [switchingEcho, setSwitchingEcho] = useState(false);
  const [busyProxyId, setBusyProxyId] = useState<string | null>(null);
  const [showImportPanel, setShowImportPanel] = useState(false);
  const [importText, setImportText] = useState('');
  const [validateOnImport, setValidateOnImport] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState(apiKey);
  const [copiedProxyId, setCopiedProxyId] = useState<string | null>(null);

  const proxies = useMemo(() => snapshot?.proxies ?? [], [snapshot?.proxies]);
  const metrics = snapshot?.metrics;
  const viewer = snapshot?.viewer;
  const isAuthenticated = viewer?.authenticated ?? false;
  const isAdmin = viewer?.role === 'admin';
  const proxiesRedacted = viewer ? viewer.proxies_redacted : true;
  const canMutateRows = isAuthenticated && !proxiesRedacted;
  const previewCount = useMemo(
    () => proxies.filter((p) => p.is_preview).length,
    [proxies]
  );
  const hiddenCount =
    viewer?.hidden_proxies_count ??
    (proxiesRedacted ? Math.max(0, (metrics?.healthy_count ?? 0) - previewCount) : 0);

  const filteredProxies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return proxies.filter((proxy: ProxyRecord) => {
      if (protocolFilter !== 'all' && proxy.protocol !== protocolFilter) {
        return false;
      }
      if (!q) return true;
      return (
        proxy.host.toLowerCase().includes(q) ||
        String(proxy.port).includes(q) ||
        proxy.source.toLowerCase().includes(q) ||
        (proxy.country ?? '').toLowerCase().includes(q) ||
        proxy.anonymity.toLowerCase().includes(q) ||
        (proxy.exit_ip ?? '').toLowerCase().includes(q)
      );
    });
  }, [proxies, protocolFilter, searchQuery]);

  const handleProbe = async (proxyId: string) => {
    setBusyProxyId(proxyId);
    try {
      await onProbeProxy(proxyId);
    } finally {
      setBusyProxyId(null);
    }
  };

  const handleEvict = async (proxyId: string) => {
    setBusyProxyId(proxyId);
    try {
      await onEvictProxy(proxyId);
    } finally {
      setBusyProxyId(null);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = importText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    setImporting(true);
    setImportFeedback(null);
    try {
      const res = await onImportProxies(lines, validateOnImport);
      setImportFeedback(`Imported ${res.added} proxy entries (${res.rejected} rejected).`);
      if (res.added > 0) {
        setImportText('');
      }
    } finally {
      setImporting(false);
    }
  };

  const relayRate =
    metrics && metrics.total_relays > 0
      ? `${Math.round((metrics.successful_relays / metrics.total_relays) * 100)}%`
      : '—';

  const minPool = snapshot?.config.min_pool_size ?? 12;
  const healthyCount = metrics?.healthy_count ?? 0;

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-900 dark:text-red-200"
        >
          <span>Unable to reach proxy pool service: {error}</span>
          <button
            type="button"
            onClick={onRetryLoad}
            className="rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-red-800 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 transition-colors whitespace-nowrap shrink-0"
          >
            Retry Connection
          </button>
        </div>
      )}

      {/* Single-elevation 4-column summary strip */}
      <section
        aria-label="Pool Capacity Metrics"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md"
      >
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Healthy Proxies
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {loading && !metrics ? '—' : healthyCount}
            </span>
            <span
              className={`text-xs font-medium ${
                healthyCount >= minPool
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {healthyCount >= minPool ? 'Nominal' : `Below min (${minPool})`}
            </span>
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Median Echo Latency
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics?.median_latency_ms !== null && metrics?.median_latency_ms !== undefined
                ? `${metrics.median_latency_ms} ms`
                : '—'}
            </span>
            <span className="text-xs text-slate-700 dark:text-slate-300 font-mono tabular-nums">
              Max {snapshot?.config.validation_timeout_sec ?? 4.0}s
            </span>
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Quarantined IPs
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {loading && !metrics ? '—' : (metrics?.quarantined_count ?? 0)}
            </span>
            <span className="text-xs text-slate-700 dark:text-slate-300 font-mono tabular-nums">
              {metrics?.total_evictions ?? 0} total evicted
            </span>
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Leases & Relay Rate
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics?.total_leases ?? 0}
            </span>
            <span className="text-xs text-slate-700 dark:text-slate-300 font-mono tabular-nums">
              Relay success {relayRate}
            </span>
          </div>
        </div>
      </section>

      {/* Friendly 3-Step Quick Start when pool is empty */}
      {!loading && proxies.length === 0 && (
        <section
          aria-label="Quick Start Workflow"
          className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md"
        >
          <div className="p-5 space-y-1.5">
            <div className="font-mono text-xs font-semibold text-[#f05e0c] dark:text-orange-400">
              01 · INGEST
            </div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Scrape Public Directories
            </h2>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              Click Run Replenishment to gather HTTP, HTTPS, and SOCKS5 candidates from built-in open sources or your own lists.
            </p>
          </div>
          <div className="p-5 space-y-1.5">
            <div className="font-mono text-xs font-semibold text-[#f05e0c] dark:text-orange-400">
              02 · VALIDATE
            </div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Echo Probe & Auto Switch
            </h2>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              Auto mode tests HTTP proxies over HTTP and TLS/SOCKS5 over HTTPS within your strict 3–5s timeout budget.
            </p>
          </div>
          <div className="p-5 space-y-1.5">
            <div className="font-mono text-xs font-semibold text-[#f05e0c] dark:text-orange-400">
              03 · ROTATE & EVICT
            </div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Lease via Bearer API
            </h2>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              External apps request fast proxies via <span className="font-mono">/v1/proxies/lease</span> and instantly drop dead nodes.
            </p>
          </div>
        </section>
      )}

      {/* Active Pool Table Container */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md overflow-hidden">
        {proxiesRedacted && (
          <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 px-4 sm:px-5 py-3.5">
            {!isAuthenticated ? (
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Lock
                    className="mt-0.5 h-4 w-4 text-[#f05e0c] dark:text-orange-400 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Live Proxy Endpoints Locked — Authentication Required
                    </div>
                    <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300">
                      Pool health metrics and latency remain live as proof of capacity, while real IP:PORT addresses, exit IPs, probing, and imports are stripped server-side until you authenticate.
                    </p>
                    {apiKey.trim().length > 0 && snapshot?.viewer && !snapshot.viewer.authenticated && (
                      <p className="mt-1 text-xs font-medium text-red-700 dark:text-red-400">
                        Entered key was not recognized or is paused/evicted. Check your key in Tenants &amp; Keys.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onApiKeyChange(keyDraft.trim());
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="password"
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      placeholder="Paste Bearer API key..."
                      aria-label="Enter Bearer API key to unlock pool"
                      className="h-8 w-44 sm:w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#f05e0c] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#f05e0c] px-3 text-xs font-medium text-white hover:bg-[#d94e04] transition-colors whitespace-nowrap"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      Unlock
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={onNavigateToTenants}
                    className="inline-flex h-8 items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    Get API Key
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Team Key Active — API-Only Pool Protection Enabled
                    </div>
                    <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300">
                      Your key is authenticated for rotating leases (<span className="font-mono">/v1/proxies/lease</span>), relay failover (<span className="font-mono">/v1/relay</span>), and the <span className="font-mono">:8080</span> gateway. Bulk table endpoints and manual row probes are Admin-only on this server.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onNavigateToTester}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                  Open API &amp; Relay Tester
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-600 dark:text-slate-300"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  proxiesRedacted
                    ? 'Filter by country or anonymity...'
                    : 'Filter by IP, port, or exit IP...'
                }
                aria-label="Filter proxies"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-9 pr-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
              />
            </div>

            <div
              role="group"
              aria-label="Protocol filter"
              className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1"
            >
              {(['all', 'http', 'https', 'socks4', 'socks5'] as const).map((proto) => (
                <button
                  key={proto}
                  type="button"
                  onClick={() => setProtocolFilter(proto)}
                  className={`rounded-md px-2.5 sm:px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    protocolFilter === proto
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {proto === 'all' ? 'All Protocols' : proto.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Echo HTTP or HTTPS validation switch"
              title={
                isAdmin
                  ? 'Auto validates plain HTTP proxies over http:// and HTTPS/SOCKS5 over https://'
                  : 'Admin PROXY_POOL_API_KEY required to change echo validation mode'
              }
              className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1"
            >
              <span className="px-2 text-[11px] font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                Echo
              </span>
              {(['auto', 'http', 'https'] as const).map((mode) => {
                const active = (snapshot?.config.echo_mode ?? 'auto') === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    disabled={switchingEcho || !isAdmin}
                    onClick={async () => {
                      setSwitchingEcho(true);
                      try {
                        await onSwitchEchoMode(mode);
                      } finally {
                        setSwitchingEcho(false);
                      }
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium uppercase transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {mode}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={!canMutateRows}
              title={
                canMutateRows
                  ? 'Import custom or authenticated proxies'
                  : !isAuthenticated
                    ? 'Authenticate with an API key to import proxies'
                    : 'Admin key required to import proxies in Admin-Only mode'
              }
              onClick={() => setShowImportPanel((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              {canMutateRows ? (
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Import Proxies
            </button>
          </div>
        </div>

        {showImportPanel && canMutateRows && (
          <form
            onSubmit={handleImportSubmit}
            className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-5 py-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="proxy-import-input" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Paste custom or authenticated proxies (one per line, optional <span className="font-mono">user:pass@</span>)
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={validateOnImport}
                  onChange={(e) => setValidateOnImport(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-700 accent-[#f05e0c] focus:ring-[#f05e0c]"
                />
                Validate against echo endpoint before admitting
              </label>
            </div>
            <textarea
              id="proxy-import-input"
              rows={3}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'http://user:pass@203.0.113.10:8080\nsocks4://198.51.100.40:1080\nsocks5://198.51.100.42:1080'}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#f05e0c] focus:outline-none"
            />
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs text-slate-700 dark:text-slate-300">
                {importFeedback ?? 'Supports HTTP, HTTPS, SOCKS4, and SOCKS5 IPv4 endpoints (with optional credentials).'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportPanel(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={importing || !importText.trim()}
                  className="rounded-lg bg-[#f05e0c] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50 transition-colors"
                >
                  {importing ? 'Importing...' : 'Add to Pool'}
                </button>
              </div>
            </div>
          </form>
        )}

        {loading && !snapshot ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="flex items-center justify-between px-5 py-3">
                <div className="h-4 w-48 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
                <div className="h-4 w-24 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
                <div className="h-4 w-20 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
              </div>
            ))}
          </div>
        ) : filteredProxies.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <Activity className="h-8 w-8 text-slate-300 dark:text-slate-600" aria-hidden="true" />
            <h3 className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {proxies.length === 0 ? 'No validated proxies in active pool' : 'No proxies match current filters'}
            </h3>
            <p className="mt-1 max-w-md text-xs text-slate-700 dark:text-slate-300">
              {proxies.length === 0
                ? 'Run an ingestion and echo validation pass to scrape public directories and admit surviving endpoints within your timeout budget.'
                : 'Clear your search query or switch the protocol filter back to All Protocols.'}
            </p>
            {proxies.length === 0 && (
              <button
                type="button"
                onClick={onReplenish}
                disabled={replenishing || replenishCooldownSec > 0}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:cursor-not-allowed disabled:opacity-60 transition-colors"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${replenishing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {replenishing
                  ? 'Scraping & Validating...'
                  : replenishCooldownSec > 0
                    ? `Cooldown (${Math.ceil(replenishCooldownSec / 60)}m left)`
                    : 'Run Replenishment'}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-700 dark:text-slate-300">
                  <th className="px-5 py-2.5 font-medium">Proxy Endpoint</th>
                  <th className="px-4 py-2.5 font-medium">Protocol</th>
                  <th className="px-4 py-2.5 font-medium">Anonymity</th>
                  <th className="px-4 py-2.5 font-medium">Exit IP</th>
                  <th className="px-4 py-2.5 font-medium text-right">Latency</th>
                  <th className="px-4 py-2.5 font-medium text-right">Success</th>
                  <th className="px-4 py-2.5 font-medium">Verified</th>
                  <th className="px-5 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredProxies.map((proxy) => {
                  const tone = getLatencyTone(proxy.latency_ms);
                  const anonTone = getAnonymityTone(proxy.anonymity);
                  const isBusy = busyProxyId === proxy.id;
                  const isRowLocked = proxiesRedacted && !proxy.is_preview;
                  const endpointStr = `${proxy.host}:${proxy.port}`;
                  return (
                    <tr
                      key={proxy.id}
                      className={`h-10 transition-colors ${
                        proxy.is_preview
                          ? 'bg-emerald-50/40 dark:bg-emerald-950/15 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/25'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-5 py-2 font-mono text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                        {isRowLocked ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 select-none">
                            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>•••.•••.•••.•••:••••</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <span>{endpointStr}</span>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(`${proxy.protocol}://${endpointStr}`);
                                  setCopiedProxyId(proxy.id);
                                  setTimeout(() => setCopiedProxyId(null), 1500);
                                } catch {
                                  // Ignore clipboard errors
                                }
                              }}
                              title="Copy proxy URL"
                              className="rounded p-0.5 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                              {copiedProxyId === proxy.id ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </span>
                        )}
                        {proxy.is_preview && (
                          <span className="ml-2 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                            LIVE SAMPLE
                          </span>
                        )}
                        {proxy.has_auth && (
                          <span className="ml-2 text-[10px] font-semibold uppercase text-[#f05e0c] dark:text-orange-400">
                            AUTH
                          </span>
                        )}
                        {proxy.country && (
                          <span className="ml-2 text-[10px] font-medium uppercase text-slate-700 dark:text-slate-300">
                            {proxy.country}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 font-mono uppercase text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {proxy.protocol}
                      </td>
                      <td className={`px-4 py-2 font-medium whitespace-nowrap ${anonTone.className}`}>
                        {anonTone.label}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {isRowLocked ? (
                          <span className="text-slate-600 dark:text-slate-300 select-none">Locked</span>
                        ) : (
                          proxy.exit_ip ?? '—'
                        )}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className={`font-medium ${tone.className}`}>
                          {proxy.latency_ms} ms · {tone.label}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {proxy.success_count}
                      </td>
                      <td className="px-4 py-2 text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {formatRelativeTime(proxy.last_checked_at)}
                      </td>
                      <td className="px-5 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleProbe(proxy.id)}
                            disabled={isBusy || !canMutateRows}
                            title={
                              canMutateRows
                                ? 'Probe this proxy against echo endpoint'
                                : !isAuthenticated
                                  ? 'Authenticate first to probe proxies'
                                  : 'Admin key required to probe rows in Admin-Only mode'
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            {canMutateRows ? (
                              <Zap className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <Lock className="h-3 w-3" aria-hidden="true" />
                            )}
                            Probe
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEvict(proxy.id)}
                            disabled={isBusy || !canMutateRows}
                            title={
                              canMutateRows
                                ? 'Evict and quarantine this proxy'
                                : !isAuthenticated
                                  ? 'Authenticate first to evict proxies'
                                  : 'Admin key required to evict rows in Admin-Only mode'
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            Evict
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {proxiesRedacted && (metrics?.healthy_count ?? 0) > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 px-5 py-3.5">
                <div className="text-xs text-slate-700 dark:text-slate-300">
                  Showing{' '}
                  <strong className="font-mono text-emerald-700 dark:text-emerald-400">
                    {previewCount}
                  </strong>{' '}
                  live sample {previewCount === 1 ? 'proxy' : 'proxies'} out of{' '}
                  <strong className="font-mono">{metrics?.healthy_count ?? 0}</strong> validated
                  {hiddenCount > 0 ? (
                    <>
                      {' '}
                      · <strong className="font-mono text-[#f05e0c]">{hiddenCount}</strong> more
                      locked
                    </>
                  ) : null}
                  . Unlock full rotating API access via Team Mode or self-host your own instance.
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onNavigateToTenants}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#d94e04] transition-colors"
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    Get API Key / Team Mode
                  </button>
                  <a
                    href="https://github.com/mikaelkraft/ipcraze"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Github className="h-3.5 w-3.5" aria-hidden="true" />
                    Fork &amp; Host Free
                  </a>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Bounded Event Audit Stream */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Lifecycle Events
          </h2>
          <span className="text-xs text-slate-700 dark:text-slate-300 font-mono tabular-nums">
            Bounded ring buffer · {snapshot?.events.length ?? 0} entries
          </span>
        </div>

        {!snapshot || snapshot.events.length === 0 ? (
          <div className="px-5 py-6 text-xs text-slate-700 dark:text-slate-300">
            No lifecycle events recorded yet.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-72 overflow-y-auto">
            {snapshot.events.slice(0, 30).map((evt) => (
              <li
                key={evt.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-5 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2 text-slate-800 dark:text-slate-200">
                  <span className="font-mono font-semibold uppercase text-slate-600 dark:text-slate-300">
                    {evt.kind}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span>{evt.message}</span>
                  {evt.detail && (
                    <>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                        ·
                      </span>
                      <span className="font-mono text-slate-700 dark:text-slate-300">{evt.detail}</span>
                    </>
                  )}
                </div>
                <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                  {new Date(evt.timestamp).toLocaleTimeString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
