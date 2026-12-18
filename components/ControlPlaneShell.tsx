'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  ArrowDown,
  BookOpen,
  Check,
  Clock,
  Compass,
  FileText,
  Github,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  MapPin,
  Menu,
  Moon,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
  Terminal,
  Type,
  Users,
  X,
} from './UiIcons';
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
import ApiDocsView from './ApiDocsView';
import LegalPageView from './LegalPageView';
import AdSlot from './AdSlot';
import ShimmeringGlobe, {
  PROXY_HUBS,
  type GlobeLocationSelection,
} from './ShimmeringGlobe';

type TabId =
  | 'overview'
  | 'tester'
  | 'tenants'
  | 'config'
  | 'docs'
  | 'terms'
  | 'privacy'
  | 'disclaimer';
type FontScale = 'sm' | 'md' | 'lg';

const TAB_TO_PATH: Record<TabId, string> = {
  overview: '/',
  tester: '/relay',
  tenants: '/tenants',
  config: '/config',
  docs: '/docs',
  terms: '/terms',
  privacy: '/privacy',
  disclaimer: '/disclaimer',
};

function pathnameToTab(pathname: string | null): TabId {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/';
  if (clean === '/relay') return 'tester';
  if (clean === '/tenants') return 'tenants';
  if (clean === '/config') return 'config';
  if (clean === '/docs') return 'docs';
  if (clean === '/terms') return 'terms';
  if (clean === '/privacy') return 'privacy';
  if (clean === '/disclaimer') return 'disclaimer';
  return 'overview';
}

const FEATURED_HUB_NAMES = ['New York', 'London', 'Lagos', 'Singapore', 'Tokyo'] as const;

const TAB_HERO_COPY: Record<
  TabId,
  { eyebrow: string; title: string; subtitle: string; cta: string }
> = {
  overview: {
    eyebrow: 'Global Rotating Proxy Control Plane',
    title: 'Live Proxy Pool',
    subtitle: 'Tap any glowing node on the globe to inspect regional hubs, then scroll to explore the pool.',
    cta: 'Scroll to Pool',
  },
  tester: {
    eyebrow: 'Interactive Relay Console',
    title: 'API Relay Tester',
    subtitle: 'Inspect global routing nodes above, then scroll down to execute live proxied HTTP relays.',
    cta: 'Open Tester',
  },
  tenants: {
    eyebrow: 'Access & API Key Management',
    title: 'Tenants & API Keys',
    subtitle: 'Spin the globe to explore edge coverage, then scroll down to unlock admin or manage keys.',
    cta: 'Manage Keys',
  },
  config: {
    eyebrow: 'Harvester & Verification Engine',
    title: 'Pipeline Configuration',
    subtitle: 'Configure automated proxy sourcing, validation thresholds, and webhook alerts below.',
    cta: 'Configure Pipeline',
  },
  docs: {
    eyebrow: 'Developer & AI Agent Integration',
    title: 'API Documentation',
    subtitle: 'Connect external apps and AI coding agents via IPCRAZE_API_BASE and IPCRAZE_API_KEY.',
    cta: 'Read API Docs',
  },
  terms: {
    eyebrow: 'Legal & Acceptable Use',
    title: 'Terms of Service',
    subtitle: 'Acceptable use policy, API key terms, and MIT open-source self-hosting rights.',
    cta: 'Read Terms',
  },
  privacy: {
    eyebrow: 'Data Protection & Transparency',
    title: 'Privacy & Cookies Policy',
    subtitle: 'Cryptographic credential hashing, zero payload logging, and advertising disclosure.',
    cta: 'Read Privacy',
  },
  disclaimer: {
    eyebrow: 'Security & Warranty Notice',
    title: 'Operator Disclaimer',
    subtitle: 'Public proxy transport disclosures and independent self-hosted operator responsibilities.',
    cta: 'Read Disclaimer',
  },
};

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

