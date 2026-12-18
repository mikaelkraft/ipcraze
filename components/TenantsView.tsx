'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Github,
  KeyRound,
  LifeBuoy,
  Lock,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from './UiIcons';
import type {
  CheckoutSessionResponse,
  PaymentProvider,
  PoolConfigUpdate,
  PoolConfigView,
  TenantCreateResponse,
  TenantMode,
  TenantPruneResponse,
  TenantRecord,
} from '@/lib/proxy-pool-types';
import ReinstatementModal from './ReinstatementModal';
import WorkspaceAdminPanel from './WorkspaceAdminPanel';
import ExternalApiPlugCard from './ExternalApiPlugCard';
import ApiKeysManagerCard from './ApiKeysManagerCard';

interface PaymentReturnInfo {
  status: string;
  provider?: string;
  ref?: string;
  sessionId?: string;
}

interface TenantsViewProps {
  apiBaseUrl: string;
  apiKey: string;
  config: PoolConfigView | null;
  tenantMode: TenantMode;
  inactiveTtlDays: number;
  autoEvictInactive: boolean;
  tenantRpmLimit: number;
  gatewayEnabled: boolean;
  gatewayPort: number;
  initialReinstateToken?: string | null;
  initialPaymentReturn?: PaymentReturnInfo | null;
  onConsumeInitialFlow?: () => void;
  onApiKeyChange: (nextKey: string) => void;
  onSaveConfig: (patch: PoolConfigUpdate) => Promise<void>;
  onAfterMutation: () => Promise<void>;
}

const PROVIDER_LABELS: Record<PaymentProvider, string> = {
  stripe: 'Pay with Stripe',
  paypal: 'Pay with PayPal',
  flutterwave: 'Pay with Flutterwave',
};

