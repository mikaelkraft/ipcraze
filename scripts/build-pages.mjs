import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = process.cwd();
const stashDir = path.join(root, '.pages-export-stash');
const itemsToStash = [
  { src: path.join(root, 'app', 'api'), dest: path.join(stashDir, 'api') },
  { src: path.join(root, 'proxy.ts'), dest: path.join(stashDir, 'proxy.ts') },
  { src: path.join(root, 'middleware.ts'), dest: path.join(stashDir, 'middleware.ts') },
];

const moved = [];

function restoreAll() {
  for (const entry of moved.reverse()) {
    if (fs.existsSync(entry.dest)) {
      fs.renameSync(entry.dest, entry.src);
    }
  }
  if (fs.existsSync(stashDir)) {
    fs.rmSync(stashDir, { recursive: true, force: true });
  }
}

process.on('SIGINT', () => {
  restoreAll();
  process.exit(130);
});
process.on('SIGTERM', () => {
  restoreAll();
  process.exit(143);
});

try {
  fs.mkdirSync(stashDir, { recursive: true });
  for (const entry of itemsToStash) {
    if (fs.existsSync(entry.src)) {
      fs.renameSync(entry.src, entry.dest);
      moved.push(entry);
    }
  }

  execSync('npx next build', {
    stdio: 'inherit',
    env: {
      ...process.env,
      STATIC_EXPORT: 'true',
    },
  });
} finally {
  restoreAll();
}
