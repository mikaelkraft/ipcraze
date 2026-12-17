import type { Metadata } from 'next';
import { buildPageMetadata, SITE_URL } from '@/lib/seo';

const DESCRIPTION =
  'Operator and Software Warranty Disclaimer for IPcraze rotating proxy pool, third-party public proxies, and self-hosted deployments.';

export const metadata: Metadata = buildPageMetadata({
  path: '/disclaimer',
  title: 'Operator Disclaimer',
  description: DESCRIPTION,
  keywords: ['ipcraze disclaimer', 'proxy security disclaimer', 'open source warranty'],
});

const PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'IPcraze — Operator Disclaimer',
  url: `${SITE_URL}/disclaimer`,
  description: DESCRIPTION,
  isPartOf: { '@type': 'WebSite', name: 'IPcraze', url: SITE_URL },
};

export default function DisclaimerPage() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }}
    />
  );
}
