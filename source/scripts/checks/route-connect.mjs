// map 1.5 walkability check: node only (no browser, no dist/). Bundles route-connect.entry.ts with esbuild and runs it.
// Usage (from source/): node scripts/checks/map-walkable.mjs      exit 1 when a rule is broken
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(HERE, '../map-1.5/.build');
fs.mkdirSync(OUT_DIR, { recursive: true });
const outfile = path.join(OUT_DIR, 'route-connect.bundle.mjs');
await build({
  entryPoints: [path.join(HERE, 'route-connect.entry.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  logLevel: 'warning',
});
await import(pathToFileURL(outfile).href);
// r3e: the bundled world code opens a MessageChannel (src/core/frame.ts yield helper) that keeps node alive after the entry is done;
// the entry has finished (top-level await included) once import() resolves, so leave with the exit code it set.
process.exit(process.exitCode ?? 0);
