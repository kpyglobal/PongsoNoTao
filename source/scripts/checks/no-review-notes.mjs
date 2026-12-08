// playfix r3 N1: node only. Bundles no-review-notes.entry.ts with esbuild and runs it.
// Usage (from source/): node scripts/checks/map-walkable.mjs      exit 1 when a rule is broken
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(HERE, '../map-1.5/.build');
fs.mkdirSync(OUT_DIR, { recursive: true });
const outfile = path.join(OUT_DIR, 'no-review-notes.bundle.mjs');
await build({
  entryPoints: [path.join(HERE, 'no-review-notes.entry.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  logLevel: 'warning',
});
await import(pathToFileURL(outfile).href);
