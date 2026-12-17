'use client';

import React, { useEffect, useRef } from 'react';
import { ArrowUpRight, Sparkles } from './UiIcons';
import type { AdsProvider, PoolConfigView } from '@/lib/proxy-pool-types';

interface AdSlotProps {
  placement: 'top' | 'bottom';
  config: PoolConfigView | null;
  viewerRole: 'anonymous' | 'tenant' | 'admin';
}

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

const ENV_ADS_ENABLED = process.env.NEXT_PUBLIC_ADS_ENABLED === 'true';
const ENV_ADSENSE_CLIENT = (process.env.NEXT_PUBLIC_ADSENSE_CLIENT || '').trim();
const ENV_ADSENSE_SLOT_TOP = (process.env.NEXT_PUBLIC_ADSENSE_SLOT_TOP || '').trim();
const ENV_ADSENSE_SLOT_BOTTOM = (process.env.NEXT_PUBLIC_ADSENSE_SLOT_BOTTOM || '').trim();
const ENV_SPONSOR_BADGE = (process.env.NEXT_PUBLIC_SPONSOR_BADGE || 'Sponsored').trim();
const ENV_SPONSOR_TITLE = (process.env.NEXT_PUBLIC_SPONSOR_TITLE || '').trim();
const ENV_SPONSOR_DESCRIPTION = (process.env.NEXT_PUBLIC_SPONSOR_DESCRIPTION || '').trim();
const ENV_SPONSOR_CTA = (process.env.NEXT_PUBLIC_SPONSOR_CTA || 'Learn More').trim();
const ENV_SPONSOR_URL = (process.env.NEXT_PUBLIC_SPONSOR_URL || '').trim();
const ENV_SPONSOR_IMAGE = (process.env.NEXT_PUBLIC_SPONSOR_IMAGE_URL || '').trim();

function isSafeHttps(url: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidAdsenseClient(client: string): boolean {
  return /^ca-pub-\d{8,24}$/i.test(client);
}

export default function AdSlot({ placement, config, viewerRole }: AdSlotProps) {
  const pushedSlotRef = useRef<string | null>(null);

  const enabled = config?.ads_enabled ?? ENV_ADS_ENABLED;
  const hideForPaid = config?.ads_hide_for_paid_tenants ?? true;
  const provider: AdsProvider =
    config?.ads_provider ??
    (isValidAdsenseClient(ENV_ADSENSE_CLIENT)
      ? 'adsense'
      : isSafeHttps(ENV_SPONSOR_URL) && ENV_SPONSOR_TITLE
        ? 'custom'
        : 'none');

  const adsenseClient = (config?.adsense_client || ENV_ADSENSE_CLIENT).trim();
  const adsenseSlot = (
    placement === 'top'
      ? config?.adsense_slot_top || ENV_ADSENSE_SLOT_TOP
      : config?.adsense_slot_bottom || ENV_ADSENSE_SLOT_BOTTOM
  ).trim();

  const customBadge = (config?.custom_ad_badge || ENV_SPONSOR_BADGE || 'Sponsored').trim();
  const customTitle = (config?.custom_ad_title || ENV_SPONSOR_TITLE).trim();
  const customDesc = (config?.custom_ad_description || ENV_SPONSOR_DESCRIPTION).trim();
  const customCta = (config?.custom_ad_cta || ENV_SPONSOR_CTA || 'Learn More').trim();
  const customUrl = (config?.custom_ad_url || ENV_SPONSOR_URL).trim();
  const customImage = (config?.custom_ad_image_url || ENV_SPONSOR_IMAGE).trim();

  const suppressedForRole = hideForPaid && (viewerRole === 'tenant' || viewerRole === 'admin');
  const activeAdsense =
    enabled &&
    !suppressedForRole &&
    provider === 'adsense' &&
    isValidAdsenseClient(adsenseClient) &&
    Boolean(adsenseSlot);

  const activeCustom =
    enabled &&
    !suppressedForRole &&
    provider === 'custom' &&
    isSafeHttps(customUrl) &&
    Boolean(customTitle);

  useEffect(() => {
    if (!activeAdsense || typeof window === 'undefined') return;
    const scriptId = 'ipcraze-adsense-script';
    if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(adsenseClient)}`;
      document.head.appendChild(script);
    }

    const slotKey = `${adsenseClient}:${adsenseSlot}:${placement}`;
    if (pushedSlotRef.current !== slotKey) {
      pushedSlotRef.current = slotKey;
      try {
        window.adsbygoogle = window.adsbygoogle || [];
        window.adsbygoogle.push({});
      } catch {
        // Ad blockers or duplicate pushes fail silently
      }
    }
  }, [activeAdsense, adsenseClient, adsenseSlot, placement]);

  if (!activeAdsense && !activeCustom) {
    return null;
  }

  if (activeAdsense) {
    return (
      <aside
        aria-label="Advertisement"
        className="rounded-xl border border-slate-200/70 dark:border-sky-400/15 bg-white/45 dark:bg-[#070f1d]/40 backdrop-blur-md p-3 shadow-xs"
      >
        <div className="mb-1.5 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500">
          <span>Advertisement</span>
          <span>Supports free hosting</span>
        </div>
        <ins
          className="adsbygoogle block min-h-[90px] w-full overflow-hidden rounded-lg"
          data-ad-client={adsenseClient}
          data-ad-slot={adsenseSlot}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      </aside>
    );
  }

  return (
    <aside
      aria-label="Sponsored partner"
      className="rounded-xl border border-slate-200/75 dark:border-sky-400/20 bg-white/55 dark:bg-[#070f1d]/45 backdrop-blur-md p-4 shadow-xs transition-colors hover:border-orange-300/80 dark:hover:border-orange-400/40"
    >
      <a
        href={customUrl}
        target="_blank"
        rel="noopener noreferrer sponsored"
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3 min-w-0">
          {isSafeHttps(customImage) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={customImage}
              alt={customTitle}
              className="h-11 w-11 shrink-0 rounded-lg border border-slate-200/70 dark:border-slate-700 object-cover"
            />
          ) : (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-orange-500/15 text-[#f05e0c]">
              <Sparkles className="h-5 w-5" />
            </div>
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-orange-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#f05e0c] dark:text-orange-300">
                {customBadge}
              </span>
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {customTitle}
              </span>
            </div>
            {customDesc && (
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                {customDesc}
              </p>
            )}
          </div>
        </div>

        <span className="inline-flex shrink-0 items-center gap-1.5 self-start sm:self-center rounded-lg bg-slate-900 dark:bg-[#f05e0c] px-3.5 py-2 text-xs font-semibold text-white">
          <span>{customCta}</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      </a>
    </aside>
  );
}
