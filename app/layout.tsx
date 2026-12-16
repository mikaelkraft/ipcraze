import type { Metadata } from 'next';
import {
  Plus_Jakarta_Sans,
  Public_Sans,
  Noto_Sans_Mono,
  Syne,
} from 'next/font/google';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-display',
});

const publicSans = Public_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-sans',
});

const notoSansMono = Noto_Sans_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
});

const syne = Syne({
  subsets: ['latin'],
  weight: ['700', '800'],
  variable: '--font-brand',
});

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

const SITE_TITLE = 'IPcraze — Self-Hosted Rotating Proxy Pool & Control Plane';
const SITE_DESCRIPTION =
  'Self-hosted, high-concurrency rotating proxy pool microservice (Python FastAPI & Next.js) with concurrent echo validation, latency-weighted HTTP/SOCKS4/SOCKS5 rotation, sticky exit sessions, instant eviction, and Neon PostgreSQL persistence.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: '%s | IPcraze',
  },
  description: SITE_DESCRIPTION,
  applicationName: 'IPcraze',
  keywords: [
    'rotating proxy pool',
    'self-hosted proxy',
    'proxy rotator',
    'fastapi proxy microservice',
    'socks5 proxy pool',
    'http connect proxy gateway',
    'proxy validator',
    'web scraping proxy api',
    'ipcraze',
    'open source proxy manager',
  ],
  authors: [{ name: 'Mikael Kraft', url: 'https://x.com/mikaelkraft' }],
  creator: 'Mikael Kraft',
  publisher: 'IPcraze',
  category: 'technology',
  alternates: {
    canonical: '/',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  openGraph: {
    type: 'website',
    url: SITE_URL,
    siteName: 'IPcraze',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    locale: 'en_US',
    images: [
      {
        url: '/ipcraze-logo-dark.svg',
        width: 1200,
        height: 630,
        alt: 'IPcraze — Rotating Proxy Pool & Control Plane',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    creator: '@mikaelkraft',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ['/ipcraze-logo-dark.svg'],
  },
};

const JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'IPcraze',
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'Linux, macOS, Windows, Docker',
  url: SITE_URL,
  description: SITE_DESCRIPTION,
  license: 'https://opensource.org/licenses/MIT',
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
  },
  author: {
    '@type': 'Person',
    name: 'Mikael Kraft',
    url: 'https://x.com/mikaelkraft',
  },
  codeRepository: 'https://github.com/mikaelkraft/ipcraze',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${publicSans.variable} ${notoSansMono.variable} ${syne.variable}`}
    >
      <body
        className="bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-slate-100 font-sans antialiased selection:bg-orange-100 selection:text-orange-950 dark:selection:bg-orange-900/50 dark:selection:text-orange-100"
        suppressHydrationWarning
      >
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
        />
        {children}
      </body>
    </html>
  );
}
