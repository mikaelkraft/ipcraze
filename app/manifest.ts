import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'IPcraze — Rotating Proxy Pool & Control Plane',
    short_name: 'IPcraze',
    description:
      'Self-hosted rotating proxy pool microservice in Python FastAPI and Next.js with concurrent echo validation, latency-weighted rotation, sticky sessions, and AI-agent-ready REST API.',
    start_url: '/',
    display: 'standalone',
    background_color: '#050b14',
    theme_color: '#f05e0c',
    icons: [
      {
        src: '/icon-192.png?v=2',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png?v=2',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/favicon.svg?v=2',
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
}
