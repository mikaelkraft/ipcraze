'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  CloudDownload,
  CloudUpload,
  Copy,
  CreditCard,
  Database,
  Download,
  Mail,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Table2,
  Upload,
} from './UiIcons';
import type {
  AdsProvider,
  CsvLedgerRow,
  PaymentProvider,
  PendingEmailItem,
  PoolConfigUpdate,
  PoolConfigView,
} from '@/lib/proxy-pool-types';

interface WorkspaceAdminPanelProps {
  apiBaseUrl: string;
  apiKey: string;
  config: PoolConfigView | null;
  onSaveConfig: (patch: PoolConfigUpdate) => Promise<void>;
  onAfterMutation: () => Promise<void>;
}

interface NeonStatusResponse {
  neon: {
    configured: boolean;
    connected: boolean;
    host: string | null;
    last_synced_at: string | null;
    last_loaded_at: string | null;
    last_error: string | null;
  };
  keep_awake: {
    enabled: boolean;
    target_url: string | null;
    interval_sec: number;
    last_ping_at: string | null;
    last_status: number | null;
    last_error: string | null;
    ping_count: number;
  };
  resend_configured: boolean;
}

const PROVIDER_META: Array<{
  id: PaymentProvider;
  label: string;
  apiBadge: string;
  envHint: string;
}> = [
  {
    id: 'stripe',
    label: 'Stripe',
    apiBadge: 'Checkout Sessions REST',
    envHint: 'STRIPE_SECRET_KEY',
  },
  {
    id: 'paypal',
    label: 'PayPal',
    apiBadge: 'Orders v2 REST',
    envHint: 'PAYPAL_CLIENT_ID / SECRET',
  },
  {
    id: 'flutterwave',
    label: 'Flutterwave',
    apiBadge: 'v4 OAuth 2.0 + AES-GCM',
    envHint: 'FLUTTERWAVE_CLIENT_ID / SECRET / ENCRYPTION_KEY',
  },
];

