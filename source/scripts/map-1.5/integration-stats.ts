/**
 * Map 1.5× integration numbers (read-only). Bundled with esbuild and run by `npm --prefix source run map-1.5:stats`.
 * Prints: outline vs outline-1.5.json, island bbox, ring road length, village distances, landmark heights, slope stats.
 */
import fs from 'node:fs';
import { LANYU_OUTLINE, MAP_SCALE, OUTLINE_SCALE } from '../../src/world/outline';
import { VILLAGE_DEFS, RING_ROAD, CROSS_ROAD, LANDMARKS, LAKES, FACILITIES, JIMAGAOD } from '../../src/world/layout';
import { grid, GRID_NX, GRID_NZ, TERRAIN_BOX, getHeight, getSlope, sample } from '../../src/world/height';

const r1 = (n: number): number => Math.round(n * 10) / 10;
const polyLen = (pts: readonly (readonly number[])[]): number => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };

console.log(`MAP_SCALE ${MAP_SCALE}  u/km ${OUTLINE_SCALE.toFixed(2)}`);
// outline vs outline-1.5.json
const ref = JSON.parse(fs.readFileSync('scripts/map-1.5/outline-1.5.json', 'utf8')).xz as number[];
let maxD = 0;
for (let i = 0; i < LANYU_OUTLINE.length; i++) maxD = Math.max(maxD, Math.abs(LANYU_OUTLINE[i] - ref[i]));
console.log(`outline points ${LANYU_OUTLINE.length / 2} vs json ${ref.length / 2}; max |diff| ${maxD.toFixed(3)} u`);
let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
for (let i = 0; i < LANYU_OUTLINE.length; i += 2) { x0 = Math.min(x0, LANYU_OUTLINE[i]); x1 = Math.max(x1, LANYU_OUTLINE[i]); z0 = Math.min(z0, LANYU_OUTLINE[i + 1]); z1 = Math.max(z1, LANYU_OUTLINE[i + 1]); }
console.log(`island bbox x ${r1(x0)}..${r1(x1)}  z ${r1(z0)}..${r1(z1)}  (${r1(x1 - x0)} x ${r1(z1 - z0)} u)`);
console.log(`TERRAIN_BOX ${JSON.stringify(TERRAIN_BOX)}  grid ${GRID_NX} x ${GRID_NZ} = ${GRID_NX * GRID_NZ} cells`);

const t0 = Date.now();
const g = grid();
console.log(`grid() built in ${Date.now() - t0} ms`);

const ringLen = polyLen(RING_ROAD);
console.log(`ring road ${r1(ringLen)} u  (walk ~${r1(ringLen / 6.2)} s at 6.2 u/s)  cross road ${r1(polyLen(CROSS_ROAD))} u`);
console.log('villages (cx, cz, h):');
for (const v of VILLAGE_DEFS) console.log(`  ${v.id.padEnd(11)} ${r1(v.cx)}, ${r1(v.cz)}  h ${getHeight(v.cx, v.cz).toFixed(2)}`);
for (let i = 0; i < VILLAGE_DEFS.length; i++) {
  const a = VILLAGE_DEFS[i], b = VILLAGE_DEFS[(i + 1) % VILLAGE_DEFS.length];
  console.log(`  ${a.id} -> ${b.id}: ${r1(Math.hypot(a.cx - b.cx, a.cz - b.cz))} u`);
}
console.log('landmarks (x, z, ground h, slope):');
for (const l of LANDMARKS) console.log(`  ${l.id.padEnd(16)} ${l.x}, ${l.z}  stand h ${getHeight(l.x, l.z).toFixed(2)}${l.at ? `  at ${l.at.x},${l.at.z} h ${getHeight(l.at.x, l.at.z).toFixed(2)}` : ''}${l.rock ? `  rock ${r1(l.rock.x)},${r1(l.rock.z)}` : ''}`);
for (const l of LAKES) console.log(`  ${l.id.padEnd(16)} ${r1(l.x)}, ${r1(l.z)} r ${l.r}  h ${getHeight(l.x, l.z).toFixed(2)}  view ${l.view.x},${l.view.z}`);
console.log(`facilities: harbor ${r1(FACILITIES.harbor.x)},${r1(FACILITIES.harbor.z)}  clinic ${r1(FACILITIES.clinic.x)},${r1(FACILITIES.clinic.z)}  runway ${r1(FACILITIES.runway.x)},${r1(FACILITIES.runway.z)}  jimagaod ${JIMAGAOD.x},${JIMAGAOD.z}`);

// slope stats on land (cells above 0.3 u)
let land = 0, s30 = 0, s45 = 0, s60 = 0, hmax = 0;
for (let k = 0; k < GRID_NX * GRID_NZ; k++) {
  if (g.land[k] < 0.9 || g.h[k] < 0.3) continue;
  land++;
  if (g.slope[k] > Math.tan((30 * Math.PI) / 180)) s30++;
  if (g.slope[k] > 1) s45++;
  if (g.slope[k] > Math.tan((60 * Math.PI) / 180)) s60++;
  hmax = Math.max(hmax, g.h[k]);
}
console.log(`land cells ${land}; slope > 30deg ${(100 * s30 / land).toFixed(1)}%  > 45deg ${(100 * s45 / land).toFixed(1)}%  > 60deg ${(100 * s60 / land).toFixed(1)}%  max h ${hmax.toFixed(2)}`);
console.log(`sample at weather station area: ${JSON.stringify(sample(20.2, 17.8))}`);
void getSlope;
