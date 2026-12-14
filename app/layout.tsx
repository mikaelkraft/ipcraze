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

export const metadata: Metadata = {
  title: 'IPcraze — Rotating Proxy Pool & Control Plane',
  description:
    'Self-hosted rotating proxy pool microservice in Python FastAPI with concurrent echo validation, latency-weighted rotation, instant eviction, and Next.js control plane.',
  openGraph: {
    title: 'IPcraze — Rotating Proxy Pool & Control Plane',
    description:
      'Self-hosted rotating proxy pool microservice in Python FastAPI with concurrent echo validation, latency-weighted rotation, instant eviction, and Next.js control plane.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'IPcraze — Rotating Proxy Pool & Control Plane',
    description:
      'Self-hosted rotating proxy pool microservice in Python FastAPI with concurrent echo validation, latency-weighted rotation, and instant eviction.',
  },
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
        {children}
      </body>
    </html>
  );
}