export default function WorkspaceAdminPanel({
  apiBaseUrl,
  apiKey,
  config,
  onSaveConfig,
  onAfterMutation,
}: WorkspaceAdminPanelProps) {
  // Billing config draft state
  const [chargeDraft, setChargeDraft] = useState<boolean | null>(null);
  const [monthlyDraft, setMonthlyDraft] = useState<string | null>(null);
  const [yearlyDraft, setYearlyDraft] = useState<string | null>(null);
  const [currencyDraft, setCurrencyDraft] = useState<string | null>(null);
  const [graceDraft, setGraceDraft] = useState<number | null>(null);
  const [providersDraft, setProvidersDraft] = useState<PaymentProvider[] | null>(null);
  const [savingBilling, setSavingBilling] = useState(false);
  const [billingFeedback, setBillingFeedback] = useState<string | null>(null);

  // Ads & Sponsorships draft state
  const [adsEnabledDraft, setAdsEnabledDraft] = useState<boolean | null>(null);
  const [adsProviderDraft, setAdsProviderDraft] = useState<AdsProvider | null>(null);
  const [adsHidePaidDraft, setAdsHidePaidDraft] = useState<boolean | null>(null);
  const [adsenseClientDraft, setAdsenseClientDraft] = useState<string | null>(null);
  const [adsenseSlotTopDraft, setAdsenseSlotTopDraft] = useState<string | null>(null);
  const [adsenseSlotBottomDraft, setAdsenseSlotBottomDraft] = useState<string | null>(null);
  const [customAdBadgeDraft, setCustomAdBadgeDraft] = useState<string | null>(null);
  const [customAdTitleDraft, setCustomAdTitleDraft] = useState<string | null>(null);
  const [customAdDescDraft, setCustomAdDescDraft] = useState<string | null>(null);
  const [customAdCtaDraft, setCustomAdCtaDraft] = useState<string | null>(null);
  const [customAdUrlDraft, setCustomAdUrlDraft] = useState<string | null>(null);
  const [customAdImageDraft, setCustomAdImageDraft] = useState<string | null>(null);
  const [savingAds, setSavingAds] = useState(false);
  const [adsFeedback, setAdsFeedback] = useState<string | null>(null);

  // Neon Postgres + Keep-Awake state
  const [neonStatus, setNeonStatus] = useState<NeonStatusResponse | null>(null);
  const [loadingNeon, setLoadingNeon] = useState(false);
  const [syncingNeon, setSyncingNeon] = useState<'sync' | 'reload' | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [workspaceSuccess, setWorkspaceSuccess] = useState<string | null>(null);

  // CSV Ledger & Admin Email Outbox state
  const [csvQuery, setCsvQuery] = useState('');
  const [csvRows, setCsvRows] = useState<CsvLedgerRow[]>([]);
  const [csvTotal, setCsvTotal] = useState(0);
  const [pendingEmails, setPendingEmails] = useState<PendingEmailItem[]>([]);
  const [loadingCsv, setLoadingCsv] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [sendingEmailId, setSendingEmailId] = useState<string | null>(null);
  const [copiedEmailId, setCopiedEmailId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');

  const effectiveCharge = chargeDraft ?? config?.charge_for_team_mode ?? false;
  const effectiveMonthly =
    monthlyDraft ?? (config ? config.team_price_monthly.toFixed(2) : '2.00');
  const effectiveYearly =
    yearlyDraft ?? (config ? config.team_price_yearly.toFixed(2) : '20.00');
  const effectiveCurrency = currencyDraft ?? config?.team_currency ?? 'USD';
  const effectiveGrace = graceDraft ?? config?.plan_grace_days ?? 3;
  const effectiveProviders =
    providersDraft ?? config?.enabled_payment_providers ?? ['stripe', 'paypal', 'flutterwave'];

  const fetchNeonStatus = useCallback(async () => {
    if (!apiKey.trim()) return;
    setLoadingNeon(true);
    try {
      const res = await fetch(`${normalizedBase}/workspace/neon`, {
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          'X-IPcraze-Admin-Key': apiKey.trim(),
        },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as NeonStatusResponse;
      setNeonStatus(data);
    } catch {
      // External FastAPI runtime may not implement /workspace/neon
    } finally {
      setLoadingNeon(false);
    }
  }, [apiKey, normalizedBase]);

  const fetchCsvLedger = useCallback(
    async (query = '') => {
      if (!apiKey.trim()) return;
      setLoadingCsv(true);
      try {
        const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
        const res = await fetch(`${normalizedBase}/tenants/csv${qs}`, {
          headers: { Authorization: `Bearer ${apiKey.trim()}` },
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          rows?: CsvLedgerRow[];
          total?: number;
          pending_emails?: PendingEmailItem[];
        };
        setCsvRows(data.rows ?? []);
        setCsvTotal(data.total ?? 0);
        setPendingEmails(data.pending_emails ?? []);
      } catch {
        // Ignore transient ledger fetch errors
      } finally {
        setLoadingCsv(false);
      }
    },
    [apiKey, normalizedBase]
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      void fetchNeonStatus();
      void fetchCsvLedger(csvQuery);
    });
    return () => {
      active = false;
    };
  }, [fetchNeonStatus, fetchCsvLedger, csvQuery]);

  const toggleProvider = (provider: PaymentProvider) => {
    const next = effectiveProviders.includes(provider)
      ? effectiveProviders.filter((p) => p !== provider)
      : [...effectiveProviders, provider];
    setProvidersDraft(next);
  };

  const handleSaveBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBilling(true);
    setBillingFeedback(null);
    try {
      await onSaveConfig({
        charge_for_team_mode: effectiveCharge,
        team_price_monthly: Math.max(0.5, Number(effectiveMonthly) || 2.0),
        team_price_yearly: Math.max(1.0, Number(effectiveYearly) || 20.0),
        team_currency: effectiveCurrency.trim().toUpperCase().slice(0, 3) || 'USD',
        plan_grace_days: Math.min(30, Math.max(0, Math.round(Number(effectiveGrace) || 0))),
        enabled_payment_providers: effectiveProviders,
      });
      setChargeDraft(null);
      setMonthlyDraft(null);
      setYearlyDraft(null);
      setCurrencyDraft(null);
      setGraceDraft(null);
      setProvidersDraft(null);
      setBillingFeedback('Billing & monetization settings saved and synced to Neon.');
      await fetchNeonStatus();
    } catch (err) {
      setBillingFeedback(
        err instanceof Error ? err.message : 'Unable to save billing settings.'
      );
    } finally {
      setSavingBilling(false);
    }
  };

  const handleNeonAction = async (action: 'sync' | 'reload') => {
    setSyncingNeon(action);
    setWorkspaceError(null);
    setWorkspaceSuccess(null);
    try {
      const res = await fetch(`${normalizedBase}/workspace/neon`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`,
          'X-IPcraze-Admin-Key': apiKey.trim(),
        },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        detail?: string;
        tenants?: number;
        proxies?: number;
        synced_at?: string;
      };
      if (!res.ok) {
        throw new Error(data.detail || `Neon ${action} failed (HTTP ${res.status})`);
      }
      if (action === 'sync') {
        setWorkspaceSuccess('State pushed to Neon PostgreSQL successfully.');
      } else {
        setWorkspaceSuccess(
          `Reloaded from Neon PostgreSQL (${data.tenants ?? 0} tenants, ${data.proxies ?? 0} proxies).`
        );
      }
      await fetchNeonStatus();
      await fetchCsvLedger(csvQuery);
      await onAfterMutation();
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : `Neon ${action} failed`);
    } finally {
      setSyncingNeon(null);
    }
  };

  const handleDownloadCsv = async () => {
    setWorkspaceError(null);
    try {
      const res = await fetch(`${normalizedBase}/tenants/csv?download=1`, {
        headers: { Authorization: `Bearer ${apiKey.trim()}` },
      });
      if (!res.ok) {
        throw new Error(`CSV download failed (HTTP ${res.status})`);
      }
      const csv = await res.text();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ipcraze-users.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Unable to download CSV');
    }
  };

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingCsv(true);
    setWorkspaceError(null);
    setWorkspaceSuccess(null);
    try {
      const csvText = await file.text();
      const res = await fetch(`${normalizedBase}/tenants/csv`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({ csv_text: csvText }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        detail?: string;
        restored?: number;
        skipped?: number;
        keys_preserved?: number;
      };
      if (!res.ok) {
        throw new Error(data.detail || `CSV restore failed (HTTP ${res.status})`);
      }
      setWorkspaceSuccess(
        `Imported CSV: ${data.restored ?? 0} restored (${data.keys_preserved ?? 0} key hashes preserved, ${data.skipped ?? 0} skipped).`
      );
      await fetchCsvLedger(csvQuery);
      await fetchNeonStatus();
      await onAfterMutation();
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'CSV upload failed');
    } finally {
      setUploadingCsv(false);
    }
  };

  const handleSendEmail = async (item: PendingEmailItem, markSentOnly = false) => {
    setSendingEmailId(item.id);
    setWorkspaceError(null);
    setWorkspaceSuccess(null);
    try {
      const res = await fetch(`${normalizedBase}/workspace/email-send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`,
          'X-IPcraze-Admin-Key': apiKey.trim(),
        },
        body: JSON.stringify({
          email_id: item.id,
          mark_sent_only: markSentOnly,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `Email dispatch failed (HTTP ${res.status})`);
      }
      setWorkspaceSuccess(
        markSentOnly
          ? `Marked email to ${item.to_email} as sent.`
          : `Sent email to ${item.to_email} via Resend.`
      );
      await fetchCsvLedger(csvQuery);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Email action failed');
    } finally {
      setSendingEmailId(null);
    }
  };

  const handleCopyEmail = async (item: PendingEmailItem) => {
    try {
      const content = `To: ${item.to_email}\nSubject: ${item.subject}\n\n${item.body_text}`;
      await navigator.clipboard.writeText(content);
      setCopiedEmailId(item.id);
      setTimeout(() => setCopiedEmailId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const neon = neonStatus?.neon;
  const keepAwake = neonStatus?.keep_awake;

  return (
    <div className="space-y-6">
      {/* Paid Team Mode Billing Controls */}
      <form
        onSubmit={handleSaveBilling}
        className="rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-orange-500" />
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Paid Team Mode & Checkout Providers
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Optionally require paid Stripe, PayPal, or Flutterwave subscriptions before minting
              Team API keys.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
            <input
              type="checkbox"
              checked={effectiveCharge}
              onChange={(e) => setChargeDraft(e.target.checked)}
              className="h-4 w-4 accent-orange-500"
            />
            Charge for Team Mode
          </label>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Monthly Price
            </label>
            <input
              type="number"
              step="0.01"
              min="0.50"
              value={effectiveMonthly}
              onChange={(e) => setMonthlyDraft(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Yearly Price
            </label>
            <input
              type="number"
              step="0.01"
              min="1.00"
              value={effectiveYearly}
              onChange={(e) => setYearlyDraft(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Currency (ISO-3)
            </label>
            <input
              type="text"
              maxLength={3}
              value={effectiveCurrency}
              onChange={(e) => setCurrencyDraft(e.target.value.toUpperCase())}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs uppercase text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Grace Period (Days)
            </label>
            <input
              type="number"
              min="0"
              max="30"
              value={effectiveGrace}
              onChange={(e) => setGraceDraft(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {PROVIDER_META.map((provider) => {
            const enabled = effectiveProviders.includes(provider.id);
            const configured = config?.provider_status?.[provider.id] ?? false;
            return (
              <button
                key={provider.id}
                type="button"
                onClick={() => toggleProvider(provider.id)}
                className={`flex flex-col items-start rounded-xl border p-3 text-left transition-colors ${
                  enabled
                    ? 'border-orange-400 bg-orange-50/40 dark:border-orange-500/70 dark:bg-orange-950/20'
                    : 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/40'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {provider.label}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      configured
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {configured ? 'Env Ready' : 'Not Set'}
                  </span>
                </div>
                <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {provider.apiBadge}
                </span>
                <span className="mt-0.5 font-mono text-[10px] text-slate-400">
                  {provider.envHint}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {billingFeedback ? (
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              {billingFeedback}
            </span>
          ) : (
            <span className="text-xs text-slate-400">
              Changes persist automatically to Neon PostgreSQL when DATABASE_URL is set.
            </span>
          )}
          <button
            type="submit"
            disabled={savingBilling}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-orange-500 dark:hover:bg-orange-400"
          >
            {savingBilling && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
            Save Billing Settings
          </button>
        </div>
      </form>

      {/* Neon PostgreSQL Persistence & Keep-Awake Panel */}
      <div className="rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-emerald-500" />
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Neon PostgreSQL Persistence & Render Keep-Awake
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              All tenant API key hashes, billing plans, config, and encrypted passcode vaults sync
              automatically to Neon Postgres—zero manual backups required on Render Free.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchNeonStatus()}
            disabled={loadingNeon}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingNeon ? 'animate-spin' : ''}`} />
            Refresh Status
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Neon Database
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  neon?.connected
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                    : neon?.configured
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                      : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {neon?.connected
                  ? 'Connected'
                  : neon?.configured
                    ? 'Configured (Standby)'
                    : 'Local Fallback (.data)'}
              </span>
            </div>
            <p className="mt-1.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {neon?.host ? `Host: ${neon.host}` : 'Set DATABASE_URL in Render to enable Neon'}
            </p>
            {neon?.last_synced_at && (
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Last sync: {new Date(neon.last_synced_at).toLocaleString()}
              </p>
            )}
            {neon?.last_error && (
              <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{neon.last_error}</p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Clock className="h-3.5 w-3.5 text-orange-500" />
                Render Keep-Awake Heartbeat
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  keepAwake?.enabled
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                    : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {keepAwake?.enabled ? `Active (${keepAwake.interval_sec}s)` : 'Local / Off'}
              </span>
            </div>
            <p className="mt-1.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {keepAwake?.target_url
                ? `Target: ${keepAwake.target_url}`
                : 'Auto-activates on Render via RENDER_EXTERNAL_URL + external cron (/api/v1/cron)'}
            </p>
            {keepAwake?.last_ping_at && (
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Pings: {keepAwake.ping_count} · Last HTTP {keepAwake.last_status ?? 'err'} at{' '}
                {new Date(keepAwake.last_ping_at).toLocaleTimeString()}
              </p>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleNeonAction('sync')}
            disabled={syncingNeon !== null}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60"
          >
            {syncingNeon === 'sync' ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CloudUpload className="h-3.5 w-3.5" />
            )}
            Sync to Neon Now
          </button>

          <button
            type="button"
            onClick={() => void handleNeonAction('reload')}
            disabled={syncingNeon !== null}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            {syncingNeon === 'reload' ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CloudDownload className="h-3.5 w-3.5" />
            )}
            Reload from Neon
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadCsv()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV Backup
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => void handleUploadCsv(e)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            {uploadingCsv ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            Import CSV Backup
          </button>
        </div>

        {workspaceError && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {workspaceError}
          </div>
        )}
        {workspaceSuccess && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>{workspaceSuccess}</span>
          </div>
        )}
      </div>

      {/* Searchable CSV Users Ledger */}
      <div className="rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Table2 className="h-4 w-4 text-orange-500" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tenant Ledger ({csvTotal})
            </h3>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={csvQuery}
              onChange={(e) => setCsvQuery(e.target.value)}
              placeholder="Filter user_id, email, provider..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        {loadingCsv ? (
          <p className="mt-4 text-xs text-slate-500">Loading ledger...</p>
        ) : csvRows.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            No matching tenant records yet.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="pb-2 pr-3">User ID</th>
                  <th className="pb-2 pr-3">Email</th>
                  <th className="pb-2 pr-3">Plan</th>
                  <th className="pb-2 pr-3">Billing</th>
                  <th className="pb-2 pr-3">Provider</th>
                  <th className="pb-2">Key Prefix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {csvRows.map((row) => (
                  <tr key={row.user_id} className="text-slate-700 dark:text-slate-300">
                    <td className="py-2 pr-3 font-mono font-semibold">{row.user_id}</td>
                    <td className="py-2 pr-3">{row.email || '—'}</td>
                    <td className="py-2 pr-3 capitalize">{row.plan_interval}</td>
                    <td className="py-2 pr-3 capitalize">{row.billing_status}</td>
                    <td className="py-2 pr-3 capitalize">{row.payment_provider}</td>
                    <td className="py-2 font-mono">{row.key_prefix}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin Email Outbox (Resend API or Manual Copy) */}
      <div className="rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-sky-500" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Admin Email Outbox ({pendingEmails.filter((e) => e.status === 'pending').length}{' '}
              pending)
            </h3>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {neonStatus?.resend_configured
              ? 'Resend API Ready'
              : 'Manual Copy (or set RESEND_API_KEY)'}
          </span>
        </div>

        {pendingEmails.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            No recovery or welcome emails queued.
          </p>
        ) : (
          <div className="mt-4 space-y-2.5">
            {pendingEmails.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.subject}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        item.status === 'sent'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    To: {item.to_email} · User: {item.user_id}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyEmail(item)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {copiedEmailId === item.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy
                  </button>
                  {item.status === 'pending' && neonStatus?.resend_configured && (
                    <button
                      type="button"
                      disabled={sendingEmailId === item.id}
                      onClick={() => void handleSendEmail(item, false)}
                      className="inline-flex items-center gap-1 rounded-lg bg-orange-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send
                    </button>
                  )}
                  {item.status === 'pending' && (
                    <button
                      type="button"
                      disabled={sendingEmailId === item.id}
                      onClick={() => void handleSendEmail(item, true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Mark Sent
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5. Advertising & Sponsorships */}
      <div className="rounded-2xl border border-slate-200/75 bg-white/55 p-5 shadow-xs backdrop-blur-md dark:border-sky-400/15 dark:bg-[#070f1d]/45 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#f05e0c]" />
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Advertising &amp; Sponsorships
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Monetize free visitor traffic with Google AdSense or a direct sponsor banner, and automatically hide ads for paid Team Mode tenants.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={adsEnabledDraft ?? config?.ads_enabled ?? false}
              onChange={(e) => setAdsEnabledDraft(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-[#f05e0c]"
            />
            Enable Ads
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">Ad Provider</span>
            <select
              value={adsProviderDraft ?? config?.ads_provider ?? 'none'}
              onChange={(e) => setAdsProviderDraft(e.target.value as AdsProvider)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
            >
              <option value="none">None (Disabled)</option>
              <option value="adsense">Google AdSense</option>
              <option value="custom">Direct Sponsor / Partner Banner</option>
            </select>
          </label>

          <label className="flex items-center gap-2 pt-5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={adsHidePaidDraft ?? config?.ads_hide_for_paid_tenants ?? true}
              onChange={(e) => setAdsHidePaidDraft(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-[#f05e0c]"
            />
            Hide ads for logged-in Tenants &amp; Admin
          </label>
        </div>

        {(adsProviderDraft ?? config?.ads_provider ?? 'none') === 'adsense' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                AdSense Publisher ID
              </span>
              <input
                type="text"
                value={adsenseClientDraft ?? config?.adsense_client ?? ''}
                onChange={(e) => setAdsenseClientDraft(e.target.value)}
                placeholder="ca-pub-1234567890123456"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Top Slot ID</span>
              <input
                type="text"
                value={adsenseSlotTopDraft ?? config?.adsense_slot_top ?? ''}
                onChange={(e) => setAdsenseSlotTopDraft(e.target.value)}
                placeholder="1234567890"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Bottom Slot ID</span>
              <input
                type="text"
                value={adsenseSlotBottomDraft ?? config?.adsense_slot_bottom ?? ''}
                onChange={(e) => setAdsenseSlotBottomDraft(e.target.value)}
                placeholder="0987654321"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
          </div>
        )}

        {(adsProviderDraft ?? config?.ads_provider ?? 'none') === 'custom' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Badge Label</span>
              <input
                type="text"
                maxLength={24}
                value={customAdBadgeDraft ?? config?.custom_ad_badge ?? 'Sponsored'}
                onChange={(e) => setCustomAdBadgeDraft(e.target.value)}
                placeholder="Sponsored"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Headline Title</span>
              <input
                type="text"
                maxLength={90}
                value={customAdTitleDraft ?? config?.custom_ad_title ?? ''}
                onChange={(e) => setCustomAdTitleDraft(e.target.value)}
                placeholder="Fast Cloud Infrastructure for Developers"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">Description</span>
              <input
                type="text"
                maxLength={200}
                value={customAdDescDraft ?? config?.custom_ad_description ?? ''}
                onChange={(e) => setCustomAdDescDraft(e.target.value)}
                placeholder="Short one-line pitch shown inside the frosted sponsor banner..."
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Destination URL (https://)
              </span>
              <input
                type="url"
                value={customAdUrlDraft ?? config?.custom_ad_url ?? ''}
                onChange={(e) => setCustomAdUrlDraft(e.target.value)}
                placeholder="https://partner.example.com"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">CTA Button Text</span>
              <input
                type="text"
                maxLength={32}
                value={customAdCtaDraft ?? config?.custom_ad_cta ?? 'Learn More'}
                onChange={(e) => setCustomAdCtaDraft(e.target.value)}
                placeholder="Learn More"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Optional Sponsor Logo / Image URL (https://)
              </span>
              <input
                type="url"
                value={customAdImageDraft ?? config?.custom_ad_image_url ?? ''}
                onChange={(e) => setCustomAdImageDraft(e.target.value)}
                placeholder="https://partner.example.com/logo.png"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {adsFeedback ? (
            <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              {adsFeedback}
            </span>
          ) : (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Persists live to Neon Postgres — no redeploy needed.
            </span>
          )}
          <button
            type="button"
            disabled={savingAds}
            onClick={async () => {
              setSavingAds(true);
              setAdsFeedback(null);
              try {
                await onSaveConfig({
                  ads_enabled: adsEnabledDraft ?? config?.ads_enabled ?? false,
                  ads_provider: adsProviderDraft ?? config?.ads_provider ?? 'none',
                  ads_hide_for_paid_tenants:
                    adsHidePaidDraft ?? config?.ads_hide_for_paid_tenants ?? true,
                  adsense_client: adsenseClientDraft ?? config?.adsense_client ?? '',
                  adsense_slot_top: adsenseSlotTopDraft ?? config?.adsense_slot_top ?? '',
                  adsense_slot_bottom: adsenseSlotBottomDraft ?? config?.adsense_slot_bottom ?? '',
                  custom_ad_badge: customAdBadgeDraft ?? config?.custom_ad_badge ?? 'Sponsored',
                  custom_ad_title: customAdTitleDraft ?? config?.custom_ad_title ?? '',
                  custom_ad_description: customAdDescDraft ?? config?.custom_ad_description ?? '',
                  custom_ad_cta: customAdCtaDraft ?? config?.custom_ad_cta ?? 'Learn More',
                  custom_ad_url: customAdUrlDraft ?? config?.custom_ad_url ?? '',
                  custom_ad_image_url: customAdImageDraft ?? config?.custom_ad_image_url ?? '',
                });
                setAdsFeedback('Ad & sponsorship settings saved.');
                await onAfterMutation();
              } catch (err) {
                setAdsFeedback(err instanceof Error ? err.message : 'Failed to save ad settings');
              } finally {
                setSavingAds(false);
              }
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#f05e0c] px-4 text-xs font-semibold text-white hover:bg-[#d94e04] disabled:opacity-60"
          >
            {savingAds ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            Save Ad Settings
          </button>
        </div>
      </div>
    </div>
  );
}
