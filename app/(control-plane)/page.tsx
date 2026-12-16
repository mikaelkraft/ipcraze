import type { Metadata } from 'next';
import { buildPageMetadata, DEFAULT_DESCRIPTION, SITE_URL } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  path: '/',
  title: 'Live Rotating Proxy Pool & Telemetry',
  description: DEFAULT_DESCRIPTION,
  keywords: [
    'live proxy pool',
    'proxy health telemetry',
    'latency-weighted proxy rotation',
    'socks4 socks5 http proxy pool',
  ],
});

const PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'IPcraze — Live Rotating Proxy Pool & Telemetry',
  url: `${SITE_URL}/`,
  description: DEFAULT_DESCRIPTION,
  isPartOf: {
    '@type': 'WebSite',
    name: 'IPcraze',
    url: SITE_URL,
  },
};

export default function HomePage() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }}
    />
  );
}
