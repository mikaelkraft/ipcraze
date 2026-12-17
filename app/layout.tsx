import type { Metadata, Viewport } from 'next';
import {
  Plus_Jakarta_Sans,
  Public_Sans,
  Noto_Sans_Mono,
  Syne,
} from 'next/font/google';
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  OG_IMAGE_META,
  SITE_NAME,
  SITE_URL,
} from '@/lib/seo';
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

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#050b14' },
    { media: '(prefers-color-scheme: light)', color: '#f8fafc' },
  ],
  width: 'device-width',
  initialScale: 1,
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: DEFAULT_TITLE,
    template: '%s | IPcraze',
  },
  description: DEFAULT_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    'rotating proxy pool',
    'self-hosted proxy',
    'proxy rotator',
    'fastapi proxy microservice',
    'socks5 proxy pool',
    'http connect proxy gateway',
    'proxy validator',
    'web scraping proxy api',
    'ai agent proxy api',
    'ipcraze',
    'open source proxy manager',
  ],
  authors: [{ name: 'Mikael Kraft', url: 'https://x.com/mikaelkraft' }],
  creator: 'Mikael Kraft',
  publisher: SITE_NAME,
  category: 'technology',
  alternates: {
    canonical: '/',
  },
  icons: {
    icon: [
      { url: '/favicon.svg?v=2', type: 'image/svg+xml' },
      { url: '/favicon-32x32.png?v=2', type: 'image/png', sizes: '32x32' },
      { url: '/favicon-16x16.png?v=2', type: 'image/png', sizes: '16x16' },
      { url: '/favicon.ico?v=2', sizes: 'any' },
      { url: '/icon-192.png?v=2', type: 'image/png', sizes: '192x192' },
    ],
    shortcut: ['/favicon.ico?v=2'],
    apple: [{ url: '/apple-touch-icon.png?v=2', sizes: '180x180', type: 'image/png' }],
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
    siteName: SITE_NAME,
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    locale: 'en_US',
    images: [OG_IMAGE_META],
  },
  twitter: {
    card: 'summary_large_image',
    creator: '@mikaelkraft',
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

const JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      name: SITE_NAME,
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Linux, macOS, Windows, Docker',
      url: SITE_URL,
      image: `${SITE_URL}/og-image.png`,
      description: DEFAULT_DESCRIPTION,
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
    },
    {
      '@type': 'WebSite',
      name: SITE_NAME,
      url: SITE_URL,
      description: DEFAULT_DESCRIPTION,
    },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${publicSans.variable} ${notoSansMono.variable} ${syne.variable}`}
    >
      <body
        className="bg-slate-50 dark:bg-[#050b14] text-slate-900 dark:text-slate-100 font-sans antialiased selection:bg-orange-100 selection:text-orange-950 dark:selection:bg-orange-900/50 dark:selection:text-orange-100"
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
