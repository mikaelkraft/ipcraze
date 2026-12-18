#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, '..');
const repoRoot = resolve(pkgRoot, '../..');
const distDir = resolve(pkgRoot, 'dist');

function findTsc() {
  const candidates = [
    resolve(pkgRoot, 'node_modules/typescript/bin/tsc'),
    resolve(repoRoot, 'node_modules/typescript/bin/tsc'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const tscBin = findTsc();
if (!tscBin) {
  console.error('Could not locate TypeScript compiler (tsc). Run `npm install` in the repository root first.');
  process.exit(1);
}

rmSync(distDir, { recursive: true, force: true });
mkdirSync(resolve(distDir, 'esm'), { recursive: true });
mkdirSync(resolve(distDir, 'cjs'), { recursive: true });

execFileSync(process.execPath, [tscBin, '-p', resolve(pkgRoot, 'tsconfig.esm.json')], {
  cwd: pkgRoot,
  stdio: 'inherit',
});

execFileSync(process.execPath, [tscBin, '-p', resolve(pkgRoot, 'tsconfig.cjs.json')], {
  cwd: pkgRoot,
  stdio: 'inherit',
});

writeFileSync(resolve(distDir, 'esm/package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n');
writeFileSync(resolve(distDir, 'cjs/package.json'), JSON.stringify({ type: 'commonjs' }, null, 2) + '\n');

const cliPath = resolve(distDir, 'esm/cli.js');
if (existsSync(cliPath)) {
  chmodSync(cliPath, 0o755);
}

console.log('Built ipcraze SDK (ESM + CJS + types + CLI) in dist/');
