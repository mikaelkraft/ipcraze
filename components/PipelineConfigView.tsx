'use client';

import React, { useState } from 'react';
import { Bell, Check, Eye, EyeOff, Plus, RotateCcw, Send, ShieldCheck, Trash2 } from './UiIcons';
import type {
  AlertTestResponse,
  EchoMode,
  PoolConfigUpdate,
  PoolConfigView,
  PoolVisibility,
  ProxyProtocol,
} from '@/lib/proxy-pool-types';

interface PipelineConfigViewProps {
  config: PoolConfigView | null;
  onSaveConfig: (patch: PoolConfigUpdate) => Promise<void>;
  onReinjectSources: () => Promise<void>;
  onTestAlert: () => Promise<AlertTestResponse>;
}

interface FeedbackBanner {
  type: 'ok' | 'err';
  text: string;
  timestamp?: string;
}

function normalizeTelegramChatId(raw: string): string {
  const trimmed = raw.trim();
  const tmeMatch = trimmed.match(/^(?:https?:\/\/)?(?:www\.)?t\.me\/([A-Za-z0-9_]{4,})$/i);
  if (tmeMatch) {
    return `@${tmeMatch[1]}`;
  }
  return trimmed;
}

export default function PipelineConfigView({
  config,
  onSaveConfig,
  onReinjectSources,
  onTestAlert,
}: PipelineConfigViewProps) {
  // Keep status banners above the keyed form so config refreshes never wipe out save/test feedback
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);
  const [alertFeedback, setAlertFeedback] = useState<FeedbackBanner | null>(null);

  const formKey = config
    ? [
        config.echo_url,
        config.echo_mode,
        config.pool_visibility,
        config.expose_sources,
        config.hidden_source_count,
        config.validation_timeout_sec,
        config.max_concurrency,
        config.min_pool_size,
        config.max_pool_size,
        config.quarantine_ttl_sec,
        config.health_sweep_interval_sec,
        config.tenant_rpm_limit,
        config.max_tenants,
        config.session_ttl_sec,
        config.telegram_configured,
        config.discord_configured,
        config.telegram_chat_id,
        config.enabled_protocols.join(','),
        config.enabled_sources.join(','),
      ].join('|')
    : 'default';

  return (
    <PipelineConfigForm
      key={formKey}
      config={config}
      onSaveConfig={onSaveConfig}
      onReinjectSources={onReinjectSources}
      onTestAlert={onTestAlert}
      feedback={feedback}
      setFeedback={setFeedback}
      alertFeedback={alertFeedback}
      setAlertFeedback={setAlertFeedback}
    />
  );
}

interface PipelineConfigFormProps extends PipelineConfigViewProps {
  feedback: FeedbackBanner | null;
  setFeedback: React.Dispatch<React.SetStateAction<FeedbackBanner | null>>;
  alertFeedback: FeedbackBanner | null;
  setAlertFeedback: React.Dispatch<React.SetStateAction<FeedbackBanner | null>>;
}

