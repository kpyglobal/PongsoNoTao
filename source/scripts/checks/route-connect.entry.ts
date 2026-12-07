/**
 * playfix r2 F4 (node only, no browser): the routes the playtests reported as walls / pockets all have a real walking
 * route on the collision grid: walkRoute() finds a path between each listed pair, the path really is standable end to
 * end, and fast-travel landings are in the main connected ground (not a pocket).
 */
import { VILLAGE_DEFS, LANDMARKS, FACILITIES } from '../../src/world/layout';
import { grid, getHeight } from '../../src/world/height';
import { canStand, findSafeStand, PLAYER_RADIUS } from '../../src/world/collision';
import { walkRoute, lineClear, openArea, roomyStand } from '../../src/systems/walkRoute';
import placesJson from '../../content/places.json';
import ui from '../../content/ui.json';

grid();
const fails: string[] = [];
const r1 = (n: number): number => Math.round(n * 10) / 10;
const harbor = findSafeStand(FACILITIES.harbor.x + 3, FACILITIES.harbor.z, PLAYER_RADIUS);
const village = (id: string): { x: number; z: number } => { const v = VILLAGE_DEFS.find((q) => q.id === id)!; return { x: v.cx, z: v.cz }; };
const lm = (id: string): { x: number; z: number } => { const l = LANDMARKS.find((q) => q.id === id); if (!l) throw new Error(`no landmark ${id}`); return { x: l.x, z: l.z }; };

const pairs: [string, { x: number; z: number }, { x: number; z: number }][] = [
  ['青青草原 → 大森山 spot (T3)', { x: 80, z: 102 }, { x: 86.6, z: 87.2 }],
  ['開元港 → 大森山 spot (T3)', harbor, { x: 86.6, z: 87.2 }],
  ['野銀 → 野銀水芋田 (R1 / M6)', village('ivalino'), { x: 15, z: 17 }],
  ['紅頭 → 野銀水芋田 (R1)', village('imorod'), { x: 15, z: 17 }],
  ['椰油 → 朗島', village('yayo'), village('iraraley')],
  ['朗島 → 坦克岩 (D1)', village('iraraley'), lm('tank_rock')],
  ['開元港 → 坦克岩 (D1)', harbor, lm('tank_rock')],
  ['紅頭 → 虎頭坡 (A4)', village('imorod'), (placesJson as unknown as { places: Record<string, { x: number; z: number }> }).places.hutou_slope],
  ['紅頭 → 紅頭山 (A4)', village('imorod'), lm('hongtoushan')],
  ['開元港 → 東清', harbor, village('iranmeylek')],
  ['朗島 → 朗島 church terrace', village('iraraley'), { x: village('iraraley').x + 6, z: village('iraraley').z }],
];
for (const [name, a0, b0] of pairs) {
  const a = findSafeStand(a0.x, a0.z, PLAYER_RADIUS);
  const b = b0;
  const p = walkRoute(a, b, 2.5, 400000);
  if (!p) { fails.push(`${name}: no walking route (${r1(a.x)},${r1(a.z)} → ${r1(b.x)},${r1(b.z)})`); console.log(`NOROUTE ${name}`); continue; }
  let len = 0;
  for (let i = 1; i < p.length; i++) len += Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z);
  const badIdx = p.map((_, i) => i).filter((i) => i > 0 && !lineClear(p[i - 1], p[i]));
  const bad = badIdx.length;
  if (bad) console.log('  bad legs at', badIdx.join(','), 'of', p.length, JSON.stringify(badIdx.map((i) => [p[i - 1], p[i]].map((q) => [r1(q.x), r1(q.z)]))));
  console.log(`ok ${name}: ${r1(len)} m, ${p.length} points, ${bad} blocked legs`);
  if (bad) fails.push(`${name}: ${bad} route legs are not standable`);
}
// fast-travel landings: reachable from the harbour AND not a pocket (a flood within 14 m of the landing must cover real ground)
const places = (placesJson as unknown as { places: Record<string, { x: number; z: number }> }).places;
for (const t of (ui as unknown as { travel: { id: string; landmark?: boolean }[] }).travel) {
  const pt = t.landmark ? LANDMARKS.find((l) => l.id === t.id) : places[t.id];
  if (!pt) continue;
  const land = roomyStand(findSafeStand(pt.x, pt.z + 2.2, PLAYER_RADIUS));
  const region = openArea(land);
  const route = walkRoute(harbor, land, 2.5, 400000);
  console.log(`landing ${t.id.padEnd(12)} ${r1(land.x)},${r1(land.z)} open ground within 14 m: ${region} m2, route from harbour: ${route ? 'yes' : 'NO'}`);
  if (!route) fails.push(`landing ${t.id}: no walking route from the harbour`);
  if (region < 120) fails.push(`landing ${t.id}: only ${region} m2 of open ground around the landing (pocket)`);
}
void getHeight;
if (fails.length) { console.error(`FAIL route-connect: ${fails.length}`); for (const f of fails) console.error('  - ' + f); process.exitCode = 1; } else console.log('OK route-connect');
