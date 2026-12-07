/**
 * Map 1.5× integration numbers (read-only). Bundled with esbuild and run by `npm --prefix source run map-1.5:stats`.
 * Prints: outline vs outline-1.5.json, island bbox, ring road length, village distances, landmark heights, slope stats.
 */
import fs from 'node:fs';
import { LANYU_OUTLINE, MAP_SCALE, OUTLINE_SCALE } from '../../src/world/outline';
import { VILLAGE_DEFS, villageExtent, GIVE_WAY_LOG, RING_ROAD, CROSS_ROAD, LANDMARKS, LAKES, FACILITIES, JIMAGAOD } from '../../src/world/layout';
import { grid, GRID_NX, GRID_NZ, TERRAIN_BOX, getHeight, getSlope, sample, distToRing } from '../../src/world/height';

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

// ---- live layout vs layout-table.json "proposed" (rows the live code positions by the same ids)
{
  const rows = JSON.parse(fs.readFileSync('scripts/map-1.5/layout-table.json', 'utf8')).rows as { id: string; kind: string; prop_x: number | null; prop_z: number | null }[];
  const live = new Map<string, { x: number; z: number }>();
  for (const v of VILLAGE_DEFS) live.set(v.id, { x: v.cx, z: v.cz });
  for (const l of LANDMARKS) live.set(l.id, l.build === 'station' && l.at ? l.at : { x: l.x, z: l.z });
  for (const l of LAKES) live.set(l.id, { x: l.x, z: l.z });
  live.set('jimagaod', JIMAGAOD);
  live.set('harbor', FACILITIES.harbor);
  live.set('clinic', FACILITIES.clinic);
  live.set('airport', FACILITIES.terminal);
  const places = JSON.parse(fs.readFileSync('content/places.json', 'utf8')).places as Record<string, { x: number; z: number }>;
  for (const [id, p] of Object.entries(places)) if (!live.has(id)) live.set(id, p);
  const full = JSON.parse(fs.readFileSync('scripts/map-1.5/layout-table.json', 'utf8')).rows as { id: string; cur_x: number | null; cur_z: number | null }[];
  console.log('| id | before (1.4x) | after (2.1x) | moved u |\n|---|---|---|---|');
  for (const r of full) {
    const p = live.get(r.id);
    if (!p || r.cur_x == null || r.cur_z == null || r.id.startsWith('ps_')) continue;
    console.log(`| ${r.id} | ${r.cur_x}, ${r.cur_z} | ${r1(p.x)}, ${r1(p.z)} | ${r1(Math.hypot(p.x - r.cur_x, p.z - r.cur_z))} |`);
  }
  console.log('layout vs table (|delta| > 0.6 u):');
  for (const r of rows) {
    const p = live.get(r.id);
    if (!p || r.prop_x == null || r.prop_z == null) continue;
    const d = Math.hypot(p.x - r.prop_x, p.z - r.prop_z);
    if (d > 0.6) console.log(`  ${r.id.padEnd(16)} live ${r1(p.x)},${r1(p.z)}  table ${r.prop_x},${r.prop_z}  off ${r1(d)} u`);
  }
}
// ---- rocks / built landmarks vs the road lines (road half width 1.6 = ROAD_CLEARANCE)
{
  console.log('rock / landmark vs road (overlap > 0 means they collide):');
  for (const l of LANDMARKS) {
    const discs: { x: number; z: number; r: number }[] = [];
    if (l.rock) {
      const k = l.rock;
      if (k.arch) { const c = Math.cos(k.yaw), sn = Math.sin(k.yaw); for (const s of [-1, 1]) discs.push({ x: k.x + c * s * k.len * 0.36, z: k.z + sn * s * k.len * 0.36, r: k.len * 0.2 + 0.4 }); }
      else discs.push({ x: k.x, z: k.z, r: Math.min(1.6, k.len * 0.32 + 0.4) });
    }
    if (l.at) discs.push({ x: l.at.x, z: l.at.z, r: l.build === 'station' ? 1.9 : 1.3 });
    for (const d of discs) {
      const ov = d.r + 1.6 - distToRing(d.x, d.z);
      if (ov > -1) console.log(`  ${l.id.padEnd(16)} disc ${r1(d.x)},${r1(d.z)} r ${r1(d.r)}  road dist ${r1(distToRing(d.x, d.z))}  overlap ${r1(ov)}`);
    }
  }
  for (const l of LAKES) console.log(`  lake ${l.id} road dist ${r1(distToRing(l.x, l.z))} (r ${l.r})`);
}
{
  console.log('give-way log (rock/landmark vs road, half each): ' + JSON.stringify(GIVE_WAY_LOG));
  console.log('village frames + cross road:');
  for (const id of ['imorod', 'ivalino', 'iratay']) { const v = VILLAGE_DEFS.find((d) => d.id === id)!; console.log(`  ${id} c ${r1(v.cx)},${r1(v.cz)} f ${v.fx.toFixed(2)},${v.fz.toFixed(2)} ext ${JSON.stringify(villageExtent(v))}`); }
  console.log('  cross ' + CROSS_ROAD.filter((_, i) => i % 6 === 0).map(([x, z]) => `${r1(x)},${r1(z)}`).join(' | '));
}
process.exit(0);
