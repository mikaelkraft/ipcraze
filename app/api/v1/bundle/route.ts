import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import type { BundleFile } from '@/lib/proxy-pool-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BUNDLE_FILES: Array<{ relPath: string; language: string }> = [
  { relPath: 'proxy_service/pyproject.toml', language: 'toml' },
  { relPath: 'proxy_service/ipcraze/__init__.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/__main__.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/cli.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/main.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/pool.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/gateway.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/security.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/storage.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/notifications.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/models.py', language: 'python' },
  { relPath: 'proxy_service/ipcraze/config.py', language: 'python' },
  { relPath: 'proxy_service/tests/test_pool.py', language: 'python' },
  { relPath: 'proxy_service/requirements.txt', language: 'text' },
  { relPath: 'proxy_service/Dockerfile', language: 'dockerfile' },
  { relPath: 'proxy_service/.env.example', language: 'text' },
  { relPath: 'proxy_service/LICENSE', language: 'text' },
];

export async function GET() {
  const root = process.cwd();
  const files: BundleFile[] = [];

  for (const item of BUNDLE_FILES) {
    try {
      const content = await fs.readFile(path.join(root, item.relPath), 'utf8');
      files.push({
        path: item.relPath,
        language: item.language,
        content,
      });
    } catch {
      // Skip missing file gracefully
    }
  }

  return NextResponse.json({ files });
}
