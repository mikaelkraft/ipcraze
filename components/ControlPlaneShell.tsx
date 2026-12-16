'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Github,
  KeyRound,
  Menu,
  Moon,
  Play,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Sun,
  Terminal,
  Type,
  Users,
  X,
} from 'lucide-react';
import type {
  AlertTestResponse,
  EchoMode,
  ImportProxiesResponse,
  PoolConfigUpdate,
  PoolSnapshot,
} from '@/lib/proxy-pool-types';
import PoolOverview from './PoolOverview';
import ApiRelayTester from './ApiRelayTester';
import TenantsView from './TenantsView';
import PipelineConfigView from './PipelineConfigView';
import DeploymentView from './DeploymentView';
import LegalModal, { type LegalTab } from './LegalModal';
import ShimmeringGlobe from './ShimmeringGlobe';

type TabId = 'overview' | 'tester' | 'tenants' | 'config' | 'deployment';
type FontScale = 'sm' | 'md' | 'lg';

interface PaymentReturnInfo {
  status: string;
  provider?: string;
  ref?: string;
  sessionId?: string;
}

function normalizeDefaultApiBase(raw: string | undefined): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '/api/v1';
  if (trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

const DEFAULT_API_BASE = normalizeDefaultApiBase(process.env.NEXT_PUBLIC_API_BASE_URL);

const STORAGE_API_KEY = 'ipcraze_api_key';
const STORAGE_API_BASE = 'ipcraze_api_base';
const STORAGE_THEME = 'ipcraze_theme';
const STORAGE_FONT_SCALE = 'ipcraze_font_scale';

const FONT_SCALE_PX: Record<FontScale, string> = {
  sm: '14px',
  md: '16px',
  lg: '18px',
};

const FONT_SCALE_LABEL: Record<FontScale, string> = {
  sm: 'A-',
  md: 'A',
  lg: 'A+',
};

const NEXT_FONT_SCALE: Record<FontScale, FontScale> = {
  sm: 'md',
  md: 'lg',
  lg: 'sm',
};

export default function ControlPlaneShell() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(DEFAULT_API_BASE);
  const [apiKey, setApiKey] = useState<string>('');
  const [hydrated, setHydrated] = useState(false);

  const [snapshot, setSnapshot] = useState<PoolSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [replenishing, setReplenishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [darkMode, setDarkMode] = useState(true);
  const [fontScale, setFontScale] = useState<FontScale>('md');
  const [menuOpen, setMenuOpen] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('terms');

  const [initialReinstateToken, setInitialReinstateToken] = useState<string | null>(null);
  const [initialPaymentReturn, setInitialPaymentReturn] = useState<PaymentReturnInfo | null>(null);

  // Hydrate persisted client preferences & URL deep links (reinstatement / payment return)
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const savedKey = window.localStorage.getItem(STORAGE_API_KEY);
        if (savedKey) setApiKey(savedKey);

        const savedBase = window.localStorage.getItem(STORAGE_API_BASE);
        if (savedBase) setApiBaseUrl(savedBase);

        const savedTheme = window.localStorage.getItem(STORAGE_THEME);
        const prefersDark =
          savedTheme !== null
            ? savedTheme === 'dark'
            : window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
        setDarkMode(prefersDark);
        document.documentElement.classList.toggle('dark', prefersDark);

        const savedFont = window.localStorage.getItem(STORAGE_FONT_SCALE) as FontScale | null;
        if (savedFont === 'sm' || savedFont === 'md' || savedFont === 'lg') {
          setFontScale(savedFont);
          document.documentElement.style.fontSize = FONT_SCALE_PX[savedFont];
        }

        const params = new URLSearchParams(window.location.search);
        const reinstate = params.get('reinstate')?.trim();
        const paymentStatus = params.get('payment_status')?.trim();
        if (reinstate) {
          setInitialReinstateToken(reinstate);
          setActiveTab('tenants');
        } else if (paymentStatus) {
          setInitialPaymentReturn({
            status: paymentStatus,
            provider: params.get('provider')?.trim() || undefined,
            ref: params.get('ref')?.trim() || undefined,
            sessionId: params.get('session_id')?.trim() || undefined,
          });
          setActiveTab('tenants');
        }
      } catch {
        // Ignore storage errors in restricted environments
      } finally {
        setHydrated(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const applyFontScale = (next: FontScale) => {
    setFontScale(next);
    try {
      document.documentElement.style.fontSize = FONT_SCALE_PX[next];
      window.localStorage.setItem(STORAGE_FONT_SCALE, next);
    } catch {
      // Ignore
    }
  };

  const cycleFontScale = () => {
    applyFontScale(NEXT_FONT_SCALE[fontScale]);
  };

  const toggleTheme = () => {
    setDarkMode((prev) => {
      const next = !prev;
      try {
        document.documentElement.classList.toggle('dark', next);
        window.localStorage.setItem(STORAGE_THEME, next ? 'dark' : 'light');
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const selectTab = (tab: TabId) => {
    setActiveTab(tab);
    setMenuOpen(false);
  };

  const handleApiKeyChange = useCallback((nextKey: string) => {
    const trimmed = nextKey.trim();
    setApiKey(trimmed);
    try {
      if (trimmed) {
        window.localStorage.setItem(STORAGE_API_KEY, trimmed);
      } else {
        window.localStorage.removeItem(STORAGE_API_KEY);
      }
    } catch {
      // Ignore
    }
  }, []);

  const handleChangeApiBaseUrl = useCallback((nextUrl: string) => {
    const clean = nextUrl.trim().replace(/\/+$/, '') || DEFAULT_API_BASE;
    setApiBaseUrl(clean);
    try {
      if (clean === DEFAULT_API_BASE) {
        window.localStorage.removeItem(STORAGE_API_BASE);
      } else {
        window.localStorage.setItem(STORAGE_API_BASE, clean);
      }
    } catch {
      // Ignore
    }
  }, []);

  const handleConsumeInitialFlow = useCallback(() => {
    setInitialReinstateToken(null);
    setInitialPaymentReturn(null);
    try {
      if (window.location.search) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch {
      // Ignore
    }
  }, []);

  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');

  const authHeaders = useCallback(
    (includeJson = false): Record<string, string> => {
      const headers: Record<string, string> = {};
      if (includeJson) headers['Content-Type'] = 'application/json';
      if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
      return headers;
    },
    [apiKey]
  );

  const loadSnapshot = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch(`${normalizedBase}/pool`, {
          headers: authHeaders(false),
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => ({}))) as PoolSnapshot & { detail?: string };
        if (!res.ok) {
          throw new Error(data.detail || `HTTP ${res.status}`);
        }
        setSnapshot(data);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach IPcraze pool API');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [authHeaders, normalizedBase]
  );

  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadSnapshot(false);
      }
    });
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadSnapshot(true);
      }
    }, 15000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [hydrated, loadSnapshot]);

  const handleReplenish = useCallback(async () => {
    setReplenishing(true);
    try {
      const res = await fetch(`${normalizedBase}/pool/replenish`, {
        method: 'POST',
        headers: authHeaders(true),
      });
      const data = (await res.json().catch(() => ({}))) as { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `Replenish failed (HTTP ${res.status})`);
      }
      await loadSnapshot(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Replenish failed');
    } finally {
      setReplenishing(false);
    }
  }, [authHeaders, loadSnapshot, normalizedBase]);

  const handleProbeProxy = useCallback(
    async (proxyId: string) => {
      const res = await fetch(`${normalizedBase}/proxies/probe`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ proxy_id: proxyId }),
      });
      const data = (await res.json().catch(() => ({}))) as { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `Probe failed (HTTP ${res.status})`);
      }
      await loadSnapshot(true);
    },
    [authHeaders, loadSnapshot, normalizedBase]
  );

  const handleEvictProxy = useCallback(
    async (proxyId: string) => {
      const res = await fetch(`${normalizedBase}/proxies/evict`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ proxy_id: proxyId, reason: 'manual_evict' }),
      });
      const data = (await res.json().catch(() => ({}))) as { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `Evict failed (HTTP ${res.status})`);
      }
      await loadSnapshot(true);
    },
    [authHeaders, loadSnapshot, normalizedBase]
  );

  const handleImportProxies = useCallback(
    async (entries: string[], validateNow: boolean) => {
      const res = await fetch(`${normalizedBase}/proxies/import`, {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ entries, validate_now: validateNow }),
      });
      const data = (await res.json().catch(() => ({}))) as ImportProxiesResponse & {
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(data.detail || `Import failed (HTTP ${res.status})`);
      }
      await loadSnapshot(true);
      return { added: data.added, rejected: data.rejected };
    },
    [authHeaders, loadSnapshot, normalizedBase]
  );

  const handleSaveConfig = useCallback(
    async (patch: PoolConfigUpdate) => {
      const res = await fetch(`${normalizedBase}/pool/config`, {
        method: 'PATCH',
        headers: authHeaders(true),
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `Config update failed (HTTP ${res.status})`);
      }
      await loadSnapshot(true);
    },
    [authHeaders, loadSnapshot, normalizedBase]
  );

  const handleSwitchEchoMode = useCallback(
    async (mode: EchoMode) => {
      await handleSaveConfig({ echo_mode: mode });
    },
    [handleSaveConfig]
  );

  const handleReinjectSources = useCallback(async () => {
    const res = await fetch(`${normalizedBase}/pool/sources/reinject`, {
      method: 'POST',
      headers: authHeaders(true),
    });
    const data = (await res.json().catch(() => ({}))) as { detail?: string };
    if (!res.ok) {
      throw new Error(data.detail || `Reinject failed (HTTP ${res.status})`);
    }
    await loadSnapshot(true);
  }, [authHeaders, loadSnapshot, normalizedBase]);

  const handleTestAlert = useCallback(async (): Promise<AlertTestResponse> => {
    const res = await fetch(`${normalizedBase}/alerts/test`, {
      method: 'POST',
      headers: authHeaders(true),
    });
    const data = (await res.json().catch(() => ({}))) as AlertTestResponse & {
      detail?: string;
    };
    if (!res.ok) {
      throw new Error(data.detail || `Alert test failed (HTTP ${res.status})`);
    }
    return data;
  }, [authHeaders, normalizedBase]);

  const openLegal = (tab: LegalTab) => {
    setLegalTab(tab);
    setLegalOpen(true);
  };

  const config = snapshot?.config ?? null;
  const metrics = snapshot?.metrics ?? null;
  const viewerRole = snapshot?.viewer?.role ?? 'anonymous';

  const navItems: Array<{
    id: TabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: 'Pool Overview', icon: Activity },
    { id: 'tester', label: 'API Relay Tester', icon: Terminal },
    { id: 'tenants', label: 'Tenants & Keys', icon: Users },
    { id: 'config', label: 'Pipeline Config', icon: SlidersHorizontal },
    { id: 'deployment', label: 'Deployment', icon: Server },
  ];

  const activeNavItem = navItems.find((n) => n.id === activeTab) ?? navItems[0];

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-slate-50 text-slate-900 dark:bg-[#050b14] dark:text-slate-100">
      {/* Realistic Animated Shimmering Dotted Half-Globe Background */}
      <ShimmeringGlobe darkMode={darkMode} />

      {/* Top Header with Hamburger Menu & Font Resizing */}
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/65 backdrop-blur-lg dark:border-slate-800/70 dark:bg-[#050b14]/65">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:bg-slate-800 lg:hidden"
            >
              {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => selectTab('overview')}
              className="flex items-center gap-2.5 shrink-0"
              aria-label="IPcraze Home"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={darkMode ? '/ipcraze-logo-dark.svg' : '/ipcraze-logo.svg'}
                alt="IPcraze"
                className="h-7 sm:h-8 w-auto"
              />
            </button>

            <div className="hidden items-center gap-2 sm:flex">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-900">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {metrics?.healthy_count ?? 0} healthy
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:bg-slate-800/90 dark:text-slate-300">
                {viewerRole === 'admin'
                  ? 'Admin'
                  : viewerRole === 'tenant'
                    ? 'Tenant'
                    : 'Visitor'}
              </span>
            </div>
          </div>

          {/* Desktop Navigation (clean inline bar, no horizontal scroll) */}
          <nav
            className="hidden lg:flex items-center gap-1 rounded-xl border border-slate-200/80 bg-slate-100/70 p-1 dark:border-slate-800 dark:bg-slate-900/70"
            aria-label="Control Plane sections"
          >
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectTab(id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-[#f05e0c] shadow-xs dark:bg-slate-800 dark:text-orange-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Right Action Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleReplenish()}
              disabled={replenishing || metrics?.replenish_in_flight}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#f05e0c] px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#d94e04] disabled:opacity-60"
            >
              {replenishing || metrics?.replenish_in_flight ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span className="hidden xs:inline">
                {replenishing || metrics?.replenish_in_flight ? 'Validating' : 'Run'}
              </span>
            </button>

            {/* Font Size Resizer Button */}
            <button
              type="button"
              onClick={cycleFontScale}
              title={`Font size: ${fontScale.toUpperCase()} (click to resize)`}
              aria-label={`Resize font (current ${fontScale})`}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Type className="h-3.5 w-3.5 text-[#f05e0c]" />
              <span className="font-mono text-[11px]">{FONT_SCALE_LABEL[fontScale]}</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('tenants')}
              className={`hidden sm:inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                apiKey
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Manage API keys & tenant access"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{apiKey ? 'Key Active' : 'Unlock'}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {/* Desktop Hamburger Quick Drawer Toggle */}
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Toggle quick menu"
              className="hidden lg:inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Mobile current section breadcrumb bar (no horizontal scroll!) */}
        <div className="flex items-center justify-between border-t border-slate-200/70 px-4 py-1.5 text-xs dark:border-slate-800/70 lg:hidden">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200"
          >
            <activeNavItem.icon className="h-3.5 w-3.5 text-[#f05e0c]" />
            <span>{activeNavItem.label}</span>
          </button>
          <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
            {metrics?.healthy_count ?? 0} live proxies
          </span>
        </div>

        {/* Hamburger Menu Drawer */}
        {menuOpen && (
          <div className="border-t border-slate-200 bg-white/95 px-4 py-4 shadow-xl backdrop-blur-lg dark:border-slate-800 dark:bg-[#091222]/95">
            <div className="mx-auto max-w-7xl space-y-4">
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-5">
                {navItems.map(({ id, label, icon: Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => selectTab(id)}
                      className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#f05e0c] text-white shadow-xs'
                          : 'border border-slate-200/80 bg-slate-50/80 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Text Size:</span>
                  {(['sm', 'md', 'lg'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => applyFontScale(sz)}
                      className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${
                        fontScale === sz
                          ? 'bg-[#f05e0c] text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      {sz === 'sm' ? 'Small (A-)' : sz === 'md' ? 'Default (A)' : 'Large (A+)'}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => selectTab('tenants')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#f05e0c]" />
                    {apiKey ? 'View Active Key & API Link' : 'Unlock Admin / Get Key'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {activeTab === 'overview' && (
          <PoolOverview
            snapshot={snapshot}
            loading={loading}
            replenishing={replenishing}
            error={error}
            apiKey={apiKey}
            onApiKeyChange={handleApiKeyChange}
            onNavigateToTenants={() => selectTab('tenants')}
            onNavigateToTester={() => selectTab('tester')}
            onReplenish={handleReplenish}
            onProbeProxy={handleProbeProxy}
            onEvictProxy={handleEvictProxy}
            onImportProxies={handleImportProxies}
            onSwitchEchoMode={handleSwitchEchoMode}
            onRetryLoad={() => loadSnapshot(false)}
          />
        )}

        {activeTab === 'tester' && (
          <ApiRelayTester
            apiBaseUrl={apiBaseUrl}
            apiKey={apiKey}
            snapshot={snapshot}
            onNavigateToTenants={() => selectTab('tenants')}
            onAfterMutation={() => loadSnapshot(true)}
          />
        )}

        {activeTab === 'tenants' && (
          <TenantsView
            apiBaseUrl={apiBaseUrl}
            apiKey={apiKey}
            config={config}
            tenantMode={config?.tenant_mode ?? 'team'}
            inactiveTtlDays={config?.inactive_ttl_days ?? 90}
            autoEvictInactive={config?.auto_evict_inactive ?? true}
            tenantRpmLimit={config?.tenant_rpm_limit ?? 120}
            gatewayEnabled={config?.gateway_enabled ?? false}
            gatewayPort={config?.gateway_port ?? 8080}
            initialReinstateToken={initialReinstateToken}
            initialPaymentReturn={initialPaymentReturn}
            onConsumeInitialFlow={handleConsumeInitialFlow}
            onApiKeyChange={handleApiKeyChange}
            onSaveConfig={handleSaveConfig}
            onAfterMutation={() => loadSnapshot(true)}
          />
        )}

        {activeTab === 'config' && (
          <PipelineConfigView
            config={config}
            onSaveConfig={handleSaveConfig}
            onReinjectSources={handleReinjectSources}
            onTestAlert={handleTestAlert}
          />
        )}

        {activeTab === 'deployment' && (
          <DeploymentView
            apiBaseUrl={apiBaseUrl}
            onChangeApiBaseUrl={handleChangeApiBaseUrl}
            snapshot={snapshot}
          />
        )}
      </main>

      {/* Minimal Footer */}
      <footer className="relative z-10 border-t border-slate-200/70 bg-white/60 py-4 text-xs text-slate-600 backdrop-blur-md dark:border-slate-800/70 dark:bg-[#050b14]/60 dark:text-slate-400">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <span>&copy; {new Date().getFullYear()}</span>
            <span className="font-brand font-bold text-slate-800 dark:text-slate-200">
              IPcraze
            </span>
            <span>·</span>
            <span>Rotating Proxy Pool &amp; Control Plane</span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => openLegal('terms')}
              className="hover:text-slate-900 dark:hover:text-slate-100"
            >
              Terms
            </button>
            <button
              type="button"
              onClick={() => openLegal('privacy')}
              className="hover:text-slate-900 dark:hover:text-slate-100"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => openLegal('disclaimer')}
              className="hover:text-slate-900 dark:hover:text-slate-100"
            >
              Disclaimer
            </button>
            <a
              href="https://github.com/mikaelkraft/ipcraze"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium hover:text-slate-900 dark:hover:text-slate-100"
            >
              <Github className="h-3.5 w-3.5" />
              GitHub
            </a>
          </div>
        </div>
      </footer>

      <LegalModal
        open={legalOpen}
        initialTab={legalTab}
        onClose={() => setLegalOpen(false)}
      />
    </div>
  );
}