export default function TenantsView({
  apiBaseUrl,
  apiKey,
  config,
  tenantMode,
  inactiveTtlDays,
  autoEvictInactive,
  tenantRpmLimit,
  gatewayEnabled,
  gatewayPort,
  initialReinstateToken,
  initialPaymentReturn,
  onConsumeInitialFlow,
  onApiKeyChange,
  onSaveConfig,
  onAfterMutation,
}: TenantsViewProps) {
  // Self-service & Paid Checkout user portal state
  const [selfUserId, setSelfUserId] = useState('');
  const [selfEmail, setSelfEmail] = useState('');
  const [selfPasscode, setSelfPasscode] = useState('');
  const [selfLabel, setSelfLabel] = useState('');
  const [planInterval, setPlanInterval] = useState<'monthly' | 'yearly'>('monthly');
  const [paidActionMode, setPaidActionMode] = useState<'subscribe' | 'rotate'>('subscribe');
  const [selfMinting, setSelfMinting] = useState(false);
  const [checkoutBusyProvider, setCheckoutBusyProvider] = useState<PaymentProvider | null>(null);
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [selfError, setSelfError] = useState<string | null>(null);
  const [selfResult, setSelfResult] = useState<TenantCreateResponse | null>(null);
  const [copiedSelfKey, setCopiedSelfKey] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [activatedSelfKey, setActivatedSelfKey] = useState(false);

  // Forgotten passcode modal state
  const [reinstateModalOpen, setReinstateModalOpen] = useState(false);
  const [modalResetToken, setModalResetToken] = useState<string | null>(null);

  // Admin management state
  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [unlockInput, setUnlockInput] = useState(apiKey);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [issuedSecret, setIssuedSecret] = useState<TenantCreateResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [generatedMaster, setGeneratedMaster] = useState<string | null>(null);
  const [copiedMaster, setCopiedMaster] = useState(false);
  const [busyTenantId, setBusyTenantId] = useState<string | null>(null);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [showAdminKey, setShowAdminKey] = useState(false);
  const [copiedAdminKey, setCopiedAdminKey] = useState(false);

  // Inactivity policy form state
  const [ttlDaysDraft, setTtlDaysDraft] = useState<number | null>(null);
  const [autoEvictDraft, setAutoEvictDraft] = useState<boolean | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [policyFeedback, setPolicyFeedback] = useState<string | null>(null);
  const [isLocalhost, setIsLocalhost] = useState(false);

  const effectiveTtlDays = ttlDaysDraft ?? inactiveTtlDays;
  const effectiveAutoEvict = autoEvictDraft ?? autoEvictInactive;
  const chargeForTeamMode = config?.charge_for_team_mode ?? false;
  const priceMonthly = config?.team_price_monthly ?? 2.0;
  const priceYearly = config?.team_price_yearly ?? 20.0;
  const currency = config?.team_currency ?? 'USD';
  const planGraceDays = config?.plan_grace_days ?? 3;
  const enabledProviders = config?.enabled_payment_providers ?? ['stripe', 'paypal', 'flutterwave'];
  const providerStatus = config?.provider_status ?? {
    stripe: false,
    paypal: false,
    flutterwave: false,
  };
  const configuredCheckoutProviders = enabledProviders.filter((p) => Boolean(providerStatus[p]));

  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');

  const loadTenants = useCallback(
    async (keyOverride?: string) => {
      const keyToUse = (keyOverride ?? apiKey).trim();
      if (!keyToUse) {
        setAdminUnlocked(false);
        setShowAdminKey(false);
        setUnlockInput('');
        setTenants([]);
        setIssuedSecret(null);
        setSelfResult(null);
        setActivatedSelfKey(false);
        setError(null);
        setLoading(false);
        return false;
      }
      try {
        const res = await fetch(`${normalizedBase}/tenants`, {
          headers: { Authorization: `Bearer ${keyToUse}` },
          cache: 'no-store',
        });
        if (res.status === 401 || res.status === 403) {
          setAdminUnlocked(false);
          setError('Admin PROXY_POOL_API_KEY is required to manage or evict users.');
          return false;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { detail?: string };
          throw new Error(body.detail || `HTTP ${res.status}`);
        }
        const data = (await res.json()) as TenantRecord[];
        setTenants(data);
        setAdminUnlocked(true);
        setError(null);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load tenant registry');
        return false;
      } finally {
        setLoading(false);
      }
    },
    [normalizedBase, apiKey]
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const host = window.location.hostname;
      setIsLocalhost(host === 'localhost' || host === '127.0.0.1');
    });
    const timer = setTimeout(() => {
      void loadTenants();
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [loadTenants]);

  // Auto-open reinstatement modal when arriving from /?reinstate=<signed_token>
  useEffect(() => {
    if (!initialReinstateToken) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setModalResetToken(initialReinstateToken);
      setReinstateModalOpen(true);
      onConsumeInitialFlow?.();
    });
    return () => {
      active = false;
    };
  }, [initialReinstateToken, onConsumeInitialFlow]);

  // Auto-verify payment when returning from Stripe / PayPal / Flutterwave checkout
  useEffect(() => {
    if (!initialPaymentReturn) return;
    const ret = initialPaymentReturn;
    let active = true;

    if (ret.status === 'cancelled') {
      queueMicrotask(() => {
        if (!active) return;
        onConsumeInitialFlow?.();
        setSelfError('Checkout was cancelled before payment completed. No charges were made.');
      });
      return () => {
        active = false;
      };
    }

    if (ret.status === 'success' && ret.provider) {
      void (async () => {
        await Promise.resolve();
        if (!active) return;
        onConsumeInitialFlow?.();
        setVerifyingPayment(true);
        setSelfError(null);
        try {
          const res = await fetch(`${normalizedBase}/billing/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: ret.provider,
              session_id: ret.sessionId,
              reference: ret.ref,
            }),
          });
          const data = (await res.json()) as TenantCreateResponse & { detail?: string };
          if (!res.ok) {
            throw new Error(data.detail || `Payment verification failed (HTTP ${res.status})`);
          }
          if (!active) return;
          setSelfResult(data);
          await onAfterMutation();
          if (adminUnlocked) {
            await loadTenants();
          }
        } catch (err) {
          if (!active) return;
          setSelfError(
            err instanceof Error ? err.message : 'Unable to verify completed payment.'
          );
        } finally {
          if (active) setVerifyingPayment(false);
        }
      })();
    }

    return () => {
      active = false;
    };
  }, [initialPaymentReturn, normalizedBase, onAfterMutation, adminUnlocked, loadTenants, onConsumeInitialFlow]);

  const handleSelfServiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSelfMinting(true);
    setSelfError(null);
    setActivatedSelfKey(false);
    try {
      const res = await fetch(`${normalizedBase}/tenants/self-service`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: selfUserId.trim(),
          passcode: selfPasscode,
          email: selfEmail.trim() || undefined,
          name: selfLabel.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      setSelfResult(data as TenantCreateResponse);
      setCopiedSelfKey(false);
      setCopiedRecovery(false);
      await onAfterMutation();
      if (adminUnlocked) {
        await loadTenants();
      }
    } catch (err) {
      setSelfError(err instanceof Error ? err.message : 'Unable to mint user key');
    } finally {
      setSelfMinting(false);
    }
  };

  const handleStartCheckout = async (provider: PaymentProvider) => {
    if (!selfUserId.trim() || !selfEmail.trim() || selfPasscode.length < 4) {
      setSelfError('Enter your User ID, valid email address, and passcode (min 4 chars) first.');
      return;
    }
    setCheckoutBusyProvider(provider);
    setSelfError(null);
    try {
      const res = await fetch(`${normalizedBase}/billing/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          user_id: selfUserId.trim(),
          email: selfEmail.trim(),
          passcode: selfPasscode,
          name: selfLabel.trim() || undefined,
          interval: planInterval,
        }),
      });
      const data = (await res.json()) as CheckoutSessionResponse & { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `Checkout failed (HTTP ${res.status})`);
      }
      window.location.assign(data.checkout_url);
    } catch (err) {
      setSelfError(err instanceof Error ? err.message : 'Unable to start payment checkout');
      setCheckoutBusyProvider(null);
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = unlockInput.trim();
    if (!cleaned) return;
    setLoading(true);
    const ok = await loadTenants(cleaned);
    if (ok) {
      onApiKeyChange(cleaned);
    }
  };

  const handleModeChange = async (nextMode: TenantMode) => {
    if (nextMode === tenantMode) return;
    setSwitchingMode(true);
    setError(null);
    try {
      await onSaveConfig({ tenant_mode: nextMode });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch mode');
    } finally {
      setSwitchingMode(false);
    }
  };

  const handleSaveInactivityPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    setPolicyFeedback(null);
    try {
      await onSaveConfig({
        inactive_ttl_days: effectiveTtlDays,
        auto_evict_inactive: effectiveAutoEvict,
      });
      setPolicyFeedback(
        `Saved: inactive zero-response keys held up to ${effectiveTtlDays} day(s) (auto-evict ${
          effectiveAutoEvict ? 'enabled' : 'disabled'
        }).`
      );
      setTtlDaysDraft(null);
      setAutoEvictDraft(null);
      if (adminUnlocked) await loadTenants();
    } catch (err) {
      setPolicyFeedback(err instanceof Error ? err.message : 'Failed to save policy');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handlePruneInactive = async () => {
    setPruning(true);
    setPolicyFeedback(null);
    try {
      const res = await fetch(`${normalizedBase}/tenants/prune-inactive`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const data = (await res.json()) as TenantPruneResponse & { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      setPolicyFeedback(
        data.evicted_count > 0
          ? `Evicted ${data.evicted_count} inactive user(s): ${data.evicted_user_ids.join(', ')}`
          : `No active users exceeded ${data.inactive_ttl_days} days without activity.`
      );
      await Promise.all([loadTenants(), onAfterMutation()]);
    } catch (err) {
      setPolicyFeedback(err instanceof Error ? err.message : 'Prune failed');
    } finally {
      setPruning(false);
    }
  };

  const handleIssueKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setIssuing(true);
    setError(null);
    try {
      const res = await fetch(`${normalizedBase}/tenants`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ name: newName.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      setIssuedSecret(data as TenantCreateResponse);
      setNewName('');
      await Promise.all([loadTenants(), onAfterMutation()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue tenant key');
    } finally {
      setIssuing(false);
    }
  };

  const handleEvictTenant = async (tenantId: string) => {
    setBusyTenantId(tenantId);
    try {
      const res = await fetch(`${normalizedBase}/tenants/${tenantId}/evict`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ reason: 'admin_evicted_user' }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      await Promise.all([loadTenants(), onAfterMutation()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to evict tenant');
    } finally {
      setBusyTenantId(null);
    }
  };

  const handleRestoreTenant = async (tenantId: string) => {
    setBusyTenantId(tenantId);
    try {
      const res = await fetch(`${normalizedBase}/tenants/${tenantId}/restore`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      await Promise.all([loadTenants(), onAfterMutation()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore tenant');
    } finally {
      setBusyTenantId(null);
    }
  };

  const generateMasterSecret = () => {
    const bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    setGeneratedMaster(`ipc_admin_${hex}`);
    setCopiedMaster(false);
  };

  const staleCount = tenants.filter((t) => t.stale_for_eviction).length;
  const yearlySavingsPct = Math.max(
    0,
    Math.round((1 - priceYearly / Math.max(0.01, priceMonthly * 12)) * 100)
  );

  return (
    <div className="space-y-6 max-w-5xl">
      {/* 1. User API Key Portal (Free Self-Service OR Paid Team Mode Checkout) */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {chargeForTeamMode ? (
              <CreditCard
                className="mt-0.5 h-5 w-5 text-[#f05e0c] dark:text-orange-400 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <Sparkles
                className="mt-0.5 h-5 w-5 text-[#f05e0c] dark:text-orange-400 shrink-0"
                aria-hidden="true"
              />
            )}
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {chargeForTeamMode
                  ? 'Hosted Team Mode — Subscribe & Mint API Key'
                  : 'User API Key Portal (Self-Service)'}
              </h2>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300 max-w-2xl leading-relaxed">
                {chargeForTeamMode ? (
                  <>
                    This hosted server charges for Team Mode keys ({currency}{' '}
                    <span className="font-mono tabular-nums">{priceMonthly.toFixed(2)}/mo</span> or{' '}
                    {currency}{' '}
                    <span className="font-mono tabular-nums">{priceYearly.toFixed(2)}/yr</span>) with a{' '}
                    <span className="font-mono">{planGraceDays}-day</span> renewal grace period. Save the{' '}
                    <span className="font-mono text-slate-700 dark:text-slate-200">ipr_...</span> Recovery Token generated with your key in case you ever forget your passcode.
                  </>
                ) : (
                  <>
                    Enter a <span className="font-mono text-slate-700 dark:text-slate-200">User ID</span> and{' '}
                    <span className="font-mono text-slate-700 dark:text-slate-200">Passcode</span> to generate or rotate your scoped Bearer API key. Add an optional email to receive a Recovery Token for passcode reinstatement.
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setModalResetToken(null);
                setReinstateModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-[#f05e0c] hover:text-[#d94e04] dark:hover:text-orange-400 transition-colors whitespace-nowrap"
            >
              <LifeBuoy className="h-3.5 w-3.5" aria-hidden="true" />
              Forgot User ID / Passcode
            </button>
            <span
              className={`text-xs font-medium whitespace-nowrap ${
                tenantMode === 'team'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {tenantMode === 'team'
                ? chargeForTeamMode
                  ? 'Team Mode · Paid'
                  : 'Team Mode · Open'
                : 'Personal Mode · Admin Only'}
            </span>
          </div>
        </div>

        {verifyingPayment && (
          <div className="rounded-lg border border-orange-200 dark:border-orange-900/60 bg-orange-50/70 dark:bg-orange-950/30 px-4 py-3 text-xs text-[#d94e04] dark:text-orange-300 font-medium">
            Verifying your completed payment with the payment provider and minting your API key + Recovery Token...
          </div>
        )}

        {tenantMode !== 'team' ? (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
            Self-service key generation is paused while the host is in <strong>Personal Mode</strong>. Admin can switch to <strong>Team Mode</strong> below once <span className="font-mono">PROXY_POOL_API_KEY</span> is verified.
          </div>
        ) : chargeForTeamMode ? (
          <div className="space-y-4">
            {/* Subscribe / Renew vs Rotate Existing Key Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1">
                <button
                  type="button"
                  onClick={() => setPaidActionMode('subscribe')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    paidActionMode === 'subscribe'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  New Plan / Renew
                </button>
                <button
                  type="button"
                  onClick={() => setPaidActionMode('rotate')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    paidActionMode === 'rotate'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Rotate Active Key
                </button>
              </div>

              {paidActionMode === 'subscribe' && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPlanInterval('monthly')}
                    className={`rounded-lg border px-3.5 py-2 text-left transition-colors ${
                      planInterval === 'monthly'
                        ? 'border-[#f05e0c] bg-orange-50/70 dark:bg-orange-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      Monthly (30d)
                    </div>
                    <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {currency} {priceMonthly.toFixed(2)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlanInterval('yearly')}
                    className={`rounded-lg border px-3.5 py-2 text-left transition-colors ${
                      planInterval === 'yearly'
                        ? 'border-[#f05e0c] bg-orange-50/70 dark:bg-orange-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      Yearly (365d){yearlySavingsPct > 0 ? ` · Save ${yearlySavingsPct}%` : ''}
                    </div>
                    <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {currency} {priceYearly.toFixed(2)}
                    </div>
                  </button>
                </div>
              )}
            </div>

            <form
              onSubmit={
                paidActionMode === 'rotate'
                  ? handleSelfServiceSubmit
                  : (e) => {
                      e.preventDefault();
                      const first = enabledProviders[0];
                      if (first) void handleStartCheckout(first);
                    }
              }
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="self-userid" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    User ID
                  </label>
                  <input
                    id="self-userid"
                    type="text"
                    required
                    minLength={2}
                    maxLength={48}
                    value={selfUserId}
                    onChange={(e) => setSelfUserId(e.target.value)}
                    placeholder="alice or scraper-prod"
                    className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="self-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Email {paidActionMode === 'subscribe' ? '(Required for Recovery)' : '(Optional)'}
                  </label>
                  <input
                    id="self-email"
                    type="email"
                    required={paidActionMode === 'subscribe'}
                    value={selfEmail}
                    onChange={(e) => setSelfEmail(e.target.value)}
                    placeholder="you@domain.com"
                    className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="self-passcode" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Personal Passcode
                  </label>
                  <input
                    id="self-passcode"
                    type="password"
                    required
                    minLength={4}
                    value={selfPasscode}
                    onChange={(e) => setSelfPasscode(e.target.value)}
                    placeholder="Min 4 characters"
                    className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="self-label" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    App Label (Optional)
                  </label>
                  <input
                    id="self-label"
                    type="text"
                    maxLength={64}
                    value={selfLabel}
                    onChange={(e) => setSelfLabel(e.target.value)}
                    placeholder="Price Monitor"
                    className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>
              </div>

              {paidActionMode === 'rotate' ? (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-slate-700 dark:text-slate-300">
                    Active &amp; grace-period subscribers can rotate their Bearer key anytime without re-paying.
                  </span>
                  <button
                    type="submit"
                    disabled={selfMinting || !selfUserId.trim() || selfPasscode.length < 4}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50"
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    {selfMinting ? 'Rotating...' : 'Rotate My Active Key'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {configuredCheckoutProviders.length === 0 ? (
                      <div className="text-xs text-amber-700 dark:text-amber-400">
                        Checkout is temporarily unavailable while the host configures payment gateways.
                      </div>
                    ) : (
                      configuredCheckoutProviders.map((provider) => {
                        const busy = checkoutBusyProvider === provider;
                        return (
                          <button
                            key={provider}
                            type="button"
                            disabled={
                              busy ||
                              checkoutBusyProvider !== null ||
                              !selfUserId.trim() ||
                              !selfEmail.trim() ||
                              selfPasscode.length < 4
                            }
                            onClick={() => void handleStartCheckout(provider)}
                            className="inline-flex items-center gap-2 rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50 transition-colors"
                          >
                            <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {busy
                                ? `Redirecting to ${provider}...`
                                : `${PROVIDER_LABELS[provider]} (${currency} ${(planInterval === 'yearly' ? priceYearly : priceMonthly).toFixed(2)})`}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </form>

            {/* Free Self-Hosting Callout */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span>
                Want Team Mode free forever? Self-host IPcraze on your own server via{' '}
                <code className="font-mono text-slate-900 dark:text-slate-100">pip install ipcraze</code>{' '}
                or fork the repository (<span className="font-mono">CHARGE_FOR_TEAM_MODE=false</span> by default).
              </span>
              <a
                href="https://github.com/mikaelkraft/ipcraze"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-[#d94e04] dark:text-orange-400 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                <Github className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Fork on GitHub</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSelfServiceSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="self-userid" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  User ID
                </label>
                <input
                  id="self-userid"
                  type="text"
                  required
                  minLength={2}
                  maxLength={48}
                  value={selfUserId}
                  onChange={(e) => setSelfUserId(e.target.value)}
                  placeholder="alice or scraper-prod"
                  className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="self-passcode" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Personal Passcode
                </label>
                <input
                  id="self-passcode"
                  type="password"
                  required
                  minLength={4}
                  value={selfPasscode}
                  onChange={(e) => setSelfPasscode(e.target.value)}
                  placeholder="Min 4 characters"
                  className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="self-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Email (Optional, for Recovery)
                </label>
                <input
                  id="self-email"
                  type="email"
                  value={selfEmail}
                  onChange={(e) => setSelfEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="self-label" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  App Label (Optional)
                </label>
                <input
                  id="self-label"
                  type="text"
                  maxLength={64}
                  value={selfLabel}
                  onChange={(e) => setSelfLabel(e.target.value)}
                  placeholder="Price Monitor"
                  className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-slate-700 dark:text-slate-300">
                Quota: {tenantRpmLimit} req/min · Zero-response keys expire after {inactiveTtlDays} day(s).
              </span>
              <button
                type="submit"
                disabled={selfMinting || !selfUserId.trim() || selfPasscode.length < 4}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                {selfMinting ? 'Minting...' : 'Generate / Rotate My Bearer Key'}
              </button>
            </div>
          </form>
        )}

        {selfError && (
          <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs text-red-800 dark:text-red-300">
            {selfError}
          </div>
        )}

        {selfResult && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/80 dark:bg-emerald-950/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                {selfResult.action === 'rotated'
                  ? 'Rotated Bearer Key'
                  : selfResult.action === 'renewed'
                    ? 'Subscription Renewed & Key Minted'
                    : 'New Bearer Key Minted'}{' '}
                for <span className="font-mono">{selfResult.tenant.user_id}</span>
              </div>
              <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                Valid for Lease, Relay, Evict, Probe, Import &amp; Replenish
              </span>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                Bearer API Key (shown once)
              </div>
              <div className="font-mono text-xs text-emerald-900 dark:text-emerald-100 break-all bg-white/80 dark:bg-slate-900/80 rounded-md px-3 py-2 border border-emerald-200/80 dark:border-emerald-900/60">
                {selfResult.api_key}
              </div>
            </div>

            {selfResult.recovery_token && (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                  Private Recovery Token — save safely in case you forget your passcode
                </div>
                <div className="font-mono text-xs text-emerald-900 dark:text-emerald-100 break-all bg-white/80 dark:bg-slate-900/80 rounded-md px-3 py-2 border border-emerald-200/80 dark:border-emerald-900/60">
                  {selfResult.recovery_token}
                </div>
              </div>
            )}

            {gatewayEnabled && gatewayPort > 0 && (
              <div className="font-mono text-[11px] text-emerald-800 dark:text-emerald-300 break-all">
                Forward Proxy URL: http://{selfResult.tenant.user_id}:{selfResult.api_key}@&lt;host&gt;:{gatewayPort}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(selfResult.api_key);
                  setCopiedSelfKey(true);
                  setTimeout(() => setCopiedSelfKey(false), 1800);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-slate-800"
              >
                {copiedSelfKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedSelfKey ? 'Copied Key' : 'Copy Bearer Key'}
              </button>

              {selfResult.recovery_token && (
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(selfResult.recovery_token!);
                    setCopiedRecovery(true);
                    setTimeout(() => setCopiedRecovery(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-slate-800"
                >
                  {copiedRecovery ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedRecovery ? 'Copied Token' : 'Copy Recovery Token'}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onApiKeyChange(selfResult.api_key);
                  setActivatedSelfKey(true);
                  setTimeout(() => setActivatedSelfKey(false), 2200);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 transition-colors"
              >
                {activatedSelfKey ? <Check className="h-3.5 w-3.5" /> : <KeyRound className="h-3.5 w-3.5" />}
                {activatedSelfKey ? 'Active in App & Tester' : 'Activate in App & Tester'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Admin Session Unlock */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {adminUnlocked ? (
              <ShieldCheck className="mt-0.5 h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            )}
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {adminUnlocked ? 'Admin Access Verified' : 'Admin Access Locked'}
              </h2>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300 max-w-2xl leading-relaxed">
                Whoever holds the host&apos;s <span className="font-mono text-slate-700 dark:text-slate-200">PROXY_POOL_API_KEY</span> or short <span className="font-mono text-slate-700 dark:text-slate-200">ADMIN_LOGIN</span> (<span className="font-mono">user:pw</span>) is the Master Admin who can switch Personal/Team mode, configure Paid Team Mode gateways, manage Neon PostgreSQL persistence, and dispatch Admin Outbox emails.
              </p>
            </div>
          </div>

          <span
            className={`text-xs font-medium whitespace-nowrap ${
              adminUnlocked
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {adminUnlocked ? 'Unlocked · Master Key Active' : 'Locked · Admin Key Required'}
          </span>
        </div>

        {!adminUnlocked ? (
          <form onSubmit={handleUnlockSubmit} className="flex flex-wrap items-center gap-2 pt-1">
            <input
              type="password"
              value={unlockInput}
              onChange={(e) => setUnlockInput(e.target.value)}
              placeholder="Paste PROXY_POOL_API_KEY or short user:pw..."
              aria-label="Admin PROXY_POOL_API_KEY or user:pw"
              className="h-9 flex-1 min-w-0 sm:min-w-[240px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] transition-colors whitespace-nowrap shrink-0"
            >
              Verify &amp; Unlock
            </button>
            {isLocalhost && (
              <button
                type="button"
                onClick={() => {
                  setUnlockInput('rp_dev_local_secret_key_change_me');
                  void loadTenants('rp_dev_local_secret_key_change_me').then((ok) => {
                    if (ok) onApiKeyChange('rp_dev_local_secret_key_change_me');
                  });
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Use Local Dev Key
              </button>
            )}
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/25 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                Your Active Admin Credential
              </div>
              <div className="mt-0.5 truncate font-mono text-xs text-slate-900 dark:text-slate-100">
                {showAdminKey
                  ? apiKey
                  : `${apiKey.slice(0, Math.min(10, apiKey.length))}${'•'.repeat(Math.max(8, apiKey.length - 10))}`}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowAdminKey((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {showAdminKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showAdminKey ? 'Hide' : 'Show'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(apiKey);
                    setCopiedAdminKey(true);
                    setTimeout(() => setCopiedAdminKey(false), 1800);
                  } catch {
                    // Ignore
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800"
              >
                {copiedAdminKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedAdminKey ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAdminKey(false);
                  setAdminUnlocked(false);
                  setUnlockInput('');
                  setSelfResult(null);
                  setIssuedSecret(null);
                  onApiKeyChange('');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/40 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70"
              >
                <LogOut className="h-3.5 w-3.5" />
                Log Out
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Active Tenant Session Banner with Logout (when logged in with a non-admin key) */}
      {apiKey && !adminUnlocked && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div className="min-w-0 text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Active Tenant Session
              </span>
              <span className="ml-2 font-mono text-slate-700 dark:text-slate-300">
                {apiKey.slice(0, Math.min(12, apiKey.length))}...
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelfResult(null);
              setActivatedSelfKey(false);
              onApiKeyChange('');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/40 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70"
          >
            <LogOut className="h-3.5 w-3.5" />
            Log Out
          </button>
        </section>
      )}

      {/* 2A. Multi-App Revocable API Keys (Max 5 for users, Unlimited for Admin) */}
      <ApiKeysManagerCard
        apiBaseUrl={normalizedBase}
        activeKey={selfResult?.api_key || apiKey}
      />

      {/* 2B. External App API Integration Card */}
      <ExternalApiPlugCard
        apiBaseUrl={normalizedBase}
        activeKey={issuedSecret?.api_key || selfResult?.api_key || apiKey}
        isAdmin={adminUnlocked && !issuedSecret?.api_key && !selfResult?.api_key}
      />

      {/* 3. Admin Monetization, Payment Gateways, CSV Ledger & Google Workspace */}
      {adminUnlocked && (
        <WorkspaceAdminPanel
          apiBaseUrl={normalizedBase}
          apiKey={apiKey}
          config={config}
          onSaveConfig={onSaveConfig}
          onAfterMutation={async () => {
            await Promise.all([loadTenants(), onAfterMutation()]);
          }}
        />
      )}

      {/* 4. Deployment Mode & 90-Day Inactivity Retention */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <Users className="mt-0.5 h-5 w-5 text-slate-700 dark:text-slate-300 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Access &amp; Tenancy Mode
              </h2>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                Keep the host private or switch to Team Mode once your environment key is set so users can mint their own keys.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <button
              type="button"
              disabled={!adminUnlocked || switchingMode}
              onClick={() => handleModeChange('personal')}
              className={`text-left rounded-lg border p-3.5 transition-colors disabled:opacity-60 ${
                tenantMode === 'personal'
                  ? 'border-[#f05e0c] bg-orange-50/70 dark:bg-orange-950/40'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 hover:bg-slate-50 dark:hover:bg-slate-800/70'
              }`}
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Personal Mode (Master Key Only)
              </div>
              <div className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                Only your <span className="font-mono">PROXY_POOL_API_KEY</span> is accepted. Self-service signups are paused.
              </div>
            </button>

            <button
              type="button"
              disabled={!adminUnlocked || switchingMode}
              onClick={() => handleModeChange('team')}
              className={`text-left rounded-lg border p-3.5 transition-colors disabled:opacity-60 ${
                tenantMode === 'team'
                  ? 'border-[#f05e0c] bg-orange-50/70 dark:bg-orange-950/40'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 hover:bg-slate-50 dark:hover:bg-slate-800/70'
              }`}
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Team Mode (Self-Service or Paid Users + Admin Eviction)
              </div>
              <div className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                Accepts your Master key and active <span className="font-mono">ipc_...</span> user keys. Evicted or paused keys fail immediately.
              </div>
            </button>
          </div>
        </section>

        {/* Minimal-Management 90-Day Inactivity Policy */}
        <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <Clock className="mt-0.5 h-5 w-5 text-slate-700 dark:text-slate-300 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Inactivity &amp; Eviction Policy (Up to 90 Days)
              </h2>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                Allow idle keys for up to 90 days and evict keys that generate zero responses within that window to keep management minimal.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveInactivityPolicy} className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="inactive-ttl-days" className="font-medium text-slate-700 dark:text-slate-300">
                  Max Inactive Days Before Eviction
                </label>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {effectiveTtlDays} day(s)
                </span>
              </div>
              <input
                id="inactive-ttl-days"
                type="range"
                min={1}
                max={90}
                value={effectiveTtlDays}
                disabled={!adminUnlocked}
                onChange={(e) => setTtlDaysDraft(Number(e.target.value))}
                className="mt-2 w-full accent-[#f05e0c] disabled:opacity-50"
              />
              <div className="mt-1 flex justify-between text-[11px] font-mono text-slate-600 dark:text-slate-300">
                <span>1 day</span>
                <span>90 days max</span>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={effectiveAutoEvict}
                disabled={!adminUnlocked}
                onChange={(e) => setAutoEvictDraft(e.target.checked)}
                className="rounded border-slate-300 accent-[#f05e0c] focus:ring-[#f05e0c]"
              />
              Auto-evict zero-response keys after {effectiveTtlDays} day(s)
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={!adminUnlocked || savingPolicy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                {savingPolicy ? 'Saving...' : 'Save Retention Policy'}
              </button>

              <button
                type="button"
                disabled={!adminUnlocked || pruning}
                onClick={handlePruneInactive}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {pruning ? 'Pruning...' : `Prune Inactive${staleCount > 0 ? ` (${staleCount})` : ''}`}
              </button>
            </div>

            {policyFeedback && (
              <div className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                {policyFeedback}
              </div>
            )}
          </form>
        </section>
      </div>

      {/* 5. Tenant Registry & User Eviction Table */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Team Users &amp; Issued Keys
            </h2>
            <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300">
              {tenantMode === 'team'
                ? 'Inspect billing status, grace countdowns, usage, and evict or restore keys.'
                : 'Switch to Team Mode above to allow user keys to authenticate.'}
            </p>
          </div>

          <form onSubmit={handleIssueKey} className="flex w-full sm:w-auto items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              disabled={!adminUnlocked}
              placeholder="Client or service label (e.g. prod-worker)..."
              aria-label="New client or service label"
              className="h-9 min-w-0 flex-1 sm:flex-initial sm:w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!adminUnlocked || issuing || !newName.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              {issuing ? 'Issuing...' : 'Issue Key'}
            </button>
          </form>
        </div>

        {issuedSecret && (
          <div className="border-b border-slate-200 dark:border-slate-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                Admin issued key for {issuedSecret.tenant.user_id} (shown once)
              </div>
              <div className="font-mono text-xs text-emerald-800 dark:text-emerald-200 break-all">
                {issuedSecret.api_key}
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(issuedSecret.api_key);
                setCopiedKey(true);
                setTimeout(() => setCopiedKey(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-slate-800 shrink-0"
            >
              {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey ? 'Copied' : 'Copy Key'}
            </button>
          </div>
        )}

        {error && (
          <div className="border-b border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-5 py-3 text-xs text-red-800 dark:text-red-300">
            {error}
          </div>
        )}

        {loading ? (
          <div className="px-5 py-8 text-xs text-slate-700 dark:text-slate-300">
            Loading tenant registry...
          </div>
        ) : !adminUnlocked ? (
          <div className="px-5 py-10 text-center text-xs text-slate-700 dark:text-slate-300">
            Unlock Admin Access above with your <span className="font-mono">PROXY_POOL_API_KEY</span> to inspect all users, keep or evict keys, and prune inactive accounts.
          </div>
        ) : tenants.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-slate-700 dark:text-slate-300">
            No user keys issued yet. Users can self-mint above in Team Mode, or you can issue one directly.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-700 dark:text-slate-300">
                  <th className="px-5 py-2.5 font-medium">User ID / Email</th>
                  <th className="px-4 py-2.5 font-medium">Key Prefix</th>
                  <th className="px-4 py-2.5 font-medium">Plan &amp; Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Responses</th>
                  <th className="px-4 py-2.5 font-medium text-right">Leases / Relays</th>
                  <th className="px-4 py-2.5 font-medium">Idle / Expiry</th>
                  <th className="px-5 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {tenants.map((tenant) => {
                  const busy = busyTenantId === tenant.id;
                  return (
                    <tr
                      key={tenant.id}
                      className="h-11 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-5 py-2 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {tenant.user_id}
                        </div>
                        <div className="text-[11px] text-slate-700 dark:text-slate-300">
                          {tenant.email || (tenant.name !== tenant.user_id ? tenant.name : '—')}
                        </div>
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {tenant.key_prefix}...
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        {tenant.status === 'evicted' ? (
                          <span className="font-medium text-red-700 dark:text-red-400">
                            Evicted
                          </span>
                        ) : tenant.billing_status === 'paused' || tenant.status === 'paused' ? (
                          <span className="font-medium text-red-700 dark:text-red-400">
                            Paused (Renewal Required)
                          </span>
                        ) : tenant.billing_status === 'grace_period' ? (
                          <span className="font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                            Grace ({tenant.grace_days_remaining ?? 1}d left)
                          </span>
                        ) : tenant.stale_for_eviction ? (
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            Stale (No Response)
                          </span>
                        ) : tenant.billing_status === 'active' ? (
                          <span className="font-medium text-emerald-700 dark:text-emerald-400 capitalize">
                            Active · {tenant.plan_interval}
                          </span>
                        ) : (
                          <span className="font-medium text-emerald-700 dark:text-emerald-400">
                            Active · Free
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                        {tenant.success_count}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                        {tenant.lease_count} / {tenant.relay_count}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {tenant.plan_expires_at
                          ? `Exp ${tenant.plan_expires_at.slice(0, 10)}`
                          : `${tenant.inactive_days}d / ${inactiveTtlDays}d`}
                      </td>
                      <td className="px-5 py-2 text-right whitespace-nowrap">
                        {tenant.status === 'active' ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleEvictTenant(tenant.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
                          >
                            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                            Evict User
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRestoreTenant(tenant.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            Restore
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 6. Master Key Guide & Rotation Generator (Admin Only) */}
      {adminUnlocked && (
        <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <KeyRound className="mt-0.5 h-5 w-5 text-slate-700 dark:text-slate-300 shrink-0" aria-hidden="true" />
            <div className="flex-1">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Master Key Rotation (PROXY_POOL_API_KEY)
              </h2>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                Generate a new rotation secret locally and save it to <span className="font-mono text-slate-700 dark:text-slate-200">PROXY_POOL_API_KEY</span> in your server <span className="font-mono text-slate-700 dark:text-slate-200">.env</span> (and restart the server). Generating a key here never overrides or changes the running server&apos;s master secret on its own.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <div>
              <label htmlFor="admin-key-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Active Session Bearer Key
              </label>
              <input
                id="admin-key-input"
                type="password"
                value={apiKey}
                onChange={(e) => {
                  onApiKeyChange(e.target.value);
                  setUnlockInput(e.target.value);
                }}
                className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={generateMasterSecret}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Generate Strong Secret
              </button>
            </div>
          </div>

          {generatedMaster && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="font-mono text-xs text-slate-800 dark:text-slate-200 break-all">
                PROXY_POOL_API_KEY=&quot;{generatedMaster}&quot;
              </div>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(`PROXY_POOL_API_KEY="${generatedMaster}"`);
                  setCopiedMaster(true);
                  setTimeout(() => setCopiedMaster(false), 1800);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
              >
                {copiedMaster ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedMaster ? 'Copied' : 'Copy .env Line'}
              </button>
            </div>
          )}
        </section>
      )}

      <ReinstatementModal
        open={reinstateModalOpen}
        apiBaseUrl={normalizedBase}
        initialResetToken={modalResetToken}
        onClose={() => {
          setReinstateModalOpen(false);
          setModalResetToken(null);
        }}
        onActivatedKey={(key) => {
          onApiKeyChange(key);
        }}
        onAfterComplete={async () => {
          await onAfterMutation();
          if (adminUnlocked) {
            await loadTenants();
          }
        }}
      />
    </div>
  );
}
