// r6-p0 C1/C5: node only. Bundles item-sources.entry.ts with esbuild and runs it. Exit 1 when a rule is broken.
// Usage (from source/): node scripts/checks/item-sources.mjs
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(HERE, '../map-1.5/.build');
fs.mkdirSync(OUT_DIR, { recursive: true });
const outfile = path.join(OUT_DIR, 'item-sources.bundle.mjs');
await build({
  entryPoints: [path.join(HERE, 'item-sources.entry.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  logLevel: 'warning',
});
await import(pathToFileURL(outfile).href);
