import { walkablePaths } from '../../src/world/walkablePaths';
/**
 * map 1.5 walkability check (bundled and run by map-walkable.mjs; no browser).
 *  - every village, landmark spot, 氣象站 and 大天池 lookout is reachable on foot from the harbour spawn
 *    under the new rules (no height cap, ground steeper than 45 degrees only on roads / trails)
 *  - the trails to 氣象站 and 大天池 are walkable end to end
 *  - off-road ground steeper than 45 degrees is blocked
 *  - the slope speed factor falls as the slope rises (1.0 flat, 0.35 at 45 degrees)
 */
import { VILLAGE_DEFS, LANDMARKS, LAKES, FACILITIES, RING_ROAD, CROSS_ROAD } from '../../src/world/layout';
import { grid, GRID_NX, GRID_NZ, TERRAIN_BOX, getHeight, getSlope, WALK_MAX_SLOPE } from '../../src/world/height';
import { canStand, findSafeStand, onRoadOrTrail, slopeFactor, slopeSpeedFactor, onWalkablePad, PLAYER_RADIUS } from '../../src/world/collision';

const fails: string[] = [];
const ok = (cond: boolean, msg: string): void => { if (!cond) fails.push(msg); };
const r1 = (n: number): number => Math.round(n * 10) / 10;

grid();
const spawn = findSafeStand(FACILITIES.harbor.x + 3, FACILITIES.harbor.z, PLAYER_RADIUS);
ok(canStand(spawn.x, spawn.z, PLAYER_RADIUS), `spawn ${r1(spawn.x)},${r1(spawn.z)} is not standable`);

// ---- flood fill from the spawn (0.4 u cells, 8 neighbours, canStand of the player)
const CELL = 0.4;
const { xMin, zMin, xMax, zMax } = TERRAIN_BOX;
const W = Math.ceil((xMax - xMin) / CELL) + 1;
const H = Math.ceil((zMax - zMin) / CELL) + 1;
const seen = new Uint8Array(W * H);
const cx = (i: number): number => xMin + i * CELL;
const cz = (j: number): number => zMin + j * CELL;
const stack: number[] = [Math.round((spawn.z - zMin) / CELL) * W + Math.round((spawn.x - xMin) / CELL)];
seen[stack[0]] = 1;
let reached = 0;
while (stack.length) {
  const k = stack.pop()!;
  reached++;
  const i = k % W, j = (k - i) / W;
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
    if (!di && !dj) continue;
    const ni = i + di, nj = j + dj;
    if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
    const nk = nj * W + ni;
    if (seen[nk]) continue;
    seen[nk] = 2; // tested
    if (!canStand(cx(ni), cz(nj), PLAYER_RADIUS)) continue;
    seen[nk] = 1;
    stack.push(nk);
  }
}
/** distance from (x, z) to the nearest reachable cell (0.4 u resolution), searched out to maxR */
function reachDist(x: number, z: number, maxR = 30): number {
  const ci = Math.round((x - xMin) / CELL), cj = Math.round((z - zMin) / CELL);
  const R = Math.ceil(maxR / CELL);
  let best = Infinity;
  for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
    const i = ci + di, j = cj + dj;
    if (i < 0 || j < 0 || i >= W || j >= H || seen[j * W + i] !== 1) continue;
    best = Math.min(best, Math.hypot(di, dj) * CELL);
  }
  return best;
}
console.log(`flood fill from spawn ${r1(spawn.x)},${r1(spawn.z)}: ${reached} cells (${r1(reached * CELL * CELL)} u^2) reachable`);

const report: string[] = [];
const need = (id: string, x: number, z: number, tol: number): void => {
  const d = reachDist(x, z, Math.max(30, tol + 2));
  report.push(`${id.padEnd(22)} ${r1(x)},${r1(z)} h ${getHeight(x, z).toFixed(1)} nearest reachable ${r1(d)} u`);
  ok(d <= tol, `${id} at ${r1(x)},${r1(z)} is ${r1(d)} u from the nearest reachable ground (limit ${tol})`);
};
for (const v of VILLAGE_DEFS) need(`village ${v.id}`, v.cx, v.cz, 3);
for (const l of LANDMARKS) {
  // sea stacks seen from the shore (the spot is off the beach, in the water): the quest radius is wide there
  const sea = getHeight(l.x, l.z) < 0.15;
  need(`landmark ${l.id}`, l.x, l.z, sea ? 18 : 6);
  if (l.at) need(`landmark ${l.id} (building)`, l.at.x, l.at.z, 6);
}
for (const lk of LAKES) need(`lake ${lk.id} lookout`, lk.view.x, lk.view.z, 4);
const ws = LANDMARKS.find((l) => l.id === 'weather_station')!;
console.log(report.join('\n'));

