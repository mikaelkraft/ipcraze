import type { Metadata } from 'next';
import { buildPageMetadata, SITE_URL } from '@/lib/seo';

const DESCRIPTION =
  'Privacy Policy, credential hashing, Neon PostgreSQL storage, zero payload logging, and advertising/cookies disclosure for IPcraze.';

export const metadata: Metadata = buildPageMetadata({
  path: '/privacy',
  title: 'Privacy Policy & Cookies',
  description: DESCRIPTION,
  keywords: ['ipcraze privacy policy', 'proxy data retention', 'cookies and ads disclosure'],
});

const PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'IPcraze — Privacy Policy & Cookies',
  url: `${SITE_URL}/privacy`,
  description: DESCRIPTION,
  isPartOf: { '@type': 'WebSite', name: 'IPcraze', url: SITE_URL },
};

export default function PrivacyPage() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }}
    />
  );
}
