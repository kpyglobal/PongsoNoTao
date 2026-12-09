// r6-p1: node only. Bundles onboarding-reach.entry.ts with esbuild and runs it (exit 1 on a broken rule).
// Usage (from source/): node scripts/checks/onboarding-reach.mjs   (UPDATE_BASELINE=1 rewrites the never-reached baseline)
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(HERE, '../map-1.5/.build');
fs.mkdirSync(OUT_DIR, { recursive: true });
const outfile = path.join(OUT_DIR, 'onboarding-reach.bundle.mjs');
await build({
  entryPoints: [path.join(HERE, 'onboarding-reach.entry.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  logLevel: 'warning',
});
await import(pathToFileURL(outfile).href);
