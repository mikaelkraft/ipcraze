import type { Metadata } from 'next';
import { buildPageMetadata, SITE_URL } from '@/lib/seo';

const DESCRIPTION =
  'Complete IPcraze REST API documentation for external applications and AI coding agents. Wire IPCRAZE_API_BASE and IPCRAZE_API_KEY in TypeScript, Python, or cURL to relay, lease, and evict rotating proxies.';

export const metadata: Metadata = buildPageMetadata({
  path: '/docs',
  title: 'API Documentation — Developers & AI Agents',
  description: DESCRIPTION,
  keywords: [
    'proxy pool api documentation',
    'ai agent proxy integration',
    'rotating proxy rest api',
    'typescript python proxy sdk',
    'ipcraze api docs',
  ],
});

const PAGE_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  headline: 'IPcraze API Documentation — Developer & AI Agent Integration',
  url: `${SITE_URL}/docs`,
  description: DESCRIPTION,
  author: {
    '@type': 'Person',
    name: 'Mikael Kraft',
    url: 'https://x.com/mikaelkraft',
  },
  about: {
    '@type': 'WebAPI',
    name: 'IPcraze Rotating Proxy Pool REST API',
    documentation: `${SITE_URL}/docs`,
  },
};

export default function DocsPage() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }}
    />
  );
}
