import type { Metadata } from 'next';

export function resolveSiteUrl(): string {
  const raw = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.APP_URL ||
    'https://ipcraze.pages.dev'
  )
    .trim()
    .replace(/\/+$/, '');
  if (!raw) return 'https://ipcraze.pages.dev';
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return 'https://ipcraze.pages.dev';
  }
}

export const SITE_URL = resolveSiteUrl();
export const SITE_NAME = 'IPcraze';
export const DEFAULT_TITLE = 'IPcraze — Self-Hosted Rotating Proxy Pool & Control Plane';
export const DEFAULT_DESCRIPTION =
  'Self-hosted, high-concurrency rotating proxy pool microservice (Python FastAPI & Next.js) with concurrent echo validation, latency-weighted HTTP/SOCKS4/SOCKS5 rotation, sticky exit sessions, instant eviction, and Neon PostgreSQL persistence.';

export const OG_IMAGE_META = {
  url: '/og-image.png',
  width: 1200,
  height: 630,
  alt: 'IPcraze — Rotating Proxy Pool & Control Plane API',
};

export interface PageSeoInput {
  path: string;
  title: string;
  description: string;
  keywords?: string[];
}

export function buildPageMetadata({
  path,
  title,
  description,
  keywords = [],
}: PageSeoInput): Metadata {
  const normalizedPath = path === '/' ? '/' : `/${path.replace(/^\/+|\/+$/g, '')}`;
  const fullUrl = normalizedPath === '/' ? SITE_URL : `${SITE_URL}${normalizedPath}`;
  const socialTitle = normalizedPath === '/' ? DEFAULT_TITLE : `${title} | ${SITE_NAME}`;

  return {
    title: normalizedPath === '/' ? { absolute: DEFAULT_TITLE } : title,
    description,
    keywords: [
      ...keywords,
      'ipcraze',
      'rotating proxy pool',
      'self-hosted proxy',
      'proxy rotator api',
      'http socks5 proxy',
    ],
    alternates: {
      canonical: normalizedPath,
    },
    openGraph: {
      type: 'website',
      url: fullUrl,
      siteName: SITE_NAME,
      title: socialTitle,
      description,
      locale: 'en_US',
      images: [OG_IMAGE_META],
    },
    twitter: {
      card: 'summary_large_image',
      creator: '@mikaelkraft',
      title: socialTitle,
      description,
      images: ['/og-image.png'],
    },
  };
}
