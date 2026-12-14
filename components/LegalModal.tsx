'use client';

import React, { useEffect, useState } from 'react';
import { FileText, Lock, Scale, ShieldAlert, X } from 'lucide-react';

export type LegalTab = 'terms' | 'privacy' | 'disclaimer';

interface LegalModalProps {
  open: boolean;
  initialTab?: LegalTab;
  onClose: () => void;
}

export default function LegalModal({
  open,
  initialTab = 'terms',
  onClose,
}: LegalModalProps) {
  const [activeTab, setActiveTab] = useState<LegalTab>(initialTab);

  useEffect(() => {
    if (!open) return;
    let active = true;
    queueMicrotask(() => {
      if (active) setActiveTab(initialTab);
    });
    return () => {
      active = false;
    };
  }, [open, initialTab]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="IPcraze Legal and Privacy Information"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-500/10 text-orange-600 dark:text-orange-400">
              <Scale className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Legal, Privacy & Acceptable Use
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                IPcraze Self-Hosted Rotating Proxy Pool (MIT License)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="Close legal dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-slate-200 bg-slate-50 px-6 py-2 dark:border-slate-800 dark:bg-slate-950/50">
          {(
            [
              { id: 'terms', label: 'Terms & Acceptable Use', icon: FileText },
              { id: 'privacy', label: 'Privacy & Storage', icon: Lock },
              { id: 'disclaimer', label: 'Operator Disclaimer', icon: ShieldAlert },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-white text-orange-600 shadow-xs ring-1 ring-slate-200 dark:bg-slate-800 dark:text-orange-400 dark:ring-slate-700'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        <div className="max-h-[60vh] space-y-4 overflow-y-auto px-6 py-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {activeTab === 'terms' && (
            <>
              <p>
                IPcraze is an open-source, self-hosted proxy orchestration and validation engine
                distributed under the MIT License. By operating or accessing this instance, you
                agree to use all proxy leasing, relay, and gateway capabilities strictly in
                compliance with applicable laws and the terms of service of target websites and
                upstream proxy providers.
              </p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  Prohibited uses include unauthorized intrusion, credential stuffing, DDoS or
                  volumetric abuse, evasion of legal restrictions, and SSRF probing of private
                  infrastructure.
                </li>
                <li>
                  Tenant API keys are personal or team-scoped credentials subject to per-minute
                  rate limits, billing plan validity, and inactivity eviction policies configured
                  by the instance administrator.
                </li>
                <li>
                  The instance operator may suspend, pause, or evict any API key at any time to
                  protect pool stability or prevent abuse.
                </li>
              </ul>
            </>
          )}

          {activeTab === 'privacy' && (
            <>
              <p>
                IPcraze is engineered for minimal data retention and zero third-party telemetry:
              </p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  <strong>Credential Hashing:</strong> Tenant API keys and passcodes are stored as
                  salted cryptographic hashes; optional recovery vaults are encrypted with
                  AES-256-GCM using server-side environment secrets.
                </li>
                <li>
                  <strong>Neon Postgres / Local Persistence:</strong> When{' '}
                  <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs dark:bg-slate-800">
                    DATABASE_URL
                  </code>{' '}
                  is configured, pool configuration, tenant metadata, billing state, and sanitized
                  audit logs persist in your operator-owned PostgreSQL database (such as Neon).
                </li>
                <li>
                  <strong>No Payload Logging:</strong> Relayed response bodies are returned
                  directly to the requesting client and are not persisted to disk or database
                  tables.
                </li>
                <li>
                  <strong>Browser Storage:</strong> Your active API key and selected backend URL
                  are kept locally in browser storage solely to authenticate requests from this
                  Control Plane UI.
                </li>
              </ul>
            </>
          )}

          {activeTab === 'disclaimer' && (
            <>
              <p>
                THIS SOFTWARE IS PROVIDED &ldquo;AS IS&rdquo;, WITHOUT WARRANTY OF ANY KIND,
                EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
                FITNESS FOR A PARTICULAR PURPOSE, AND NONINFRINGEMENT.
              </p>
              <p>
                Publicly scraped upstream proxies are inherently volatile, untrusted third-party
                relays. Never transmit unencrypted credentials, payment card data, or sensitive
                personal information over unverified public HTTP proxies. For sensitive workloads,
                import authenticated private upstream proxies over HTTPS/TLS.
              </p>
              <p>
                The instance operator is solely responsible for server security, payment gateway
                compliance (Stripe, PayPal, Flutterwave), and safeguarding environment secrets.
              </p>
            </>
          )}
        </div>

        <div className="flex items-center justify-end border-t border-slate-200 bg-slate-50 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-950/50">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-orange-500 dark:hover:bg-orange-400"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
