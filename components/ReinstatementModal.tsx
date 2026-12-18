'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Link2,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  X,
} from './UiIcons';
import type {
  ReinstatementRequestResponse,
  TenantCreateResponse,
  UserIdRecoveryResponse,
} from '@/lib/proxy-pool-types';

interface ReinstatementModalProps {
  open: boolean;
  apiBaseUrl: string;
  initialResetToken?: string | null;
  onClose: () => void;
  onActivatedKey: (apiKey: string) => void;
  onAfterComplete: () => Promise<void>;
}

type ModalStep = 'recover_id' | 'request' | 'complete';

export default function ReinstatementModal({
  open,
  apiBaseUrl,
  initialResetToken,
  onClose,
  onActivatedKey,
  onAfterComplete,
}: ReinstatementModalProps) {
  const [step, setStep] = useState<ModalStep>('request');

  // Tab 1: Forgot User ID & User ID Regeneration
  const [recoverEmail, setRecoverEmail] = useState('');
  const [recoverToken, setRecoverToken] = useState('');
  const [recoverPaymentRef, setRecoverPaymentRef] = useState('');
  const [wantRegenerateId, setWantRegenerateId] = useState(true);
  const [customNewUserId, setCustomNewUserId] = useState('');
  const [recoveringId, setRecoveringId] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);
  const [recoverResult, setRecoverResult] = useState<UserIdRecoveryResponse | null>(null);
  const [copiedRecoveredId, setCopiedRecoveredId] = useState(false);

  // Tab 2: Verify Recovery Token (Forgot Passcode)
  const [userId, setUserId] = useState('');
  const [email, setEmail] = useState('');
  const [recoveryToken, setRecoveryToken] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requestResult, setRequestResult] = useState<ReinstatementRequestResponse | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Tab 3: Complete reset via signed link OR reset code (+ optional User ID regeneration)
  const [method, setMethod] = useState<'link' | 'code'>('link');
  const [resetTokenInput, setResetTokenInput] = useState('');
  const [codeUserId, setCodeUserId] = useState('');
  const [resetCodeInput, setResetCodeInput] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [completeRegenerateId, setCompleteRegenerateId] = useState(false);
  const [completeNewUserId, setCompleteNewUserId] = useState('');
  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [completeResult, setCompleteResult] = useState<TenantCreateResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedNewRecovery, setCopiedNewRecovery] = useState(false);

  useEffect(() => {
    if (!open || !initialResetToken) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setStep('complete');
      setMethod('link');
      setResetTokenInput(initialResetToken);
    });
    return () => {
      active = false;
    };
  }, [open, initialResetToken]);

  if (!open) return null;

  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');

  const handleRecoverIdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveringId(true);
    setRecoverError(null);
    setRecoverResult(null);
    try {
      const res = await fetch(`${normalizedBase}/tenants/reinstatement/recover-id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: recoverEmail.trim(),
          recovery_token: recoverToken.trim() || undefined,
          payment_ref: recoverPaymentRef.trim() || undefined,
          regenerate_user_id: recoverToken.trim() ? wantRegenerateId : undefined,
          new_user_id:
            recoverToken.trim() && wantRegenerateId && customNewUserId.trim()
              ? customNewUserId.trim()
              : undefined,
        }),
      });
      const data = (await res.json()) as UserIdRecoveryResponse & { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      setRecoverResult(data);
      if (data.reset_token) setResetTokenInput(data.reset_token);
      if (data.user_id) {
        setCodeUserId(data.user_id);
        setUserId(data.user_id);
      }
      if (data.reset_code) setResetCodeInput(data.reset_code);
      if (data.regenerated) {
        await onAfterComplete();
      }
    } catch (err) {
      setRecoverError(err instanceof Error ? err.message : 'Unable to recover User ID');
    } finally {
      setRecoveringId(false);
    }
  };

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRequesting(true);
    setRequestError(null);
    try {
      const res = await fetch(`${normalizedBase}/tenants/reinstatement/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId.trim(),
          email: email.trim(),
          recovery_token: recoveryToken.trim(),
          payment_ref: paymentRef.trim() || undefined,
        }),
      });
      const data = (await res.json()) as ReinstatementRequestResponse & { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      setRequestResult(data);
      setResetTokenInput(data.reset_token);
      setCodeUserId(data.user_id);
      setResetCodeInput(data.reset_code);
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Unable to verify recovery token');
    } finally {
      setRequesting(false);
    }
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCompleting(true);
    setCompleteError(null);
    try {
      const basePayload =
        method === 'link'
          ? { reset_token: resetTokenInput.trim(), new_passcode: newPasscode }
          : {
              user_id: codeUserId.trim(),
              reset_code: resetCodeInput.trim(),
              new_passcode: newPasscode,
            };

      const payload = {
        ...basePayload,
        regenerate_user_id: completeRegenerateId || undefined,
        new_user_id:
          completeRegenerateId && completeNewUserId.trim()
            ? completeNewUserId.trim()
            : undefined,
      };

      const res = await fetch(`${normalizedBase}/tenants/reinstatement/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as TenantCreateResponse & { detail?: string };
      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }
      setCompleteResult(data);
      await onAfterComplete();
    } catch (err) {
      setCompleteError(err instanceof Error ? err.message : 'Reinstatement failed');
    } finally {
      setCompleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reinstate-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1623] shadow-xl">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-4 w-4 text-[#f05e0c]" aria-hidden="true" />
            <h2
              id="reinstate-modal-title"
              className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Recover User ID / Reset Passcode
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* 3-Tab Switcher */}
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1">
            <button
              type="button"
              onClick={() => setStep('recover_id')}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                step === 'recover_id'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              1. Forgot User ID
            </button>
            <button
              type="button"
              onClick={() => setStep('request')}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                step === 'request'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              2. Forgot Passcode
            </button>
            <button
              type="button"
              onClick={() => setStep('complete')}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                step === 'complete'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              3. Complete Reset
            </button>
          </div>

          {/* TAB 1: FORGOT USER ID / REGENERATE USER ID */}
          {step === 'recover_id' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                Forgot your <span className="font-mono text-slate-700 dark:text-slate-200">User ID</span>?
                Enter your registered email to receive your User ID and a 15-minute regeneration link by email.
                Include your <span className="font-mono text-slate-700 dark:text-slate-200">ipr_...</span> Recovery Token to immediately reveal or regenerate a fresh User ID while preserving your plan.
              </p>

              <form onSubmit={handleRecoverIdSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="rec-id-email"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Registered Email
                  </label>
                  <input
                    id="rec-id-email"
                    type="email"
                    required
                    value={recoverEmail}
                    onChange={(e) => setRecoverEmail(e.target.value)}
                    placeholder="you@domain.com"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="rec-id-token"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Recovery Token (Optional — add <span className="font-mono">ipr_...</span> for instant User ID regeneration)
                  </label>
                  <input
                    id="rec-id-token"
                    type="text"
                    value={recoverToken}
                    onChange={(e) => setRecoverToken(e.target.value)}
                    placeholder="ipr_... (leave blank to email your User ID & link)"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>

                {recoverToken.trim() && (
                  <div className="space-y-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={wantRegenerateId}
                        onChange={(e) => setWantRegenerateId(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#f05e0c]"
                      />
                      Regenerate a brand-new User ID immediately
                    </label>

                    {wantRegenerateId && (
                      <div>
                        <label
                          htmlFor="rec-id-custom"
                          className="block text-[11px] font-medium text-slate-700 dark:text-slate-300"
                        >
                          Custom New User ID (optional — leave blank to auto-generate e.g. usr_a8f3k2m9)
                        </label>
                        <input
                          id="rec-id-custom"
                          type="text"
                          value={customNewUserId}
                          onChange={(e) => setCustomNewUserId(e.target.value)}
                          placeholder="Leave blank to auto-generate"
                          className="mt-1 h-8 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                        />
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="rec-id-payref"
                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300"
                      >
                        Payment Reference (Optional)
                      </label>
                      <input
                        id="rec-id-payref"
                        type="text"
                        value={recoverPaymentRef}
                        onChange={(e) => setRecoverPaymentRef(e.target.value)}
                        placeholder="pi_... / PayPal / Flutterwave ref"
                        className="mt-1 h-8 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {recoverError && (
                  <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2 text-xs text-red-800 dark:text-red-300">
                    {recoverError}
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={recoveringId}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50"
                  >
                    {recoveringId ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {recoveringId
                      ? 'Processing...'
                      : recoverToken.trim() && wantRegenerateId
                        ? 'Verify & Regenerate User ID'
                        : 'Email My User ID & Recovery Link'}
                  </button>
                </div>
              </form>

              {recoverResult && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3">
                  <p className="text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
                    {recoverResult.message}
                  </p>

                  {recoverResult.verified && recoverResult.user_id && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 px-3 py-2">
                        <div className="text-xs">
                          <span className="text-slate-700 dark:text-slate-300">
                            {recoverResult.regenerated ? 'New User ID: ' : 'Your User ID: '}
                          </span>
                          <span className="font-mono font-bold text-emerald-900 dark:text-emerald-200">
                            {recoverResult.user_id}
                          </span>
                          {recoverResult.previous_user_id && (
                            <span className="ml-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                              (was {recoverResult.previous_user_id})
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(recoverResult.user_id!);
                            setCopiedRecoveredId(true);
                            setTimeout(() => setCopiedRecoveredId(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-emerald-300 dark:border-emerald-700 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300"
                        >
                          {copiedRecoveredId ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          {copiedRecoveredId ? 'Copied' : 'Copy ID'}
                        </button>
                      </div>

                      {recoverResult.recovery_token && (
                        <div className="space-y-1">
                          <div className="text-[11px] text-emerald-800 dark:text-emerald-300">
                            New Recovery Token (save safely):
                          </div>
                          <div className="font-mono text-xs text-emerald-950 dark:text-emerald-100 break-all rounded-md bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 px-3 py-2">
                            {recoverResult.recovery_token}
                          </div>
                        </div>
                      )}

                      {recoverResult.reset_token && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => setStep('complete')}
                            className="rounded-md bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-800"
                          >
                            Continue to Reset Passcode / Key
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-800 dark:text-emerald-300">
                    <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {recoverResult.email_sent
                      ? `Email delivered automatically via ${recoverResult.email_provider || 'email provider'}.`
                      : recoverResult.email_queued
                        ? `Email queued in Admin Outbox${recoverResult.email_error ? ` (${recoverResult.email_error})` : ''}.`
                        : 'Check your inbox if an account matches that email.'}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: VERIFY RECOVERY TOKEN (FORGOT PASSCODE) */}
          {step === 'request' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                Enter your <span className="font-mono text-slate-700 dark:text-slate-200">User ID</span>, registered email, and the{' '}
                <span className="font-mono text-slate-700 dark:text-slate-200">ipr_...</span> Recovery Token issued when your key was minted. We verify your record and issue both a 15-minute reinstatement link and a temporary reset code.
              </p>

              <form onSubmit={handleRequestSubmit} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="rec-userid"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      User ID
                    </label>
                    <input
                      id="rec-userid"
                      type="text"
                      required
                      value={userId}
                      onChange={(e) => setUserId(e.target.value)}
                      placeholder="alice"
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Registered Email
                    </label>
                    <input
                      id="rec-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rec-token"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Recovery Token (ipr_...)
                  </label>
                  <input
                    id="rec-token"
                    type="text"
                    required
                    value={recoveryToken}
                    onChange={(e) => setRecoveryToken(e.target.value)}
                    placeholder="ipr_..."
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="rec-payref"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Payment Reference / Proof of Payment (Optional)
                  </label>
                  <input
                    id="rec-payref"
                    type="text"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="pi_... / PayPal capture ID / Flutterwave charge ID"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>

                {requestError && (
                  <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2 text-xs text-red-800 dark:text-red-300">
                    {requestError}
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setStep('recover_id')}
                    className="text-xs font-medium text-[#f05e0c] hover:underline"
                  >
                    Forgot your User ID?
                  </button>
                  <button
                    type="submit"
                    disabled={requesting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {requesting ? 'Verifying...' : 'Verify & Issue Reinstatement'}
                  </button>
                </div>
              </form>

              {requestResult && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3">
                  <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                    Verified for <span className="font-mono">{requestResult.user_id}</span> ({requestResult.email_masked})
                  </div>
                  <p className="text-xs text-emerald-800 dark:text-emerald-200 leading-relaxed">
                    {requestResult.message}
                  </p>

                  <div className="space-y-2">
                    <div className="text-[11px] font-medium text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                      <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Option A — 15-Minute One-Time Reinstatement Link
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={requestResult.reinstatement_link}
                        className="h-8 flex-1 rounded-md border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 px-2.5 font-mono text-[11px] text-slate-800 dark:text-slate-200"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(requestResult.reinstatement_link);
                          setCopiedLink(true);
                          setTimeout(() => setCopiedLink(false), 1800);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-300"
                      >
                        {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedLink ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-200/70 dark:border-emerald-900/50">
                    <div className="text-xs text-emerald-900 dark:text-emerald-300">
                      Option B — Temporary Reset Code:{' '}
                      <span className="font-mono font-bold tracking-wider">
                        {requestResult.reset_code}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(requestResult.reset_code);
                          setCopiedCode(true);
                          setTimeout(() => setCopiedCode(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-300"
                      >
                        {copiedCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedCode ? 'Copied' : 'Copy Code'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setStep('complete')}
                        className="rounded-md bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-800"
                      >
                        Continue to Reset
                      </button>
                    </div>
                  </div>

                  {requestResult.email_queued && (
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-800 dark:text-emerald-300">
                      <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {requestResult.email_sent
                        ? `Reinstatement email delivered automatically via ${requestResult.email_provider || 'email provider'}.`
                        : `Email queued in Admin Outbox${requestResult.email_error ? ` (${requestResult.email_error})` : ''}.`}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: COMPLETE RESET + OPTIONAL USER ID REGENERATION */}
          {step === 'complete' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setMethod('link')}
                  className={`rounded-md border px-3 py-1.5 font-medium transition-colors ${
                    method === 'link'
                      ? 'border-[#f05e0c] bg-orange-50 dark:bg-orange-950/40 text-[#d94e04] dark:text-orange-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Use Signed Link Token
                </button>
                <button
                  type="button"
                  onClick={() => setMethod('code')}
                  className={`rounded-md border px-3 py-1.5 font-medium transition-colors ${
                    method === 'code'
                      ? 'border-[#f05e0c] bg-orange-50 dark:bg-orange-950/40 text-[#d94e04] dark:text-orange-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Use 6-Char Reset Code
                </button>
              </div>

              <form onSubmit={handleCompleteSubmit} className="space-y-3">
                {method === 'link' ? (
                  <div>
                    <label
                      htmlFor="comp-token"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Signed Reinstatement Token
                    </label>
                    <input
                      id="comp-token"
                      type="text"
                      required
                      value={resetTokenInput}
                      onChange={(e) => setResetTokenInput(e.target.value)}
                      placeholder="Paste signed token from your link..."
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="comp-uid"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        Current User ID
                      </label>
                      <input
                        id="comp-uid"
                        type="text"
                        required
                        value={codeUserId}
                        onChange={(e) => setCodeUserId(e.target.value)}
                        placeholder="alice"
                        className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="comp-code"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        6-Character Reset Code
                      </label>
                      <input
                        id="comp-code"
                        type="text"
                        required
                        value={resetCodeInput}
                        onChange={(e) => setResetCodeInput(e.target.value)}
                        placeholder="A1B2C3"
                        className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs uppercase text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="comp-newpass"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    New Passcode (Min 4 characters)
                  </label>
                  <input
                    id="comp-newpass"
                    type="password"
                    required
                    minLength={4}
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    placeholder="Choose a new personal passcode"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                  />
                </div>

                {/* Optional User ID Regeneration */}
                <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={completeRegenerateId}
                      onChange={(e) => setCompleteRegenerateId(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#f05e0c]"
                    />
                    Also regenerate / change my User ID
                  </label>
                  {completeRegenerateId && (
                    <input
                      type="text"
                      value={completeNewUserId}
                      onChange={(e) => setCompleteNewUserId(e.target.value)}
                      placeholder="Optional custom User ID (leave blank to auto-generate)"
                      className="h-8 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#f05e0c] focus:outline-none"
                    />
                  )}
                </div>

                {completeError && (
                  <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2 text-xs text-red-800 dark:text-red-300">
                    {completeError}
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={completing || newPasscode.length < 4}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f05e0c] px-4 py-2 text-xs font-medium text-white hover:bg-[#d94e04] disabled:opacity-50"
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    {completing
                      ? 'Reinstating...'
                      : completeRegenerateId
                        ? 'Regenerate ID, Update Passcode & Rotate Key'
                        : 'Update Passcode & Rotate Key'}
                  </button>
                </div>
              </form>

              {completeResult && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3">
                  <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                    {completeResult.previous_user_id ? (
                      <>
                        User ID Regenerated (<span className="font-mono">{completeResult.previous_user_id}</span>{' '}
                        <ArrowRight className="inline h-3.5 w-3.5 align-text-bottom" />{' '}
                        <span className="font-mono">{completeResult.tenant.user_id}</span>) &amp; Key Rotated
                      </>
                    ) : (
                      <>
                        Passcode Updated & Key Rotated for{' '}
                        <span className="font-mono">{completeResult.tenant.user_id}</span>
                      </>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] text-emerald-800 dark:text-emerald-300">
                      New Bearer API Key (shown once):
                    </div>
                    <div className="font-mono text-xs text-emerald-950 dark:text-emerald-100 break-all rounded-md bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 px-3 py-2">
                      {completeResult.api_key}
                    </div>
                  </div>

                  {completeResult.recovery_token && (
                    <div className="space-y-1">
                      <div className="text-[11px] text-emerald-800 dark:text-emerald-300">
                        New Recovery Token (save safely):
                      </div>
                      <div className="font-mono text-xs text-emerald-950 dark:text-emerald-100 break-all rounded-md bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 px-3 py-2">
                        {completeResult.recovery_token}
                      </div>
                    </div>
                  )}

                  {completeResult.email_sent && (
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-800 dark:text-emerald-300">
                      <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Updated User ID & recovery token emailed via {completeResult.email_provider || 'email provider'}.
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(completeResult.api_key);
                        setCopiedKey(true);
                        setTimeout(() => setCopiedKey(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300"
                    >
                      {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKey ? 'Copied Key' : 'Copy Key'}
                    </button>

                    {completeResult.recovery_token && (
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(completeResult.recovery_token!);
                          setCopiedNewRecovery(true);
                          setTimeout(() => setCopiedNewRecovery(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300"
                      >
                        {copiedNewRecovery ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedNewRecovery ? 'Copied Token' : 'Copy Recovery Token'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onActivatedKey(completeResult.api_key);
                        onClose();
                      }}
                      className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                    >
                      Activate Key & Close
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
