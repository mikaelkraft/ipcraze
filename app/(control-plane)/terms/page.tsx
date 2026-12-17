import type { Metadata } from 'next';
import { buildPageMetadata, SITE_URL } from '@/lib/seo';

const DESCRIPTION =
  'Terms of Service and Acceptable Use Policy for IPcraze — open-source rotating proxy pool, API relay, and multi-tenant key control plane.';

export const metadata: Metadata = buildPageMetadata({
  path: '/terms',
  title: 'Terms & Acceptable Use',
  description: DESCRIPTION,
  keywords: ['ipcraze terms of service', 'proxy acceptable use policy', 'mit license'],
});

const PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'IPcraze — Terms & Acceptable Use',
  url: `${SITE_URL}/terms`,
  description: DESCRIPTION,
  isPartOf: { '@type': 'WebSite', name: 'IPcraze', url: SITE_URL },
};

export default function TermsPage() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }}
    />
  );
}
