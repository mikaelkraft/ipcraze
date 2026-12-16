import type { Metadata } from 'next';
import { buildPageMetadata, SITE_URL } from '@/lib/seo';

const DESCRIPTION =
  'Configure IPcraze proxy harvester sources, concurrent echo validation thresholds, latency ceilings, automatic eviction policies, and Telegram/webhook alerts.';

export const metadata: Metadata = buildPageMetadata({
  path: '/config',
  title: 'Pipeline Configuration',
  description: DESCRIPTION,
  keywords: [
    'proxy pipeline config',
    'proxy validator settings',
    'proxy source harvester',
    'echo validation engine',
  ],
});

const PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'IPcraze — Pipeline Configuration',
  url: `${SITE_URL}/config`,
  description: DESCRIPTION,
  isPartOf: { '@type': 'WebSite', name: 'IPcraze', url: SITE_URL },
};

export default function ConfigPage() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }}
    />
  );
}
