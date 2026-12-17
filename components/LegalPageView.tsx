'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  FileText,
  Github,
  Lock,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from './UiIcons';

export type LegalPageKind = 'terms' | 'privacy' | 'disclaimer';

interface LegalPageViewProps {
  kind: LegalPageKind;
}

const LEGAL_NAV: Array<{
  id: LegalPageKind;
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'terms', href: '/terms', label: 'Terms & Acceptable Use', icon: FileText },
  { id: 'privacy', href: '/privacy', label: 'Privacy & Cookies', icon: Lock },
  { id: 'disclaimer', href: '/disclaimer', label: 'Operator Disclaimer', icon: ShieldAlert },
];

export default function LegalPageView({ kind }: LegalPageViewProps) {
  const year = new Date().getFullYear();

  return (
    <div className="space-y-6">
      {/* Cross-page Legal Navigation */}
      <nav
        aria-label="Legal documentation pages"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center gap-2">
          {LEGAL_NAV.map(({ id, href, label, icon: Icon }) => {
            const active = kind === id;
            return (
              <Link
                key={id}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#f05e0c] text-white shadow-xs'
                    : 'border border-slate-200/80 dark:border-slate-700/70 bg-white/70 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 dark:border-slate-700/70 bg-white/60 dark:bg-slate-900/60 px-3 py-1 font-mono text-[11px] text-slate-600 dark:text-slate-300">
          <Scale className="h-3.5 w-3.5 text-[#f05e0c]" />
          MIT License · Updated {year}
        </span>
      </nav>

      {/* Full-Page Legal Document */}
      <article className="rounded-xl border border-slate-200/75 dark:border-sky-400/15 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-6 sm:p-8 shadow-xs space-y-6">
        {kind === 'terms' && (
          <>
            <header className="space-y-2 border-b border-slate-200/75 dark:border-slate-800 pb-5">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#f05e0c]">
                <FileText className="h-4 w-4" />
                Terms of Service &amp; Acceptable Use Policy
              </div>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                Terms &amp; Acceptable Use
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                IPcraze is an open-source, self-hosted rotating proxy pool orchestration and validation engine distributed under the MIT License. By accessing this Control Plane or calling its API endpoints, you agree to these terms.
              </p>
            </header>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                1. Lawful &amp; Authorized Use Only
              </h3>
              <p>
                All proxy leasing (<code className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs">/api/v1/proxies/lease</code>), HTTP/HTTPS relay (<code className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs">/api/v1/relay</code>), and forward gateway capabilities must be used strictly in compliance with applicable local, national, and international laws as well as the terms of service of target websites and upstream providers.
              </p>
            </section>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                2. Strictly Prohibited Activities
              </h3>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Unauthorized network intrusion, vulnerability exploitation, credential stuffing, or brute-force authentication attempts.</li>
                <li>Distributed denial-of-service (DDoS), volumetric flooding, or abusive automated traffic targeting third-party infrastructure.</li>
                <li>Server-Side Request Forgery (SSRF) probing of private RFC 1918 networks, loopback addresses, or cloud metadata endpoints.</li>
                <li>Distribution of malware, phishing campaigns, spam, or evasion of lawful sanctions and access controls.</li>
              </ul>
            </section>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                3. API Keys, Quotas &amp; Account Lifecycle
              </h3>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Tenant accounts may mint up to 5 active revocable app keys simultaneously; each key must be stored securely in server-side environment variables and never exposed in public client-side code.</li>
                <li>API access is governed by per-minute rate limits (RPM), active Team Mode subscription status (with configured grace period), and automated inactivity retention rules set by the instance operator.</li>
                <li>The instance operator reserves the right to pause, revoke, or evict any API key or tenant account at any time to protect service reliability or prevent abuse.</li>
              </ul>
            </section>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                4. Open-Source Self-Hosting Rights
              </h3>
              <p>
                Anyone may fork, self-host, and modify the IPcraze codebase under the MIT License without restriction. Hosted Team Mode billing applies exclusively to managed access on this operator&apos;s deployment.
              </p>
            </section>
          </>
        )}

        {kind === 'privacy' && (
          <>
            <header className="space-y-2 border-b border-slate-200/75 dark:border-slate-800 pb-5">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#f05e0c]">
                <Lock className="h-4 w-4" />
                Privacy Policy, Data Storage &amp; Advertising Disclosure
              </div>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                Privacy &amp; Data Protection
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                IPcraze is architected for minimal data collection, cryptographic credential protection, and transparent disclosure of storage and optional advertising integrations.
              </p>
            </header>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                1. Cryptographic Credential Protection
              </h3>
              <p>
                Tenant API keys, recovery tokens, and passcodes are never stored in plaintext. API keys are indexed using SHA-256 hashes, passcodes use salted scrypt hashing, and optional recovery vaults are encrypted with AES-256-GCM using server-side environment secrets.
              </p>
            </section>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                2. Database &amp; Operational Logs
              </h3>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  <strong>Operator-Owned Persistence:</strong> When <code className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs">DATABASE_URL</code> is configured, pool configuration, hashed tenant records, billing validity dates, and sanitized operational audit events persist in the operator&apos;s PostgreSQL database (e.g., Neon).
                </li>
                <li>
                  <strong>Zero Payload Logging:</strong> HTTP/HTTPS response bodies relayed via <code className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs">/api/v1/relay</code> are streamed directly back to the requesting client and are never stored in database tables or disk logs.
                </li>
                <li>
                  <strong>Transactional Emails &amp; Payments:</strong> When Team Mode payments or account recovery are used, email addresses and payment references are processed solely through the operator-configured email provider (e.g., Resend) and payment processor (Stripe, PayPal, or Flutterwave).
                </li>
              </ul>
            </section>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                3. Browser Local Storage
              </h3>
              <p>
                This Control Plane stores your color theme preference, text size scale, optional custom backend URL, and active Bearer API key locally in your browser&apos;s <code className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs">localStorage</code> solely to keep your session signed in. Clicking <strong>Logout</strong> immediately removes your API key from browser storage.
              </p>
            </section>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                4. Advertising, Sponsorships &amp; Cookies
              </h3>
              <p>
                An instance operator may optionally display clearly labeled sponsor banners or third-party advertisements (such as Google AdSense) to support free hosting infrastructure. When third-party ad networks like Google AdSense are enabled, those vendors may use cookies or similar identifiers to serve and measure ads in accordance with their privacy policies. Visitors can manage ad personalization preferences directly via{' '}
                <a
                  href="https://adssettings.google.com"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[#f05e0c] underline hover:text-[#d94e04]"
                >
                  Google Ads Settings
                </a>{' '}
                or opt out of personalized advertising via browser privacy controls. Paid Team Mode subscribers may have ads automatically hidden when enabled by the operator.
              </p>
            </section>
          </>
        )}

        {kind === 'disclaimer' && (
          <>
            <header className="space-y-2 border-b border-slate-200/75 dark:border-slate-800 pb-5">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#f05e0c]">
                <ShieldAlert className="h-4 w-4" />
                Warranty &amp; Security Disclaimer
              </div>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                Operator &amp; Software Disclaimer
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Important risk disclosures regarding open-source proxy software, third-party public relays, and self-hosted operation.
              </p>
            </header>

            <section className="rounded-xl border border-amber-300/70 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-4 text-xs sm:text-sm leading-relaxed text-amber-950 dark:text-amber-200">
              THIS SOFTWARE IS PROVIDED &ldquo;AS IS&rdquo;, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES, OR OTHER LIABILITY ARISING FROM THE USE OF THIS SOFTWARE.
            </section>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                1. Public Proxy Volatility &amp; Transport Security
              </h3>
              <p>
                Publicly scraped upstream proxies are operated by unverified third parties and are inherently volatile. Never transmit unencrypted credentials, session cookies, payment card numbers, or sensitive personal data over unencrypted public HTTP proxies. For sensitive production workloads, always target end-to-end TLS (<code className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs">https://</code>) endpoints and import authenticated private upstream proxies.
              </p>
            </section>

            <section className="space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                2. Independent Instance Operator Responsibility
              </h3>
              <p>
                Each deployed IPcraze instance is independently operated. The respective instance administrator is solely responsible for host security, environment secret hygiene, payment gateway compliance (Stripe, PayPal, Flutterwave), ad-network compliance, and enforcing acceptable-use policies for their tenants.
              </p>
            </section>
          </>
        )}

        {/* Helpful footer links inside the page */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/75 dark:border-slate-800 pt-5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200 hover:text-[#f05e0c]"
            >
              <ShieldCheck className="h-4 w-4 text-[#f05e0c]" />
              Return to Pool Overview
            </Link>
            <Link
              href="/docs"
              className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200 hover:text-[#f05e0c]"
            >
              <BookOpen className="h-4 w-4 text-[#f05e0c]" />
              API Docs
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <a
            href="https://github.com/mikaelkraft/ipcraze"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
          >
            <Github className="h-4 w-4" />
            MIT Source on GitHub
          </a>
        </div>
      </article>
    </div>
  );
}
