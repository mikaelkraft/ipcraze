'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Infinity as InfinityIcon,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from './UiIcons';
import type { ApiKeyCreateResponse, ApiKeyListResponse } from '@/lib/proxy-pool-types';

interface ApiKeysManagerCardProps {
  apiBaseUrl: string;
  activeKey: string;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return 'Never';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function ApiKeysManagerCard({
  apiBaseUrl,
  activeKey,
}: ApiKeysManagerCardProps) {
  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');
  const trimmedKey = activeKey.trim();

  const [data, setData] = useState<ApiKeyListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [newlyCreated, setNewlyCreated] = useState<{ label: string; secret: string } | null>(null);
  const [copiedNew, setCopiedNew] = useState(false);

  const loadKeys = useCallback(async () => {
    if (!trimmedKey) {
      setData(null);
      setError(null);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${normalizedBase}/keys`, {
        headers: { Authorization: `Bearer ${trimmedKey}` },
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => ({}))) as ApiKeyListResponse & {
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(json.detail || `HTTP ${res.status}`);
      }
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load API keys');
    } finally {
      setLoading(false);
    }
  }, [normalizedBase, trimmedKey]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void loadKeys();
      }
    });
    return () => {
      active = false;
    };
  }, [loadKeys]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedKey) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(`${normalizedBase}/keys`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${trimmedKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          label: label.trim() || 'App Key',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as ApiKeyCreateResponse & {
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(json.detail || `Failed to create key (HTTP ${res.status})`);
      }
      setNewlyCreated({ label: json.key.label, secret: json.api_key });
      setLabel('');
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create key');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (keyId: string) => {
    if (!trimmedKey) return;
    setRevokingId(keyId);
    setError(null);
    try {
      const res = await fetch(`${normalizedBase}/keys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${trimmedKey}` },
      });
      const json = (await res.json().catch(() => ({}))) as ApiKeyListResponse & {
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(json.detail || `Failed to revoke key (HTTP ${res.status})`);
      }
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke key');
    } finally {
      setRevokingId(null);
    }
  };

  const copyNewSecret = async () => {
    if (!newlyCreated) return;
    try {
      await navigator.clipboard.writeText(newlyCreated.secret);
      setCopiedNew(true);
      setTimeout(() => setCopiedNew(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (!trimmedKey) {
    return null;
  }

  const isUnlimited = data?.max_active_keys === null;
  const activeCount = data?.active_count ?? 0;
  const maxKeys = data?.max_active_keys ?? null;
  const limitReached = !isUnlimited && maxKeys !== null && activeCount >= maxKeys;

  return (
    <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-5 sm:p-6 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#f05e0c]" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Multi-App Revocable API Keys
            </h2>
            {data && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                  isUnlimited
                    ? 'bg-orange-50 text-[#f05e0c] ring-1 ring-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:ring-orange-900/70'
                    : limitReached
                      ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900/70'
                      : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900/70'
                }`}
              >
                {isUnlimited ? (
                  <>
                    <InfinityIcon className="h-3 w-3" />
                    Admin Unlimited · {activeCount} active
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3 w-3" />
                    {activeCount} / {maxKeys} active keys
                  </>
                )}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-700 dark:text-slate-300">
            {isUnlimited
              ? 'Admin accounts can create unlimited labeled app keys (ipa_...) for external apps and revoke any key individually. Use ipa_... keys on /relay, /proxies/lease, /proxies/evict, /proxies/probe, and /pool. Master admin management routes (/tenants, /keys create/revoke, /workspace/*) require PROXY_POOL_API_KEY / ADMIN_LOGIN.'
              : 'Create up to 5 separate labeled keys (ipc_...) under your account (one per app or platform) and revoke any individual key anytime without affecting the others.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadKeys()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Create Key Form */}
      <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={48}
          placeholder="Label (e.g. Production API, Scraper Worker, Mobile App)"
          disabled={creating || limitReached}
          className="h-9 flex-1 min-w-[220px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-950/75 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#f05e0c] focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={creating || limitReached}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#f05e0c] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#d94e04] disabled:opacity-50"
        >
          {creating ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          <span>{limitReached ? '5 / 5 Key Limit Reached' : 'Create App Key'}</span>
        </button>
      </form>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/90 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* One-Time Newly Minted Secret Banner */}
      {newlyCreated && (
        <div className="rounded-xl border border-emerald-300/80 dark:border-emerald-700/70 bg-emerald-50/90 dark:bg-emerald-950/45 p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              New key created for &ldquo;{newlyCreated.label}&rdquo; — copy it now (shown once)
            </span>
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
              Valid for <span className="font-mono">/relay</span>, <span className="font-mono">/proxies/lease</span>, <span className="font-mono">/proxies/evict</span>, and <span className="font-mono">/pool</span> (both <span className="font-mono">ipa_...</span> Admin App Keys and <span className="font-mono">ipc_...</span> Tenant Keys are accepted).
            </p>
            <button
              type="button"
              onClick={() => setNewlyCreated(null)}
              className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 underline"
            >
              Dismiss
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 min-w-[200px] overflow-x-auto rounded-lg bg-slate-950 px-3 py-2 font-mono text-xs text-emerald-300">
              {newlyCreated.secret}
            </code>
            <button
              type="button"
              onClick={() => void copyNewSecret()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              {copiedNew ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedNew ? 'Copied' : 'Copy Key'}
            </button>
          </div>
        </div>
      )}

      {/* Keys List */}
      {data && data.keys.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-slate-200/80 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 dark:bg-slate-900/60 text-[11px] uppercase tracking-wider text-slate-700 dark:text-slate-300">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold">Label</th>
                <th className="px-3.5 py-2.5 font-semibold">Prefix</th>
                <th className="px-3.5 py-2.5 font-semibold">Status</th>
                <th className="px-3.5 py-2.5 font-semibold hidden sm:table-cell">Created</th>
                <th className="px-3.5 py-2.5 font-semibold hidden md:table-cell">Last Used</th>
                <th className="px-3.5 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {data.keys.map((k) => {
                const isActive = k.status === 'active';
                return (
                  <tr
                    key={k.id}
                    className={isActive ? '' : 'opacity-60'}
                  >
                    <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      {k.label}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                      {k.key_prefix}...
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isActive
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {isActive ? 'Active' : 'Revoked'}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300 hidden sm:table-cell">
                      {formatShortDate(k.created_at)}
                    </td>
                    <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300 hidden md:table-cell">
                      {formatShortDate(k.last_used_at)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      {isActive ? (
                        <button
                          type="button"
                          onClick={() => void handleRevoke(k.id)}
                          disabled={revokingId === k.id}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/40 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 disabled:opacity-50"
                        >
                          {revokingId === k.id ? (
                            <RefreshCw className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                          Revoke
                        </button>
                      ) : (
                        <span className="font-mono text-[10px] text-slate-600 dark:text-slate-300">
                          {formatShortDate(k.revoked_at)}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        !loading && (
          <p className="rounded-lg border border-dashed border-slate-300/70 dark:border-slate-700/70 px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
            No additional app keys minted yet. Create your first labeled key above to connect an external app independently.
          </p>
        )
      )}
    </section>
  );
}