const STORAGE_REPLENISH_UNTIL_VISITOR = 'ipcraze_replenish_until_visitor';
const STORAGE_REPLENISH_UNTIL_ADMIN = 'ipcraze_replenish_until_admin';
const VISITOR_REPLENISH_COOLDOWN_MS = 2 * 60 * 60 * 1000;
const ADMIN_REPLENISH_COOLDOWN_MS = 5 * 60 * 1000;

function formatCompactCooldown(totalSec: number): string {
  const secs = Math.max(1, Math.ceil(totalSec));
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const remSecs = secs % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  if (mins > 0) {
    return remSecs > 0 ? `${mins}m ${remSecs}s` : `${mins}m`;
  }
  return `${remSecs}s`;
}

export default function ControlPlaneShell({
  children,
}: {
  children?: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const activeTab: TabId = pathnameToTab(pathname);

  const [apiBaseUrl, setApiBaseUrl] = useState<string>(DEFAULT_API_BASE);
  const [apiKey, setApiKey] = useState<string>('');
  const [hydrated, setHydrated] = useState(false);

  const [snapshot, setSnapshot] = useState<PoolSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [replenishing, setReplenishing] = useState(false);
  const [replenishUntil, setReplenishUntil] = useState<{ visitor: number; admin: number }>({
    visitor: 0,
    admin: 0,
  });
  const [cooldownNowMs, setCooldownNowMs] = useState<number>(() => Date.now());
  const [error, setError] = useState<string | null>(null);

  const [darkMode, setDarkMode] = useState(true);
  const [fontScale, setFontScale] = useState<FontScale>('md');
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedPageUrl, setCopiedPageUrl] = useState(false);
  const [selectedLocation, setSelectedLocation] = useState<GlobeLocationSelection | null>(null);
  const [focusHubName, setFocusHubName] = useState<string | null>(null);

  const [initialReinstateToken, setInitialReinstateToken] = useState<string | null>(null);
  const [initialPaymentReturn, setInitialPaymentReturn] = useState<PaymentReturnInfo | null>(null);

  // Always start every page visit & route transition cleanly at the top (Hero Globe)
  useEffect(() => {
    try {
      if ('scrollRestoration' in window.history) {
        window.history.scrollRestoration = 'manual';
      }
      if (!window.location.hash) {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
        const raf = window.requestAnimationFrame(() => {
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
        });
        return () => window.cancelAnimationFrame(raf);
      }
    } catch {
      // Ignore in restricted environments
    }
  }, [pathname]);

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

        const savedVisitorUntil = Number(
          window.localStorage.getItem(STORAGE_REPLENISH_UNTIL_VISITOR) || '0'
        );
        const savedAdminUntil = Number(
          window.localStorage.getItem(STORAGE_REPLENISH_UNTIL_ADMIN) || '0'
        );
        const now = Date.now();
        setReplenishUntil({
          visitor: Number.isFinite(savedVisitorUntil) && savedVisitorUntil > now ? savedVisitorUntil : 0,
          admin: Number.isFinite(savedAdminUntil) && savedAdminUntil > now ? savedAdminUntil : 0,
        });
        setCooldownNowMs(now);

        const params = new URLSearchParams(window.location.search);
        const reinstate = params.get('reinstate')?.trim();
        const paymentStatus = params.get('payment_status')?.trim();
        if (reinstate) {
          setInitialReinstateToken(reinstate);
          if (window.location.pathname !== '/tenants') {
            router.replace('/tenants');
          }
        } else if (paymentStatus) {
          const providerStatus = params.get('status')?.trim().toLowerCase();
          const effectiveStatus =
            providerStatus === 'cancelled' || providerStatus === 'failed'
              ? 'cancelled'
              : paymentStatus;
          setInitialPaymentReturn({
            status: effectiveStatus,
            provider: params.get('provider')?.trim() || undefined,
            ref:
              params.get('ref')?.trim() ||
              params.get('tx_ref')?.trim() ||
              undefined,
            sessionId:
              params.get('session_id')?.trim() ||
              params.get('token')?.trim() ||
              params.get('transaction_id')?.trim() ||
              undefined,
          });
          if (window.location.pathname !== '/tenants') {
            router.replace('/tenants');
          }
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
  }, [router]);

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

  const navigateToTab = useCallback(
    (tab: TabId) => {
      setMenuOpen(false);
      const targetPath = TAB_TO_PATH[tab];
      if (pathname !== targetPath) {
        router.push(targetPath);
      }
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        // Ignore
      }
    },
    [pathname, router]
  );

  const handleCopyPageLink = async () => {
    try {
      const origin = window.location.origin.replace(/\/+$/, '');
      const cleanPath = TAB_TO_PATH[activeTab];
      const fullUrl = cleanPath === '/' ? `${origin}/` : `${origin}${cleanPath}`;
      await navigator.clipboard.writeText(fullUrl);
      setCopiedPageUrl(true);
      window.setTimeout(() => setCopiedPageUrl(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const scrollToWorkspace = () => {
    const el = document.getElementById('control-plane-workspace');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSelectFeaturedHub = (hubName: string) => {
    const hub = PROXY_HUBS.find((h) => h.name === hubName);
    if (!hub) return;
    setFocusHubName(hub.name);
    setSelectedLocation({
      name: hub.name,
      country: hub.country,
      iso: hub.iso,
      role: hub.role,
      lat: hub.lat,
      lon: hub.lon,
      accent: hub.accent,
      isHub: true,
    });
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

  const handleLogout = useCallback(() => {
    handleApiKeyChange('');
    setMenuOpen(false);
  }, [handleApiKeyChange]);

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

  const isAdminViewer = snapshot?.viewer?.role === 'admin';
  const activeReplenishUntil = isAdminViewer ? replenishUntil.admin : replenishUntil.visitor;
  const replenishCooldownSec =
    activeReplenishUntil > cooldownNowMs
      ? Math.max(0, Math.ceil((activeReplenishUntil - cooldownNowMs) / 1000))
      : 0;

  useEffect(() => {
    if (activeReplenishUntil <= Date.now()) return;
    const tick = window.setInterval(() => {
      const now = Date.now();
      setCooldownNowMs(now);
      if (now >= activeReplenishUntil) {
        window.clearInterval(tick);
      }
    }, 1000);
    return () => window.clearInterval(tick);
  }, [activeReplenishUntil]);

  const persistReplenishCooldown = useCallback((bucket: 'admin' | 'visitor', untilMs: number) => {
    setReplenishUntil((prev) => ({ ...prev, [bucket]: untilMs }));
    setCooldownNowMs(Date.now());
    try {
      window.localStorage.setItem(
        bucket === 'admin' ? STORAGE_REPLENISH_UNTIL_ADMIN : STORAGE_REPLENISH_UNTIL_VISITOR,
        String(untilMs)
      );
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleReplenish = useCallback(async () => {
    const bucket: 'admin' | 'visitor' = isAdminViewer ? 'admin' : 'visitor';
    const currentUntil = bucket === 'admin' ? replenishUntil.admin : replenishUntil.visitor;
    const remainingSec = Math.ceil((currentUntil - Date.now()) / 1000);
    if (remainingSec > 0) {
      const waitLabel = formatCompactCooldown(remainingSec);
      setError(
        bucket === 'admin'
          ? `Admin manual run is limited to once every 5 minutes (pool refreshes automatically). Wait ${waitLabel} before running again.`
          : `The pool refreshes automatically. Manual runs are limited to once every 2 hours for visitors — wait ${waitLabel} before running again.`
      );
      return;
    }

    setReplenishing(true);
    setError(null);
    try {
      const res = await fetch(`${normalizedBase}/pool/replenish`, {
        method: 'POST',
        headers: authHeaders(true),
      });
      const data = (await res.json().catch(() => ({}))) as {
        detail?: string;
        role?: string;
        cooldown_sec?: number;
        retry_after_sec?: number;
        next_allowed_at?: string;
        in_flight?: boolean;
      };

      const resolvedBucket: 'admin' | 'visitor' =
        data.role === 'admin' || isAdminViewer ? 'admin' : 'visitor';
      const defaultWindowMs =
        resolvedBucket === 'admin' ? ADMIN_REPLENISH_COOLDOWN_MS : VISITOR_REPLENISH_COOLDOWN_MS;

      if (res.status === 429) {
        const parsedNext = data.next_allowed_at ? Date.parse(data.next_allowed_at) : NaN;
        const headerRetry = Number(res.headers.get('Retry-After') || '0');
        const retrySec =
          typeof data.retry_after_sec === 'number' && data.retry_after_sec > 0
            ? data.retry_after_sec
            : Number.isFinite(headerRetry) && headerRetry > 0
              ? headerRetry
              : Math.ceil(defaultWindowMs / 1000);
        const untilMs = Number.isFinite(parsedNext)
          ? parsedNext
          : Date.now() + retrySec * 1000;
        if (!data.in_flight) {
          persistReplenishCooldown(resolvedBucket, untilMs);
        }
        throw new Error(
          data.detail ||
            `Pool refreshes automatically. Please wait ${formatCompactCooldown(retrySec)} before running again.`
        );
      }

      if (!res.ok) {
        throw new Error(data.detail || `Replenish failed (HTTP ${res.status})`);
      }

      const parsedNext = data.next_allowed_at ? Date.parse(data.next_allowed_at) : NaN;
      const untilMs = Number.isFinite(parsedNext)
        ? parsedNext
        : Date.now() +
          (typeof data.cooldown_sec === 'number' && data.cooldown_sec > 0
            ? data.cooldown_sec * 1000
            : defaultWindowMs);
      persistReplenishCooldown(resolvedBucket, untilMs);

      await loadSnapshot(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Replenish failed');
    } finally {
      setReplenishing(false);
    }
  }, [
    authHeaders,
    isAdminViewer,
    loadSnapshot,
    normalizedBase,
    persistReplenishCooldown,
    replenishUntil.admin,
    replenishUntil.visitor,
  ]);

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

  const config = snapshot?.config ?? null;
  const metrics = snapshot?.metrics ?? null;
  const viewerRole = snapshot?.viewer?.role ?? 'anonymous';

  const navItems: Array<{
    id: TabId;
    href: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', href: '/', label: 'Pool Overview', icon: Activity },
    { id: 'tester', href: '/relay', label: 'API Relay Tester', icon: Terminal },
    { id: 'tenants', href: '/tenants', label: 'Tenants & Keys', icon: Users },
    { id: 'config', href: '/config', label: 'Pipeline Config', icon: SlidersHorizontal },
    { id: 'docs', href: '/docs', label: 'API Docs', icon: BookOpen },
  ];

  const legalNavMeta: Partial<
    Record<TabId, { label: string; icon: React.ComponentType<{ className?: string }> }>
  > = {
    terms: { label: 'Terms of Service', icon: FileText },
    privacy: { label: 'Privacy Policy', icon: Lock },
    disclaimer: { label: 'Disclaimer', icon: ShieldAlert },
  };
  const activeNavItem =
    navItems.find((n) => n.id === activeTab) ??
    legalNavMeta[activeTab] ??
    navItems[0];
  const heroCopy = TAB_HERO_COPY[activeTab];

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-slate-50 text-slate-900 dark:bg-[#050b14] dark:text-slate-100">
      {children}
      {/* Interactive Hero-to-Background Shimmering 3D Globe */}
      <ShimmeringGlobe
        darkMode={darkMode}
        selectedLocation={selectedLocation}
        onSelectLocation={setSelectedLocation}
        focusHubName={focusHubName}
      />

      {/* Top Header with Hamburger Menu & Font Resizing */}
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/55 backdrop-blur-lg dark:border-sky-400/15 dark:bg-[#050b14]/55">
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

            <Link
              href="/"
              onClick={() => setMenuOpen(false)}
              className="flex items-center gap-2.5 shrink-0"
              aria-label="IPcraze Home"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={darkMode ? '/ipcraze-logo-dark.svg?v=2' : '/ipcraze-logo.svg?v=2'}
                alt="IPcraze"
                className="h-7 sm:h-8 w-auto"
              />
            </Link>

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
            {navItems.map(({ id, href, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <Link
                  key={id}
                  href={href}
                  onClick={() => setMenuOpen(false)}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-[#f05e0c] shadow-xs dark:bg-slate-800 dark:text-orange-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </Link>
              );
            })}
          </nav>

          {/* Right Action Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleReplenish()}
              disabled={
                replenishing ||
                Boolean(metrics?.replenish_in_flight) ||
                replenishCooldownSec > 0
              }
              title={
                replenishCooldownSec > 0
                  ? isAdminViewer
                    ? `Pool refreshes automatically. Admin cooldown: ${formatCompactCooldown(replenishCooldownSec)} remaining.`
                    : `Pool refreshes automatically. Visitors can manually run once every 2 hours (${formatCompactCooldown(replenishCooldownSec)} remaining).`
                  : isAdminViewer
                    ? 'Trigger manual pool validation (auto-runs in background; 5m admin cooldown)'
                    : 'Trigger manual pool validation (auto-runs in background; 2h visitor cooldown)'
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#f05e0c] px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#d94e04] disabled:cursor-not-allowed disabled:opacity-65"
            >
              {replenishing || metrics?.replenish_in_flight ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : replenishCooldownSec > 0 ? (
                <Clock className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span className={replenishCooldownSec > 0 ? 'font-mono text-[11px]' : 'hidden xs:inline'}>
                {replenishing || metrics?.replenish_in_flight
                  ? 'Validating'
                  : replenishCooldownSec > 0
                    ? formatCompactCooldown(replenishCooldownSec)
                    : 'Run'}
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

            <Link
              href="/tenants"
              onClick={() => setMenuOpen(false)}
              className={`hidden sm:inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                apiKey
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Manage API keys & tenant access"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{apiKey ? (viewerRole === 'admin' ? 'Admin' : 'Key Active') : 'Unlock'}</span>
            </Link>

            {apiKey && (
              <button
                type="button"
                onClick={handleLogout}
                title="Log out and clear active API key from this browser"
                aria-label="Log out"
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-rose-200/80 bg-rose-50/80 px-2.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-950/80"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Logout</span>
              </button>
            )}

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
                {navItems.map(({ id, href, label, icon: Icon }) => {
                  const active = activeTab === id;
                  return (
                    <Link
                      key={id}
                      href={href}
                      onClick={() => setMenuOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#f05e0c] text-white shadow-xs'
                          : 'border border-slate-200/80 bg-slate-50/80 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{label}</span>
                    </Link>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3 dark:border-slate-800">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-700 dark:text-slate-300">Text Size:</span>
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

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyPageLink()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {copiedPageUrl ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5 text-[#f05e0c]" />
                    )}
                    {copiedPageUrl ? 'Page Link Copied' : `Copy ${TAB_TO_PATH[activeTab]} Link`}
                  </button>
                  <Link
                    href="/tenants"
                    onClick={() => setMenuOpen(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#f05e0c]" />
                    {apiKey ? 'View Active Key & API Link' : 'Unlock Admin / Get Key'}
                  </Link>
                  {apiKey && (
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-950/80"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Log Out
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Interactive Hero Stage (full-visibility globe on page visit; transitions to bg on scroll) */}
      <section
        aria-label="Interactive global relay map"
        className="relative z-10 mx-auto flex min-h-[68vh] w-full max-w-7xl cursor-grab select-none flex-col justify-between px-4 pb-6 pt-4 touch-pan-y active:cursor-grabbing sm:min-h-[76vh] sm:px-6 sm:pb-8"
      >
        {/* Top subtle interactive hint pill */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200/70 bg-white/45 px-3 py-1 text-[11px] font-medium text-slate-700 backdrop-blur-md dark:border-sky-400/20 dark:bg-[#070f1d]/45 dark:text-sky-200">
            <Compass className="h-3.5 w-3.5 text-[#f05e0c]" />
            <span>Tap any location or drag the globe · {PROXY_HUBS.length} global hubs</span>
          </div>

          {selectedLocation && (
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-orange-300/70 bg-white/75 px-3 py-1 text-xs font-medium text-slate-900 shadow-sm backdrop-blur-md dark:border-orange-400/40 dark:bg-[#070f1d]/75 dark:text-slate-100">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#f05e0c]" />
              <span className="font-semibold">
                {selectedLocation.name}
                {selectedLocation.isHub ? `, ${selectedLocation.country}` : ''}
              </span>
              <span className="hidden font-mono text-[11px] text-slate-700 dark:text-sky-300 sm:inline">
                ({Math.abs(selectedLocation.lat).toFixed(1)}°
                {selectedLocation.lat >= 0 ? 'N' : 'S'},{' '}
                {Math.abs(selectedLocation.lon).toFixed(1)}°
                {selectedLocation.lon >= 0 ? 'E' : 'W'})
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedLocation(null);
                  setFocusHubName(null);
                }}
                aria-label="Clear selected globe location"
                className="ml-0.5 rounded-full p-0.5 text-slate-600 dark:text-slate-300 transition-colors hover:bg-slate-200/70 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>

        {/* Bottom Hero HUD Strip (keeps center sphere completely unobstructed!) */}
        <div
          data-globe-block="true"
          className="pointer-events-auto mt-auto cursor-default select-text rounded-2xl border border-slate-200/70 bg-white/50 p-4 shadow-sm backdrop-blur-md dark:border-sky-400/20 dark:bg-[#070f1d]/45 sm:p-5"
        >
          <div className="flex flex-col gap-3.5 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-1">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#f05e0c]">
                {heroCopy.eyebrow}
              </p>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
                {heroCopy.title}
              </h1>
              <p className="max-w-2xl text-xs text-slate-600 dark:text-slate-300 sm:text-sm">
                {selectedLocation ? (
                  <>
                    Inspecting{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {selectedLocation.name}
                      {selectedLocation.isHub ? `, ${selectedLocation.country}` : ''}
                    </strong>{' '}
                    — {selectedLocation.role}.
                  </>
                ) : (
                  heroCopy.subtitle
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {FEATURED_HUB_NAMES.map((hubName) => {
                  const isFocused = selectedLocation?.name === hubName;
                  return (
                    <button
                      key={hubName}
                      type="button"
                      onClick={() => handleSelectFeaturedHub(hubName)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        isFocused
                          ? 'bg-[#f05e0c] text-white shadow-xs'
                          : 'border border-slate-200/80 bg-white/60 text-slate-700 hover:bg-white dark:border-sky-400/20 dark:bg-slate-900/50 dark:text-slate-200 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      {hubName}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => void handleCopyPageLink()}
                title={`Copy direct link to ${TAB_TO_PATH[activeTab]}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white/70 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-white dark:border-sky-400/20 dark:bg-slate-900/60 dark:text-slate-200 dark:hover:bg-slate-800/80"
              >
                {copiedPageUrl ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Link2 className="h-3.5 w-3.5 text-[#f05e0c]" />
                )}
                <span>{copiedPageUrl ? 'Copied' : 'Copy Link'}</span>
              </button>

              <button
                type="button"
                onClick={scrollToWorkspace}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 dark:bg-[#f05e0c] dark:hover:bg-[#d94e04]"
              >
                <span>{heroCopy.cta}</span>
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Workspace (overlays globe cleanly as user scrolls) */}
      <main
        id="control-plane-workspace"
        data-globe-block="true"
        className="relative z-10 mx-auto w-full max-w-7xl flex-1 scroll-mt-20 space-y-6 px-4 pb-10 pt-2 sm:px-6"
      >
        <AdSlot placement="top" config={config} viewerRole={viewerRole} />

        {activeTab === 'overview' && (
          <PoolOverview
            snapshot={snapshot}
            loading={loading}
            replenishing={replenishing}
            replenishCooldownSec={replenishCooldownSec}
            error={error}
            apiKey={apiKey}
            onApiKeyChange={handleApiKeyChange}
            onNavigateToTenants={() => navigateToTab('tenants')}
            onNavigateToTester={() => navigateToTab('tester')}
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
            onNavigateToTenants={() => navigateToTab('tenants')}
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

        {activeTab === 'docs' && (
          <ApiDocsView
            apiBaseUrl={apiBaseUrl}
            onChangeApiBaseUrl={handleChangeApiBaseUrl}
            onNavigateToTenants={() => navigateToTab('tenants')}
            snapshot={snapshot}
          />
        )}

        {(activeTab === 'terms' || activeTab === 'privacy' || activeTab === 'disclaimer') && (
          <LegalPageView kind={activeTab} />
        )}

        <AdSlot placement="bottom" config={config} viewerRole={viewerRole} />
      </main>

      {/* Minimal Footer with Real Page Links (balanced across all font scales) */}
      <footer className="relative z-10 border-t border-slate-200/70 bg-white/50 py-4 text-xs text-slate-600 backdrop-blur-md dark:border-sky-400/15 dark:bg-[#050b14]/50 dark:text-slate-300">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 min-w-0">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-brand font-bold text-slate-800 hover:text-[#f05e0c] dark:text-slate-200 dark:hover:text-orange-400 transition-colors"
              aria-label="IPcraze Home"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/favicon.svg?v=2"
                alt=""
                aria-hidden="true"
                className="h-5 w-5 shrink-0 rounded-md shadow-xs"
              />
              <span>IPcraze</span>
            </Link>
            <span className="shrink-0 whitespace-nowrap">&copy;&nbsp;{new Date().getFullYear()}</span>
            <span aria-hidden="true" className="hidden sm:inline shrink-0 text-slate-400">
              ·
            </span>
            <span className="min-w-0 leading-snug text-slate-700 dark:text-slate-300">
              Rotating Proxy Pool &amp; Control Plane
            </span>
          </div>
          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center gap-x-4 gap-y-2 shrink-0"
          >
            <Link
              href="/docs"
              aria-current={activeTab === 'docs' ? 'page' : undefined}
              className={`whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-slate-100 ${
                activeTab === 'docs' ? 'font-semibold text-[#f05e0c] dark:text-orange-400' : ''
              }`}
            >
              API Docs
            </Link>
            <Link
              href="/terms"
              aria-current={activeTab === 'terms' ? 'page' : undefined}
              className={`whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-slate-100 ${
                activeTab === 'terms' ? 'font-semibold text-[#f05e0c] dark:text-orange-400' : ''
              }`}
            >
              Terms
            </Link>
            <Link
              href="/privacy"
              aria-current={activeTab === 'privacy' ? 'page' : undefined}
              className={`whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-slate-100 ${
                activeTab === 'privacy' ? 'font-semibold text-[#f05e0c] dark:text-orange-400' : ''
              }`}
            >
              Privacy
            </Link>
            <Link
              href="/disclaimer"
              aria-current={activeTab === 'disclaimer' ? 'page' : undefined}
              className={`whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-slate-100 ${
                activeTab === 'disclaimer' ? 'font-semibold text-[#f05e0c] dark:text-orange-400' : ''
              }`}
            >
              Disclaimer
            </Link>
            <a
              href="https://github.com/mikaelkraft/ipcraze"
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-medium hover:text-slate-900 dark:hover:text-slate-100"
            >
              <Github className="h-3.5 w-3.5 shrink-0" />
              GitHub
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