function PipelineConfigForm({
  config,
  onSaveConfig,
  onReinjectSources,
  onTestAlert,
  feedback,
  setFeedback,
  alertFeedback,
  setAlertFeedback,
}: PipelineConfigFormProps) {
  const [echoUrl, setEchoUrl] = useState(
    config?.echo_url ?? 'https://api.ipify.org?format=json'
  );
  const [echoMode, setEchoMode] = useState<EchoMode>(config?.echo_mode ?? 'auto');
  const [poolVisibility, setPoolVisibility] = useState<PoolVisibility>(
    config?.pool_visibility ?? 'admin_only'
  );
  const [exposeSources, setExposeSources] = useState(config?.expose_sources ?? false);
  const [reinjecting, setReinjecting] = useState(false);
  const [timeoutSec, setTimeoutSec] = useState(config?.validation_timeout_sec ?? 4.0);
  const [maxConcurrency, setMaxConcurrency] = useState(config?.max_concurrency ?? 35);
  const [minPoolSize, setMinPoolSize] = useState(config?.min_pool_size ?? 12);
  const [maxPoolSize, setMaxPoolSize] = useState(config?.max_pool_size ?? 150);
  const [quarantineTtl, setQuarantineTtl] = useState(config?.quarantine_ttl_sec ?? 900);
  const [healthSweepSec, setHealthSweepSec] = useState(config?.health_sweep_interval_sec ?? 180);
  const [tenantRpmLimit, setTenantRpmLimit] = useState(config?.tenant_rpm_limit ?? 120);
  const [maxTenants, setMaxTenants] = useState(config?.max_tenants ?? 500);
  const [sessionTtlSec, setSessionTtlSec] = useState(config?.session_ttl_sec ?? 900);

  // Telegram & Discord alert configuration
  const [telegramTokenInput, setTelegramTokenInput] = useState('');
  const [telegramChatId, setTelegramChatId] = useState(config?.telegram_chat_id ?? '');
  const [discordWebhookInput, setDiscordWebhookInput] = useState('');
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);

  const [protocols, setProtocols] = useState<ProxyProtocol[]>(
    config?.enabled_protocols ?? ['http', 'https', 'socks4', 'socks5']
  );
  const [sources, setSources] = useState<string[]>(config?.enabled_sources ?? []);
  const [newSource, setNewSource] = useState('');
  const [saving, setSaving] = useState(false);

  const toggleProtocol = (proto: ProxyProtocol) => {
    setProtocols((prev) => {
      if (prev.includes(proto)) {
        return prev.length > 1 ? prev.filter((p) => p !== proto) : prev;
      }
      return [...prev, proto];
    });
  };

  const addSource = () => {
    const trimmed = newSource.trim();
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      setFeedback({ type: 'err', text: 'Source URL must begin with http:// or https://' });
      return;
    }
    if (!sources.includes(trimmed)) {
      setSources((prev) => [...prev, trimmed]);
    }
    setNewSource('');
    setFeedback(null);
  };

  const removeSource = (url: string) => {
    setSources((prev) => prev.filter((item) => item !== url));
  };

  const handleToggleExpose = async () => {
    const nextExpose = !exposeSources;
    setFeedback(null);
    try {
      await onSaveConfig({ expose_sources: nextExpose });
      setExposeSources(nextExpose);
      setFeedback({
        type: 'ok',
        text: nextExpose
          ? 'Built-in scraping URLs revealed for this admin session.'
          : 'Built-in scraping URLs hidden.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Admin PROXY_POOL_API_KEY required to reveal built-in scraping URLs.',
      });
    }
  };

  const handleReinject = async () => {
    setReinjecting(true);
    setFeedback(null);
    try {
      await onReinjectSources();
      if (config?.enabled_sources) {
        setSources((prev) => Array.from(new Set([...config.enabled_sources, ...prev])));
      }
      setFeedback({
        type: 'ok',
        text: 'Sources reinjected: active defaults and deleted manual URLs restored.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to reinject sources',
      });
    } finally {
      setReinjecting(false);
    }
  };

  const buildAlertPatch = (): PoolConfigUpdate => {
    const patch: PoolConfigUpdate = {};
    if (telegramTokenInput.trim()) {
      patch.telegram_bot_token = telegramTokenInput.trim();
    }
    const normalizedChat = normalizeTelegramChatId(telegramChatId);
    if (config && normalizedChat !== config.telegram_chat_id) {
      patch.telegram_chat_id = normalizedChat;
    } else if (!config && normalizedChat) {
      patch.telegram_chat_id = normalizedChat;
    }
    if (discordWebhookInput.trim()) {
      patch.discord_webhook_url = discordWebhookInput.trim();
    }
    return patch;
  };

  const handleSaveAlerts = async () => {
    const patch = buildAlertPatch();
    if (Object.keys(patch).length === 0) {
      setAlertFeedback({
        type: 'ok',
        text: 'Alert credentials are already saved. Click "Send Test Notification" to verify delivery.',
        timestamp: new Date().toLocaleTimeString(),
      });
      return;
    }
    setSavingAlerts(true);
    setAlertFeedback(null);
    try {
      await onSaveConfig(patch);
      setTelegramTokenInput('');
      setDiscordWebhookInput('');
      setAlertFeedback({
        type: 'ok',
        text: 'Alert credentials saved on server. Click "Send Test Notification" to verify delivery.',
        timestamp: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      setAlertFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Admin PROXY_POOL_API_KEY required to save alert credentials.',
        timestamp: new Date().toLocaleTimeString(),
      });
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleClearNotification = async (channel: 'telegram' | 'discord') => {
    setAlertFeedback(null);
    try {
      if (channel === 'telegram') {
        await onSaveConfig({ telegram_bot_token: '', telegram_chat_id: '' });
        setTelegramTokenInput('');
        setTelegramChatId('');
        setAlertFeedback({
          type: 'ok',
          text: 'Telegram notifications cleared and disabled.',
          timestamp: new Date().toLocaleTimeString(),
        });
      } else {
        await onSaveConfig({ discord_webhook_url: '' });
        setDiscordWebhookInput('');
        setAlertFeedback({
          type: 'ok',
          text: 'Discord webhook cleared and disabled.',
          timestamp: new Date().toLocaleTimeString(),
        });
      }
    } catch (err) {
      setAlertFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Admin key required to update alerts',
        timestamp: new Date().toLocaleTimeString(),
      });
    }
  };

  const handleSendTestAlert = async () => {
    setTestingAlert(true);
    setAlertFeedback(null);
    try {
      // Auto-save any newly entered Telegram/Discord fields before dispatching the test alert
      const pendingAlertPatch = buildAlertPatch();
      if (Object.keys(pendingAlertPatch).length > 0) {
        await onSaveConfig(pendingAlertPatch);
        setTelegramTokenInput('');
        setDiscordWebhookInput('');
      }

      const res = await onTestAlert();
      const delivered = [
        res.sent_telegram ? 'Telegram' : null,
        res.sent_discord ? 'Discord' : null,
      ].filter(Boolean);
      const nowLabel = new Date().toLocaleTimeString();

      if (delivered.length > 0 && res.errors.length === 0) {
        setAlertFeedback({
          type: 'ok',
          text: `Test notification delivered successfully via ${delivered.join(' & ')}.`,
          timestamp: nowLabel,
        });
      } else if (delivered.length > 0) {
        setAlertFeedback({
          type: 'err',
          text: `Delivered to ${delivered.join(', ')}, but another channel failed: ${res.errors.join(' | ')}`,
          timestamp: nowLabel,
        });
      } else {
        setAlertFeedback({
          type: 'err',
          text: res.errors.join(' | ') || 'No alert channels delivered. Verify your Bot Token, Chat ID, or Discord Webhook URL.',
          timestamp: nowLabel,
        });
      }
    } catch (err) {
      setAlertFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to send test alert',
        timestamp: new Date().toLocaleTimeString(),
      });
    } finally {
      setTestingAlert(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const patch: PoolConfigUpdate = { ...buildAlertPatch() };
      if (!config || echoUrl.trim() !== config.echo_url) {
        patch.echo_url = echoUrl.trim();
      }
      if (!config || echoMode !== config.echo_mode) {
        patch.echo_mode = echoMode;
      }
      if (!config || poolVisibility !== config.pool_visibility) {
        patch.pool_visibility = poolVisibility;
      }
      if (!config || exposeSources !== config.expose_sources) {
        patch.expose_sources = exposeSources;
      }
      if (!config || timeoutSec !== config.validation_timeout_sec) {
        patch.validation_timeout_sec = timeoutSec;
      }
      if (!config || maxConcurrency !== config.max_concurrency) {
        patch.max_concurrency = maxConcurrency;
      }
      if (!config || minPoolSize !== config.min_pool_size) {
        patch.min_pool_size = minPoolSize;
      }
      if (!config || maxPoolSize !== config.max_pool_size) {
        patch.max_pool_size = maxPoolSize;
      }
      if (!config || quarantineTtl !== config.quarantine_ttl_sec) {
        patch.quarantine_ttl_sec = quarantineTtl;
      }
      if (!config || healthSweepSec !== config.health_sweep_interval_sec) {
        patch.health_sweep_interval_sec = healthSweepSec;
      }
      if (!config || tenantRpmLimit !== config.tenant_rpm_limit) {
        patch.tenant_rpm_limit = tenantRpmLimit;
      }
      if (!config || maxTenants !== config.max_tenants) {
        patch.max_tenants = maxTenants;
      }
      if (!config || sessionTtlSec !== config.session_ttl_sec) {
        patch.session_ttl_sec = sessionTtlSec;
      }
      if (!config || protocols.join(',') !== config.enabled_protocols.join(',')) {
        patch.enabled_protocols = protocols;
      }
      if (!config || sources.join(',') !== config.enabled_sources.join(',')) {
        patch.enabled_sources = sources;
      }

      if (Object.keys(patch).length === 0) {
        setFeedback({ type: 'ok', text: 'Configuration is already up to date.' });
        return;
      }

      await onSaveConfig(patch);
      setTelegramTokenInput('');
      setDiscordWebhookInput('');
      setFeedback({ type: 'ok', text: 'Pipeline configuration saved and persisted.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update configuration',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-4xl">
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-6 space-y-5">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Validation & Watermark Policy
          </h2>
          <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
            Configure strict echo-endpoint timeout bounds (3.0–5.0s), background health sweeps, sticky sessions, and tenant rate-limit quotas.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="md:col-span-2">
            <label htmlFor="echo-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Echo Validation Endpoint
            </label>
            <input
              id="echo-url"
              type="url"
              required
              value={echoUrl}
              onChange={(e) => setEchoUrl(e.target.value)}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Echo HTTP / HTTPS Auto Switch
            </span>
            <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'auto',
                    title: 'Auto (Recommended)',
                    desc: 'Uses http:// for plain HTTP proxies and https:// for TLS & SOCKS.',
                  },
                  {
                    id: 'http',
                    title: 'Force HTTP',
                    desc: 'Validates all proxies over plain http:// for maximum free-list yield.',
                  },
                  {
                    id: 'https',
                    title: 'Force HTTPS',
                    desc: 'Requires SSL CONNECT tunneling across every validated proxy.',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEchoMode(opt.id)}
                  className={`text-left rounded-lg border p-3 transition-colors ${
                    echoMode === opt.id
                      ? 'border-[#f05e0c] bg-orange-50/70 dark:bg-orange-950/40'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{opt.title}</div>
                  <div className="mt-0.5 text-[11px] text-slate-700 dark:text-slate-300">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="md:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Pool Table Endpoint Visibility (Anti-Bypass Protection)
              </span>
              <span className="text-[11px] font-mono text-slate-700 dark:text-slate-300">
                Env: POOL_VISIBILITY
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(
                [
                  {
                    id: 'admin_only',
                    title: 'Admin Only (Recommended for Paid Team Mode)',
                    desc: 'Hides real IP:PORT, exit IPs, and audit IPs from visitors & Team tenants. Tenants consume proxies strictly via /v1/proxies/lease, /v1/relay, and :8080.',
                  },
                  {
                    id: 'authenticated',
                    title: 'Authenticated Users (Admin + Active Tenants)',
                    desc: 'Hides real endpoints from unauthenticated visitors. Unlocks full table view, Probe, and Import for both Admin and active/paid Team Mode keys.',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPoolVisibility(opt.id)}
                  className={`text-left rounded-lg border p-3 transition-colors ${
                    poolVisibility === opt.id
                      ? 'border-[#f05e0c] bg-orange-50/70 dark:bg-orange-950/40'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{opt.title}</div>
                  <div className="mt-0.5 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="timeout-sec" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Strict Validation Timeout
              </label>
              <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {timeoutSec.toFixed(1)}s
              </span>
            </div>
            <input
              id="timeout-sec"
              type="range"
              min={3.0}
              max={5.0}
              step={0.1}
              value={timeoutSec}
              onChange={(e) => setTimeoutSec(Number(e.target.value))}
              className="mt-2.5 w-full accent-[#f05e0c]"
            />
            <div className="mt-1 flex justify-between text-[11px] font-mono text-slate-600 dark:text-slate-300">
              <span>3.0s strict</span>
              <span>5.0s ceiling</span>
            </div>
          </div>

          <div>
            <label htmlFor="max-concurrency" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Semaphore Max Concurrency
            </label>
            <input
              id="max-concurrency"
              type="number"
              min={5}
              max={200}
              value={maxConcurrency}
              onChange={(e) => setMaxConcurrency(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="min-pool" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Auto-Replenish Low Watermark
            </label>
            <input
              id="min-pool"
              type="number"
              min={1}
              max={500}
              value={minPoolSize}
              onChange={(e) => setMinPoolSize(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="max-pool" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Max Pool Cap (Memory Bound)
            </label>
            <input
              id="max-pool"
              type="number"
              min={10}
              max={1000}
              value={maxPoolSize}
              onChange={(e) => setMaxPoolSize(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="quarantine-ttl" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Eviction Quarantine Cooldown (seconds)
            </label>
            <input
              id="quarantine-ttl"
              type="number"
              min={30}
              max={86400}
              value={quarantineTtl}
              onChange={(e) => setQuarantineTtl(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sweep-interval" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Background Health Sweep Interval (seconds, 0 = off)
            </label>
            <input
              id="sweep-interval"
              type="number"
              min={0}
              max={3600}
              value={healthSweepSec}
              onChange={(e) => setHealthSweepSec(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="tenant-rpm" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tenant Rate Limit (Requests / Minute)
            </label>
            <input
              id="tenant-rpm"
              type="number"
              min={10}
              max={10000}
              value={tenantRpmLimit}
              onChange={(e) => setTenantRpmLimit(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="sticky-ttl" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Sticky Session Pin TTL (seconds)
            </label>
            <input
              id="sticky-ttl"
              type="number"
              min={30}
              max={86400}
              value={sessionTtlSec}
              onChange={(e) => setSessionTtlSec(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="max-tenants" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Max Tenant Keys Cap
            </label>
            <input
              id="max-tenants"
              type="number"
              min={10}
              max={50000}
              value={maxTenants}
              onChange={(e) => setMaxTenants(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Enabled Protocols
            </span>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {(['http', 'https', 'socks4', 'socks5'] as const).map((proto) => {
                const active = protocols.includes(proto);
                return (
                  <button
                    key={proto}
                    type="button"
                    onClick={() => toggleProtocol(proto)}
                    className={`rounded-lg border px-3 py-1.5 font-mono text-xs uppercase transition-colors ${
                      active
                        ? 'border-[#f05e0c] bg-orange-50 dark:bg-orange-950/50 text-[#d94e04] dark:text-orange-300 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {proto}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Telegram & Discord Alert Notifications */}
      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Bell className="mt-0.5 h-4 w-4 text-[#f05e0c] dark:text-orange-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Pool Exhaustion Alerts (Telegram &amp; Discord)
              </h2>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                Configure Telegram Bot API, a Discord Webhook URL, or both to receive instant alerts whenever healthy proxy count drops to 0.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs font-medium">
            <span
              className={
                config?.telegram_configured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-300'
              }
            >
              Telegram: {config?.telegram_configured ? 'Active' : 'Off'}
            </span>
            <span
              className={
                config?.discord_configured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-300'
              }
            >
              Discord: {config?.discord_configured ? 'Active' : 'Off'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="tg-token" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Telegram Bot Token
              </label>
              {config?.telegram_configured && (
                <button
                  type="button"
                  onClick={() => handleClearNotification('telegram')}
                  className="text-[11px] text-red-600 dark:text-red-400 hover:underline"
                >
                  Clear Telegram
                </button>
              )}
            </div>
            <input
              id="tg-token"
              type="password"
              value={telegramTokenInput}
              onChange={(e) => setTelegramTokenInput(e.target.value)}
              placeholder={
                config?.telegram_bot_token_masked
                  ? `Saved (${config.telegram_bot_token_masked}) — leave blank to keep`
                  : '123456789:ABCdef...'
              }
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="tg-chat-id" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Telegram Chat ID or Public Channel @username
            </label>
            <input
              id="tg-chat-id"
              type="text"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              placeholder="@your_public_channel or -1001234567890"
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-700 dark:text-slate-300">
              Add your bot as an Admin in a public channel to use <span className="font-mono">@channelname</span>, or use the numeric <span className="font-mono">-100...</span> ID for private channels/groups.
            </p>
          </div>

          <div className="md:col-span-2">
            <div className="flex items-center justify-between">
              <label htmlFor="dc-webhook" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Discord Webhook URL
              </label>
              {config?.discord_configured && (
                <button
                  type="button"
                  onClick={() => handleClearNotification('discord')}
                  className="text-[11px] text-red-600 dark:text-red-400 hover:underline"
                >
                  Clear Discord
                </button>
              )}
            </div>
            <input
              id="dc-webhook"
              type="password"
              value={discordWebhookInput}
              onChange={(e) => setDiscordWebhookInput(e.target.value)}
              placeholder={
                config?.discord_webhook_masked
                  ? `Saved (${config.discord_webhook_masked}) — leave blank to keep`
                  : 'https://discord.com/api/webhooks/...'
              }
              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>
        </div>

        {alertFeedback && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-lg border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
              alertFeedback.type === 'ok'
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-300'
                : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/35 text-red-800 dark:text-red-300'
            }`}
          >
            <span className="font-medium flex items-center gap-2">
              {alertFeedback.type === 'ok' && (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              )}
              <span>{alertFeedback.text}</span>
            </span>
            {alertFeedback.timestamp && (
              <span className="font-mono text-[11px] opacity-75 tabular-nums">
                {alertFeedback.timestamp}
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-[11px] text-slate-700 dark:text-slate-300">
            Admin <span className="font-mono">PROXY_POOL_API_KEY</span> required to save or test alert channels.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSaveAlerts}
              disabled={savingAlerts || testingAlert}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {savingAlerts ? 'Saving Alerts...' : 'Save Alert Settings'}
            </button>
            <button
              type="button"
              onClick={handleSendTestAlert}
              disabled={testingAlert || savingAlerts}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              {testingAlert ? 'Sending Test...' : 'Send Test Notification'}
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Proxy Ingestion Directories
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                SSRF Guarded
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
              Built-in scraping URLs remain admin-only. Tenants can manage custom lists and restore accidentally deleted manual addresses via Reinject. Private/localhost targets are blocked.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleToggleExpose}
              className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-center"
            >
              {exposeSources ? (
                <EyeOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{exposeSources ? 'Hide Built-in URLs' : 'Reveal Scraping URLs'}</span>
            </button>
            <button
              type="button"
              onClick={handleReinject}
              disabled={reinjecting}
              className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-center"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{reinjecting ? 'Reinjecting...' : 'Reinject Default Sources'}</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {!exposeSources && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span>
              Built-in public scraping directories active (URLs hidden from UI &amp; snapshots)
            </span>
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {config?.hidden_source_count ?? 0} active
            </span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={newSource}
            onChange={(e) => setNewSource(e.target.value)}
            placeholder="https://example.com/proxies.txt"
            aria-label="Add proxy directory source URL"
            className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[#f05e0c] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
          />
          <button
            type="button"
            onClick={addSource}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Source
          </button>
        </div>

        {sources.length > 0 && (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-800">
            {sources.map((src) => (
              <li
                key={src}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
              >
                <span className="truncate font-mono text-slate-700 dark:text-slate-300">{src}</span>
                <button
                  type="button"
                  onClick={() => removeSource(src)}
                  aria-label={`Remove ${src}`}
                  className="text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs">
          {feedback && (
            <span
              className={
                feedback.type === 'ok'
                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                  : 'text-red-700 dark:text-red-400 font-medium'
              }
            >
              {feedback.text}
            </span>
          )}
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          {saving ? 'Saving...' : 'Save Configuration'}
        </button>
      </div>
    </form>
  );
}
