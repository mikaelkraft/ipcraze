import type { Metadata } from 'next';
import { buildPageMetadata, SITE_URL } from '@/lib/seo';

const DESCRIPTION =
  'Execute live proxied HTTP requests through IPcraze rotating proxy pools with sticky exit sessions, protocol filters (HTTP/SOCKS4/SOCKS5), country targeting, and instant eviction.';

export const metadata: Metadata = buildPageMetadata({
  path: '/relay',
  title: 'API Relay Tester',
  description: DESCRIPTION,
  keywords: [
    'proxy relay tester',
    'http proxy api console',
    'sticky session proxy test',
    'rotating ip relay',
  ],
});

const PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'IPcraze — API Relay Tester',
  url: `${SITE_URL}/relay`,
  description: DESCRIPTION,
  isPartOf: { '@type': 'WebSite', name: 'IPcraze', url: SITE_URL },
};

export default function RelayPage() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }}
    />
  );
}