// ---- trails
const fp = walkablePaths();
const trailLen = (id: string): number => {
  const p = fp.paths.find((q) => q.id === id);
  if (!p) return -1;
  let s = 0;
  for (let i = 1; i < p.pts.length; i++) s += Math.hypot(p.pts[i].x - p.pts[i - 1].x, p.pts[i].z - p.pts[i - 1].z);
  return s;
};
for (const id of ['station:weather_station', 'trail:big_lake']) {
  const p = fp.paths.find((q) => q.id === id);
  ok(!!p, `no footpath ${id} (failed: ${fp.failed.join(', ') || 'none'})`);
  if (!p) continue;
  let bad = 0, hmax = -9, hmin = 99;
  for (const q of p.pts) {
    if (!canStand(q.x, q.z, PLAYER_RADIUS * 0.8)) bad++;
    hmax = Math.max(hmax, getHeight(q.x, q.z)); hmin = Math.min(hmin, getHeight(q.x, q.z));
  }
  ok(bad === 0, `${id}: ${bad} of ${p.pts.length} trail points are not standable`);
  const a = p.pts[0];
  ok(reachDist(a.x, a.z, 4) <= 1.2, `${id}: trail start ${r1(a.x)},${r1(a.z)} is not reachable from the spawn`);
  console.log(`trail ${id}: ${r1(trailLen(id))} u, ${p.pts.length} points, h ${hmin.toFixed(1)}..${hmax.toFixed(1)}, joins ${p.joins}, door ${r1(a.x)},${r1(a.z)}`);
}
console.log(`weather station spot ${ws.x},${ws.z}: ground h ${getHeight(ws.at!.x, ws.at!.z).toFixed(2)} u`);
ok(getHeight(ws.at!.x, ws.at!.z) > 8, '氣象站 should stand high (> 8 u)');

// ---- 45 degree rule: off-road ground steeper than 45 degrees cannot be stood on
let steep = 0, steepBlocked = 0, steepOnTrail = 0, steepOnTrailOk = 0;
const g = grid();
for (let k = 0; k < GRID_NX * GRID_NZ; k += 7) {
  if (g.land[k] < 0.95 || g.h[k] < 0.5) continue;
  const i = k % GRID_NX, j = (k - i) / GRID_NX;
  const x = xMin + (i * (xMax - xMin)) / (GRID_NX - 1), z = zMin + (j * (zMax - zMin)) / (GRID_NZ - 1);
  if (getSlope(x, z) <= WALK_MAX_SLOPE + 0.05 || onWalkablePad(x, z, PLAYER_RADIUS)) continue;
  if (onRoadOrTrail(x, z)) { steepOnTrail++; if (canStand(x, z, PLAYER_RADIUS)) steepOnTrailOk++; continue; }
  steep++;
  if (!canStand(x, z, PLAYER_RADIUS)) steepBlocked++;
}
console.log(`steep (> 45 deg) off-road samples: ${steep}, blocked ${steepBlocked}; on road/trail: ${steepOnTrail}, standable ${steepOnTrailOk}`);
ok(steep > 1000, `too few steep samples (${steep})`);
ok(steepBlocked === steep, `${steep - steepBlocked} of ${steep} steep off-road samples are standable`);

// ---- speed curve
const curve = [0, 0.1, 0.25, 0.5, 0.75, 1.0].map((s) => ({ s, f: slopeFactor(s), road: slopeFactor(s, true) }));
console.log('speed factor by slope (rise/run): ' + curve.map((c) => `${c.s}->${c.f.toFixed(2)}/${c.road.toFixed(2)}`).join('  ') + '   (off-road / road)');
for (let i = 1; i < curve.length; i++) ok(curve[i].f < curve[i - 1].f && curve[i].road < curve[i - 1].road, `speed factor does not fall between slope ${curve[i - 1].s} and ${curve[i].s}`);
ok(curve[0].f === 1 && Math.abs(curve[curve.length - 1].f - 0.35) < 1e-9, 'speed factor must be 1 on flat and 0.35 at 45 degrees');
ok(curve.every((c) => c.road >= c.f), 'roads must not be slower than open ground');
void slopeSpeedFactor;

// ---- numbers for the handoff
let ring = 0;
for (let i = 1; i < RING_ROAD.length; i++) ring += Math.hypot(RING_ROAD[i][0] - RING_ROAD[i - 1][0], RING_ROAD[i][1] - RING_ROAD[i - 1][1]);
let cross = 0;
for (let i = 1; i < CROSS_ROAD.length; i++) cross += Math.hypot(CROSS_ROAD[i][0] - CROSS_ROAD[i - 1][0], CROSS_ROAD[i][1] - CROSS_ROAD[i - 1][1]);
console.log(`ring road ${r1(ring)} u (walk ${r1(ring / 6.2)} s, scooter ${r1(ring / 15.4)} s); cross road ${r1(cross)} u`);

if (fails.length) {
  console.error(`FAIL map-walkable: ${fails.length} problem(s)`);
  for (const f of fails) console.error('  - ' + f);
  process.exitCode = 1;
} else console.log('OK map-walkable');
process.exit(process.exitCode ?? 0);
