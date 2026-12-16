import type { Metadata } from 'next';
import { buildPageMetadata, SITE_URL } from '@/lib/seo';

const DESCRIPTION =
  'Manage IPcraze tenant workspaces, issue and rotate Bearer API keys, configure rate limits, unlock admin controls, and recover tenant access.';

export const metadata: Metadata = buildPageMetadata({
  path: '/tenants',
  title: 'Tenants & API Keys',
  description: DESCRIPTION,
  keywords: [
    'proxy api keys',
    'multi-tenant proxy pool',
    'bearer token proxy auth',
    'proxy team access',
  ],
});

const PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'IPcraze — Tenants & API Keys',
  url: `${SITE_URL}/tenants`,
  description: DESCRIPTION,
  isPartOf: { '@type': 'WebSite', name: 'IPcraze', url: SITE_URL },
};

export default function TenantsPage() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }}
    />
  );
}
