import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'IPcraze — Rotating Proxy Pool & Control Plane',
    short_name: 'IPcraze',
    description:
      'Self-hosted rotating proxy pool microservice in Python FastAPI and Next.js with concurrent echo validation, latency-weighted rotation, and instant eviction.',
    start_url: '/',
    display: 'standalone',
    background_color: '#090d16',
    theme_color: '#f97316',
    icons: [
      {
        src: '/ipcraze-logo-dark.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
}
