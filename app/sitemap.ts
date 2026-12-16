import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

function resolveSiteUrl(): string {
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

const SITE_URL = resolveSiteUrl();

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: `${SITE_URL}/`,
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 1,
    },
  ];
}
