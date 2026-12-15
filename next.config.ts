import type { NextConfig } from 'next';

export default function createNextConfig(phase: string): NextConfig {
  const isStaticExport = process.env.STATIC_EXPORT === 'true';

  return {
    distDir: phase === 'phase-development-server' ? '.next-dev' : '.next',
    ...(isStaticExport ? { output: 'export' as const } : {}),
    reactStrictMode: true,
    typescript: {
      ignoreBuildErrors: false,
    },
    images: {
      unoptimized: isStaticExport,
      remotePatterns: [
        {
          protocol: 'https',
          hostname: 'picsum.photos',
          port: '',
          pathname: '/**',
        },
      ],
    },
    transpilePackages: ['motion'],
  };
}
