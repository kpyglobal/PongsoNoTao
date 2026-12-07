/**
 * playfix r2 F4 (node only, no browser): the routes the playtests reported as walls / pockets all have a real walking
 * route on the collision grid: walkRoute() finds a path between each listed pair, the path really is standable end to
 * end, and fast-travel landings are in the main connected ground (not a pocket).
 */
import { VILLAGE_DEFS, LANDMARKS, FACILITIES, FOOTPRINT } from '../../src/world/layout';
import { grid, getHeight, ALL_STRUCTURES } from '../../src/world/height';
import { canStand, findSafeStand, PLAYER_RADIUS, ROOF_EAVE } from '../../src/world/collision';
import { CLINIC_FOOT } from '../../src/world/layout';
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
// roofs: no point under a roof (visual half-extents from world/buildings.ts) is standable
const ROOF: Record<string, { hw: number; hd: number }> = {
  vahey: { hw: 1.8, hd: 1.4 }, makarang: { hw: 1.35, hd: 1.25 }, tagakal: { hw: 1.3, hd: 1.15 },
  modern: { hw: 1.6, hd: 1.3 }, shop: { hw: 1.78, hd: 1.48 }, church: { hw: 1.8, hd: 2.55 },
};
let roofSamples = 0;
const roofBad: string[] = [];
for (const st of ALL_STRUCTURES as { kind: string; x: number; z: number; yaw: number; village?: string }[]) {
  const r = ROOF[st.kind];
  if (!r) continue;
  const c = Math.cos(st.yaw), sn = Math.sin(st.yaw);
  for (let u = -r.hw + 0.3; u <= r.hw - 0.3; u += 0.4) for (let w = -r.hd + 0.3; w <= r.hd - 0.3; w += 0.4) {
    const x = st.x + u * c + w * sn, z = st.z - u * sn + w * c;
    roofSamples++;
    if (canStand(x, z, PLAYER_RADIUS * 0.5)) roofBad.push(`${st.village ?? '?'} ${st.kind} at ${r1(st.x)},${r1(st.z)} (${r1(x)},${r1(z)})`);
  }
}
console.log(`roof samples ${roofSamples}, standable ${roofBad.length}`);
if (roofBad.length) fails.push(`${roofBad.length} roof points are standable, e.g. ${roofBad.slice(0, 3).join('; ')}`);
// terrain beside a building must not rise to its eaves (the player would stand level with, i.e. 'on', the roof)
const EAVE = ROOF_EAVE;
const high: string[] = [];
const allB = [...(ALL_STRUCTURES as { kind: string; x: number; z: number; yaw: number; village?: string }[]).map((s0) => ({ ...s0, ...FOOTPRINT[s0.kind as keyof typeof FOOTPRINT] })), { kind: 'clinic', village: 'clinic', x: FACILITIES.clinic.x, z: FACILITIES.clinic.z, yaw: FACILITIES.clinic.yaw, ...CLINIC_FOOT }];
for (const st of allB) {
  const e = EAVE[st.kind];
  if (!e || st.kind === 'vahey') continue;
  const base = getHeight(st.x, st.z);
  const c = Math.cos(st.yaw), sn = Math.sin(st.yaw);
  let worst = -9;
  for (let u = -st.hw - 1.5; u <= st.hw + 1.5; u += 0.5) for (let w = -st.hd - 1.5; w <= st.hd + 1.5; w += 0.5) {
    if (Math.abs(u) < st.hw && Math.abs(w) < st.hd) continue;
    const x = st.x + u * c + w * sn, z = st.z - u * sn + w * c;
    if (canStand(x, z, PLAYER_RADIUS)) worst = Math.max(worst, getHeight(x, z) - base);
  }
  if (worst > e - 0.3) high.push(`${st.village ?? '?'} ${st.kind} ${r1(st.x)},${r1(st.z)} walkable ground ${r1(worst)} above its base (eave ${e})`);
}
console.log(`buildings with walkable ground at roof height: ${high.length}`); for (const h of high.slice(0, 12)) console.log('  ' + h);
if (high.length) fails.push(`${high.length} buildings have walkable ground level with their eaves, e.g. ${high[0]}`);
void getHeight;
if (fails.length) { console.error(`FAIL route-connect: ${fails.length}`); for (const f of fails) console.error('  - ' + f); process.exitCode = 1; } else console.log('OK route-connect');

// pockets: standable cells inside a village whose connected open ground (8 m flood) is tiny: a trap between sheds / canoes
{
  const tight: string[] = [];
  for (const v of VILLAGE_DEFS) {
    let n = 0;
    for (let dx = -26; dx <= 26; dx += 1.5) for (let dz = -26; dz <= 26; dz += 1.5) {
      const p = { x: v.cx + dx, z: v.cz + dz };
      if (!canStand(p.x, p.z, PLAYER_RADIUS)) continue;
      // reachable from the harbour region? only count cells connected to something big (>=150 m2 in 14 m) but themselves tight
      const a = openArea(p, 8, 400);
      if (a > 0 && a < 28 && openArea(p, 14, 600) < 28 * 3) { n++; if (n <= 2) tight.push(`${v.id} ${r1(p.x)},${r1(p.z)} (${a} m2 within 8 m)`); }
    }
    console.log(`village ${v.id}: ${n} pocket cells`);
  }
  for (const t of tight.slice(0, 8)) console.log('  pocket ' + t);
}
