/**
 * Deterministic sculpted volcanic heightfield for Pongso no Tao｜蘭嶼食物島.
 * +X east, +Z south, sea level = 0.
 *
 * The raw function is fairly expensive (ridges, warped ridged-multifractal
 * erosion, coves, reef shelf, terraces, sunken-house pits), so it is baked once
 * into a cached grid. All runtime queries (player, props, water bake, albedo)
 * bilinearly sample that grid so everything agrees with the rendered mesh.
 */
import {
  FACILITIES,
  LANDMARKS,
  LAKES,
  type Lake,
  runwayLocal,
  VILLAGE_DEFS,
  TARO_FIELDS,
  villageStructures,
  villageExtent,
  fieldLocal,
  tierShift,
  ROADS,
  CROSS_ROAD,
  type Structure,
  type TaroField,
  type Box2,
  FOOTPRINT,
  facilityBoxes,
  CLINIC_FOOT,
} from './layout';
import { planFootpaths, PATH_HALF, type Footpath, type PathTarget } from './paths';
import { yieldIfBusy, yieldToUi } from '../core/frame';
import { coastSdf, seaNormal } from './coast';
import { MAP_SCALE as K } from './outline';
import { terrainHeight, terrainCoverage, terrainLandDist } from './terrainData';
import { lerp, clamp01, smoothstep } from '../core/math';

// kept as re-exports: island.ts and others import these from the heightfield module
export { lerp, clamp01, smoothstep };

export interface Sample {
  height: number;
  mask: number;
  beach: number;
  road: number;
  terrace: number;
  sand: number;
  rock: number;
  grass: number;
  seabed: number;
  cliff: number;
  village: number;
  forest: number;
  slope: number;
  bund: number;
  /** 0.1.5: footpath (小徑) weight */
  path: number;
}

// ---------------------------------------------------------------------------
// noise helpers
// ---------------------------------------------------------------------------
function fract(n: number): number {
  return n - Math.floor(n);
}
function hash(x: number, z: number): number {
  return fract(Math.sin(x * 127.1 + z * 311.7) * 43758.5453);
}
function fade(t: number): number {
  return t * t * (3 - 2 * t);
}
export function noise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fade(fx);
  const uz = fade(fz);
  return lerp(
    lerp(hash(ix, iz), hash(ix + 1, iz), ux),
    lerp(hash(ix, iz + 1), hash(ix + 1, iz + 1), ux),
    uz,
  );
}
export function fbm(x: number, z: number, oct = 4): number {
  let v = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    v += a * noise(x * f + i * 17.3, z * f - i * 9.1);
    a *= 0.5;
    f *= 2.03;
  }
  return v;
}
function gauss(x: number, z: number, cx: number, cz: number, rx: number, rz: number): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return Math.exp(-(dx * dx + dz * dz));
}

function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number): { d: number; t: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const len2 = abx * abx + abz * abz || 1;
  const t = clamp01(((x - ax) * abx + (z - az) * abz) / len2);
  return { d: Math.hypot(x - (ax + abx * t), z - (az + abz * t)), t };
}

// ---------------------------------------------------------------------------
// island shape
// ---------------------------------------------------------------------------

/** 0.1.4: inland distance (m) that counts as s = 1 (the old oval island's radius scale) */
const COAST_R = 32 * K;

/** Coastal field: < 1 is land. 0.1.4: the real 蘭嶼 outline (coast.ts), with a little noise on top. */
function coastField(x: number, z: number): number {
  let d = 1 - coastSdf(x, z) / COAST_R;
  d += (fbm((x * 0.05) / K, (z * 0.05) / K) - 0.5) * 0.06;
  d += (fbm((x * 0.13) / K, (z * 0.13) / K) - 0.5) * 0.03;
  d += (fbm(x * 0.32, z * 0.32, 3) - 0.5) * 0.014;
  return d;
}

/** 0..1 how rocky/cliffy the coastline is at this spot. */
const QQ = LANDMARKS.find((l) => l.id === 'qingqing')!;
const TL = LANDMARKS.find((l) => l.id === 'twinlions')!;

function cliffiness(x: number, z: number): number {
  let c = noise((x * 0.07) / K + 5, (z * 0.07) / K - 3) * 1.25 - 0.32;
  // 0.1.4: Pacific-facing east and south-east shores (sea normal pointing east)
  const n = seaNormal(x, z, 3);
  c += smoothstep(0.15, 0.7, n.x) * 0.55;
  c += smoothstep(0.3, 0.9, -n.z) * 0.25; // north shore
  c += gauss(x, z, QQ.x, QQ.z, 7 * K, 5 * K) * 0.9; // 青青草原 sea cliffs
  c += gauss(x, z, TL.x, TL.z, 8 * K, 6 * K) * 0.6; // 雙獅岩 headland
  // calm, sandy settlement bays
  for (const v of VILLAGE_DEFS) c -= gauss(x, z, v.cx + v.fx * 6, v.cz + v.fz * 6, 9, 9) * 1.4;
  c -= gauss(x, z, FACILITIES.harbor.x, FACILITIES.harbor.z, 6, 5) * 1.5; // Kaiyuan harbour
  c -= gauss(x, z, FACILITIES.runway.x, FACILITIES.runway.z, 9, 9) * 0.8; // airport shore
  return clamp01(c);
}

/** villageExtent() is constant per village; computed once instead of per height sample. */
const VILLAGE_EXT = new Map(VILLAGE_DEFS.map((v) => [v, villageExtent(v)] as const));

function villageRectDist(v: (typeof VILLAGE_DEFS)[number], x: number, z: number): { dist: number; w: number } {
  const dx = x - v.cx;
  const dz = z - v.cz;
  const u = dx * -v.fz + dz * v.fx;
  const w = dx * v.fx + dz * v.fz;
  const ext = VILLAGE_EXT.get(v) ?? villageExtent(v);
  const du = Math.max(0, Math.abs(u) - ext.hu);
  const dw = w < ext.w0 ? ext.w0 - w : w > ext.w1 ? w - ext.w1 : 0;
  return { dist: Math.hypot(du, dw), w };
}

/** natural terrain before any human shaping. */
function naturalRaw(x: number, z: number): { h: number; s: number; cliff: number } {
  const d = coastField(x, z);
  const s = 1 - d; // > 0 inland
  const cliff = cliffiness(x, z);

  let h: number;
  if (s >= 0) {
    // map 1.5: the baked real elevation (terrainData.ts, VE 2x), eased up from the waterline over the first 2.5 u
    // inland so the beach meets the sea without a step; a little fine noise (<= 0.25 u) keeps it from looking milled
    const G = terrainHeight(x, z);
    const inlandU = s * COAST_R;
    h = Math.max(0, G) * smoothstep(0, 2.5, inlandU) + (fbm(x * 0.21, z * 0.21, 3) - 0.5) * 0.5 * smoothstep(1, 4, inlandU);
  } else {
    // fringing reef shelf, rock ledges with tidal pools, then drop-off
    const reefW = 0.045 + noise(x * 0.09, z * 0.09) * 0.05;
    const n1 = fbm(x * 0.35, z * 0.35, 3);
    const shelf = -0.42 + (n1 - 0.5) * 0.55;
    const deep = -7.2 + fbm(x * 0.08, z * 0.08) * 1.6;
    h = lerp(shelf, deep, smoothstep(reefW, reefW + 0.13, -s));
    // rock ledge just off cliffy coasts (sits at/above water with pools)
    const ledge = cliff * (1 - smoothstep(0.0, 0.03, -s));
    const pool = smoothstep(0.55, 0.7, noise(x * 0.9 + 3, z * 0.9 - 2));
    const ledgeH = 0.22 + (n1 - 0.5) * 0.5 - pool * 0.45;
    h = lerp(h, ledgeH, ledge);
    // sandy beach slope into the water elsewhere
    // (style v2: continues the land slope under water, then eases onto the reef shelf; no lip at the waterline)
    h = lerp(h, lerp(s * 5.0, h, smoothstep(0.0, 0.08, -s)), 1 - cliff);
  }
  return { h, s, cliff };
}


/** Little Lanyu — Jimagaod: the baked grid carries its real shape (it is not part of the 蘭嶼 outline polygon) */
function jimagaod(x: number, z: number): { h: number; mask: number } {
  if (x < 118 || x > 182 || z < 214 || z > 280) return { h: -100, mask: 0 };
  const cov = terrainCoverage(x, z);
  const ld = terrainLandDist(x, z, 4);
  if (cov <= 0 && ld >= 4) return { h: -100, mask: 0 };
  const mask = smoothstep(0.3, 0.7, cov);
  const G = terrainHeight(x, z);
  const hLand = Math.max(0.06, G) + (fbm(x * 0.21, z * 0.21, 3) - 0.5) * 0.5 * smoothstep(1, 3, ld === 0 ? 3 : 0);
  const hSea = lerp(-0.4, -7, smoothstep(0.3, 3.5, ld)) + (fbm(x * 0.4, z * 0.4) - 0.5) * 0.5 * smoothstep(0.5, 2, ld);
  return { h: lerp(hSea, hLand, mask), mask };
}

// ---------------------------------------------------------------------------
// human shaping: ring road, villages, pits, runway, harbour, taro terraces
// ---------------------------------------------------------------------------

/** Ring road + harbour spur (layout.ts ROADS, 0.1.1). */
/** reclaimed quay box (flat |dx| < 0.55 hx, |dz| < 0.55 hz, sloping into the sea beyond) */
export const HARBOUR_QUAY = { x: FACILITIES.harbor.x + 4.4, z: FACILITIES.harbor.z + 0.1, hx: 4.7, hz: 5.5 };

/** top of the coastal road embankment */
const ROAD_BANK_H = 0.62;

const ROAD_SEGS: [number, number, number, number][] = ROADS.flatMap((pl) => pl.slice(0, -1).map((p, i) => [p[0], p[1], pl[i + 1][0], pl[i + 1][1]] as [number, number, number, number]));

/** read-only view of the road centrelines (road audit / map overlays) */
export function roadPolylines(): readonly (readonly [number, number])[][] {
  return ROADS;
}

/**
 * 0.1.6 scooter road-follow: the nearest road centreline within `maxD` — its unit direction (tx, tz) and the
 * signed sideways offset (positive = left of the direction); null when no road is that close
 */
export function roadNear(x: number, z: number, maxD: number): { tx: number; tz: number; off: number; d: number } | null {
  let best: { tx: number; tz: number; off: number; d: number } | null = null;
  for (const [ax, az, bx, bz] of ROAD_SEGS) {
    if (Math.min(ax, bx) - maxD > x || Math.max(ax, bx) + maxD < x || Math.min(az, bz) - maxD > z || Math.max(az, bz) + maxD < z) continue;
    const r = segDist(x, z, ax, az, bx, bz);
    if (r.d > maxD || (best && r.d >= best.d)) continue;
    const L = Math.hypot(bx - ax, bz - az) || 1;
    const tx = (bx - ax) / L, tz = (bz - az) / L;
    // cross product sign: which side of the centreline the point is on
    const off = (tx * (z - az) - tz * (x - ax));
    best = { tx, tz, off, d: r.d };
  }
  return best;
}

export function distToRing(x: number, z: number): number {
  let best = 1e9;
  for (const [ax, az, bx, bz] of ROAD_SEGS) best = Math.min(best, segDist(x, z, ax, az, bx, bz).d);
  return best;
}

/**
 * Spatial-hashed exact Euclidean distance to the nearest road centreline segment within `ROAD_HASH_PAD` u
 * (returns Infinity quickly when no road segment is nearby). Used per albedo texel so diagonal road kerbs
 * follow the analytic road polyline instead of bilinearly interpolating the 0.5 u grid.
 */
const ROAD_SEG_CELL = 4;
const ROAD_HASH_PAD = 2.2;
let ROAD_SEG_GRID: { nx: number; nz: number; x0: number; z0: number; cells: (number[] | null)[] } | null = null;
function roadSegGrid() {
  if (ROAD_SEG_GRID) return ROAD_SEG_GRID;
  const x0 = TERRAIN_BOX.xMin;
  const z0 = TERRAIN_BOX.zMin;
  const nx = Math.ceil((TERRAIN_BOX.xMax - x0) / ROAD_SEG_CELL) + 1;
  const nz = Math.ceil((TERRAIN_BOX.zMax - z0) / ROAD_SEG_CELL) + 1;
  const cells: (number[] | null)[] = new Array(nx * nz).fill(null);
  for (let s = 0; s < ROAD_SEGS.length; s++) {
    const [ax, az, bx, bz] = ROAD_SEGS[s];
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - ROAD_HASH_PAD - x0) / ROAD_SEG_CELL));
    const i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx) + ROAD_HASH_PAD - x0) / ROAD_SEG_CELL));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - ROAD_HASH_PAD - z0) / ROAD_SEG_CELL));
    const j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz) + ROAD_HASH_PAD - z0) / ROAD_SEG_CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * nx + i;
        let arr = cells[k];
        if (!arr) cells[k] = arr = [];
        arr.push(s);
      }
    }
  }
  ROAD_SEG_GRID = { nx, nz, x0, z0, cells };
  return ROAD_SEG_GRID;
}

export function roadDistFast(x: number, z: number): number {
  const g = roadSegGrid();
  const i = Math.floor((x - g.x0) / ROAD_SEG_CELL);
  const j = Math.floor((z - g.z0) / ROAD_SEG_CELL);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.nz) return Infinity;
  const arr = g.cells[j * g.nx + i];
  if (!arr) return Infinity;
  let best2 = Infinity;
  for (let m = 0; m < arr.length; m++) {
    const seg = ROAD_SEGS[arr[m]];
    const ax = seg[0], az = seg[1], abx = seg[2] - ax, abz = seg[3] - az;
    const len2 = abx * abx + abz * abz || 1;
    let t = ((x - ax) * abx + (z - az) * abz) / len2;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const dx = x - (ax + abx * t);
    const dz = z - (az + abz * t);
    const d2 = dx * dx + dz * dz;
    if (d2 < best2) best2 = d2;
  }
  return Math.sqrt(best2);
}

const LAKE_SURF = new Map<string, number>();
/** a lake's water level: the natural ground at its centre (kept above the sea) */
export function lakeSurface(lk: Lake): number {
  let v = LAKE_SURF.get(lk.id);
  if (v === undefined) {
    v = Math.max(1.2, naturalRaw(lk.x, lk.z).h);
    LAKE_SURF.set(lk.id, v);
  }
  return v;
}

/** 0.1.1: tagakal check the natural ground so none stands in the sea */
export const ALL_STRUCTURES: Structure[] = (() => {
  const all: Structure[] = [];
  for (const v of VILLAGE_DEFS) all.push(...villageStructures(v, (x, z) => naturalRaw(x, z).h > 0.3, all));
  return all;
})();

const VAHEY = ALL_STRUCTURES.filter((s) => s.kind === 'vahey');
export const PIT_DEPTH = 0.95;

/**
 * map 1.5: artificial banks (road cuts / embankments, pad terraces, runway and yard aprons) are an explicit
 * slope-limited surface, not a lerp to the bed: an uphill cut is `bedH + BANK_G * offset` (about 37 degrees),
 * smooth-min'd with the natural ground so its top blends back into the DEM; a downhill fill is the mirror
 * (`bedH - BANK_G * offset`, smooth-max'd). Where the ground is gentler than the bank nothing changes (no trench).
 * Real DEM cliffs (smoothed DEM slope above ~45-55 degrees, or a coastal cliff) are left steep (`bankGuard`).
 */
const BANK_G = Math.tan((37 * Math.PI) / 180);
/** vertical smooth-min / smooth-max width (about 2 u along the bank) */
const BANK_K = BANK_G * 2;
/** a bank is only searched for this far (u) from its bed; deeper cuts end in the DEM beyond it */
const BANK_REACH = 28;
/** an embankment is built up to this height (u) of fill, fading to none by FILL_NONE */
const FILL_FULL = 2.5;
const FILL_NONE = 6;
/** polynomial smooth minimum (never above min(a, b), at most k/4 below it) */
function smin(a: number, b: number, k: number): number {
  const t = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - t * t * k * 0.25;
}
function demSlope(x: number, z: number): number {
  const e = 1;
  const gx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const gz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return Math.hypot(gx, gz);
}
const DEM_FREE = Math.tan((41 * Math.PI) / 180);
const DEM_CLIFF = Math.tan((49 * Math.PI) / 180);
const PAD_DEM_FREE = Math.tan((55 * Math.PI) / 180);
const PAD_DEM_CLIFF = Math.tan((64 * Math.PI) / 180);
/**
 * 1 = ok to lay a bank here; 0 = the smoothed DEM itself (or, when `cliff` is supplied for road banks, a coastal cliff)
 * is already a cliff, leave it. Village / pad / taro banks pass no `cliff` (inland `cliffiness` is a material mask,
 * not elevation) and guard only true >55-64 deg DEM cliffs so cuts into 45-52 deg village hillsides lay back smoothly.
 */
function bankGuard(x: number, z: number, cliff?: () => number): number {
  const s = demSlope(x, z);
  if (cliff) return (1 - smoothstep(DEM_FREE, DEM_CLIFF, s)) * (1 - smoothstep(0.6, 0.9, cliff()));
  return 1 - smoothstep(PAD_DEM_FREE, PAD_DEM_CLIFF, s);
}
/** an uphill cut: ground `h` laid back to the bank surface `surf` (never below `bed`) */
function cutTo(h: number, bed: number, surf: number, x: number, z: number, cliff?: () => number): number {
  if (h <= bed || h < surf - BANK_K) return h; // nothing to cut
  const cut = Math.max(bed, smin(h, surf, BANK_K));
  return lerp(h, cut, bankGuard(x, z, cliff));
}
function cutBank(h: number, bed: number, off: number, x: number, z: number, cliff?: () => number): number {
  return cutTo(h, bed, bed + BANK_G * Math.max(0, off), x, z, cliff);
}
/** a downhill fill: ground `h` raised to the embankment surface `surf` (landward of the shore only, never above `bed`) */
function fillTo(h: number, bed: number, surf: number, x: number, z: number, cliff?: () => number, fadeDeep = true): number {
  if (h >= bed || h > surf + BANK_K || h < 0.3) return h;
  const t = Math.max(BANK_K - Math.abs(h - surf), 0) / BANK_K;
  const fill = Math.min(bed, Math.max(h, surf) + t * t * BANK_K * 0.25);
  // a road far above the ground (a high bed over a gully) is not buried in an embankment: fade the fill out
  const deep = fadeDeep ? 1 - smoothstep(FILL_FULL, FILL_NONE, bed - h) : 1;
  return lerp(h, fill, bankGuard(x, z, cliff) * deep);
}
function fillBank(h: number, bed: number, off: number, x: number, z: number, cliff?: () => number, fadeDeep = true): number {
  return fillTo(h, bed, bed - BANK_G * Math.max(0, off), x, z, cliff, fadeDeep);
}

/** flat core of a rectangle at `target`, banks laid back to BANK_G outside it (cuts), short ease for fills */
function flattenRect(h: number, x: number, z: number, cx: number, cz: number, hx: number, hz: number, target: number, soft = 0.4, worldX = x, worldZ = z): number {
  const coreX = hx * soft, coreZ = hz * soft;
  const ox = Math.max(0, Math.abs(x - cx) - coreX);
  const oz = Math.max(0, Math.abs(z - cz) - coreZ);
  const outside = Math.hypot(ox, oz);
  if (outside <= 0) return target;
  if (h > target) {
    if (h - target < 0.02) return target;
    return cutBank(h, target, outside, worldX, worldZ, () => naturalRaw(worldX, worldZ).cliff);
  }
  const feather = hx * (1 - soft);
  if (outside > feather) return h;
  return lerp(h, target, 1 - smoothstep(0, feather, outside));
}

/** ground height after natural + village band + building pads (the slope a taro field is carved into) */
function groundBeforeTaro(x: number, z: number): number {
  const nat = naturalRaw(x, z);
  const shapeGate = Math.max(smoothstep(0.2, 0.3, nat.h), smoothstep(0.0, 0.03, nat.s));
  let h = applyVillageBand(x, z, nat.h, nat.s, shapeGate).h;
  if (shapeGate > 0) h = lerp(h, padShape(x, z, h), shapeGate);
  return h;
}

function initFieldTops(): void {
  for (const f of TARO_FIELDS) {
    // upper (inland) and lower (seaward) edge heights of the shaped hillside the field sits on
    const U = f.tiers * f.cellU;
    const ux = f.cx - f.fx * U * 0.5;
    const uz = f.cz - f.fz * U * 0.5;
    const lx = f.cx + f.fx * U * 0.5;
    const lz = f.cz + f.fz * U * 0.5;
    const top = groundBeforeTaro(ux, uz);
    const bottom = Math.max(1.1, groundBeforeTaro(lx, lz));
    f.drop = Math.max(0.36, Math.min(1.05, (top - bottom) / f.tiers));
    f.top = Math.max(bottom + f.drop * (f.tiers - 0.5), Math.min(top, bottom + f.drop * f.tiers + 0.6));
  }
}

function taroAt(f: TaroField, x: number, z: number): { w: number; h: number; inCell: number; off: number } | null {
  const { u, v } = fieldLocal(f, x, z);
  const U = f.tiers * f.cellU;
  const V = f.cols * f.cellV;
  const m = 3.6;
  if (Math.abs(u) > U / 2 + BANK_REACH || Math.abs(v) > V / 2 + BANK_REACH) return null;
  const du = Math.max(0, Math.abs(u) - U / 2);
  const dv = Math.max(0, Math.abs(v) - V / 2 - 0.6);
  const off = Math.hypot(du, dv);
  const w = 1 - smoothstep(0, m, off);
  const i = Math.max(0, Math.min(f.tiers - 1, Math.floor((u + U / 2) / f.cellU)));
  const stepLevel = f.top - i * f.drop;
  // outside the side rim (dv > 0), ease tier steps into a continuous slope so the side bank has no stair notches
  const uCont = Math.max(0, Math.min(f.tiers - 1, (u + U / 2) / f.cellU - 0.5));
  const smoothLevel = f.top - uCont * f.drop;
  const level = dv > 0 ? lerp(stepLevel, smoothLevel, smoothstep(0, 0.8, dv)) : stepLevel;
  // cell-local position for basin + stone rim
  const lu = u + U / 2 - (i + 0.5) * f.cellU;
  const vv = v + V / 2 - tierShift(f, i);
  const j = Math.max(0, Math.min(f.cols - 1, Math.floor(vv / f.cellV)));
  const lv = vv - (j + 0.5) * f.cellV;
  const eu = f.cellU / 2 - Math.abs(lu);
  const ev = f.cellV / 2 - Math.abs(lv);
  const edge = Math.min(eu, ev);
  const inside = du === 0 && dv === 0 ? smoothstep(0.12, 0.3, edge) : 0;
  return { w, h: level - inside * 0.16, inCell: inside, off };
}

interface Raw {
  h: number;
  land: number;
  cliff: number;
  road: number;
  terrace: number;
  bund: number;
  village: number;
  pit: number;
  wall: number;
  runway: number;
  path: number;
}


/** apply the stepped village ground band; uphill cuts outside the village box lay back to BANK_G */
function applyVillageBand(x: number, z: number, h0: number, s0: number, shapeGate: number): { h: number; village: number } {
  let h = h0;
  let village = 0;
  if (shapeGate <= 0) return { h, village };
  const sGate = smoothstep(-0.02, 0.03, s0);
  if (sGate <= 0) return { h, village };
  for (const v of VILLAGE_DEFS) {
    const { dist, w } = villageRectDist(v, x, z);
    if (dist > BANK_REACH) continue;
    const ext = VILLAGE_EXT.get(v) ?? villageExtent(v);
    const wEdge = Math.max(ext.w0, Math.min(ext.w1, w));
    const lo = v.plazaH + Math.max(0, -wEdge) * 0.05;
    const hi = v.plazaH + 0.3 + Math.max(0, -wEdge) * 0.22 + Math.max(0, -wEdge - 5) * 0.5;
    if (dist <= 0) {
      const target = Math.min(hi, Math.max(lo, h));
      h = lerp(h, target, shapeGate * sGate);
      village = Math.max(village, shapeGate);
    } else {
      if (dist <= 3.5) {
        const k = (1 - smoothstep(0, 3.5, dist)) * shapeGate;
        village = Math.max(village, k);
        if (h < lo) h = lerp(h, lo, k * sGate);
      }
      if (h > hi) h = lerp(h, cutBank(h, hi, dist, x, z), shapeGate * sGate);
    }
  }
  return { h, village };
}

/** the village ground band (stepped, gentle) applied to a natural height */
function villageBand(x: number, z: number, h0: number, s0: number): { h: number; village: number } {
  const shapeGate = h0 > 0.25 || s0 > 0.01 ? 1 : 0;
  return applyVillageBand(x, z, h0, s0, shapeGate);
}

/**
 * 0.1.5: every village building stands on its own level terrace cut into the slope (no corner floats above the
 * ground): the pad is the village ground at the building's centre, `PAD_MARGIN` m beyond its footprint, easing back
 * to the slope over `PAD_EASE` m (a short bank / retaining edge on the uphill side).
 */
const PAD_MARGIN: Record<string, number> = { vahey: 1.0, makarang: 0.7, tagakal: 0.6, modern: 0.8, shop: 0.8, church: 0.9 };
const PAD_EASE = 1.6;
interface Pad { x: number; z: number; c: number; s: number; px: number; pz: number; cx: number; cz: number; h: number; r: number }
const PAD_CORE = 0.1;
let PADS: Pad[] | null = null;
function pads(): Pad[] {
  if (PADS) return PADS;
  PADS = ALL_STRUCTURES.map((st) => {
    const n = naturalRaw(st.x, st.z);
    const m = PAD_MARGIN[st.kind] ?? 0.7;
    const px = st.hw + m, pz = st.hd + m;
    // the terrace level: the village ground at the centre, but never below the lowest corner's ground by more
    // than 0.35 m (a fill that tall would read as the house floating on a mound)
    let h = villageBand(st.x, st.z, n.h, n.s).h;
    const c = Math.cos(st.yaw), sn = Math.sin(st.yaw);
    let lo = Infinity;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const wx = st.x + a * st.hw * c + b * st.hd * sn, wz = st.z - a * st.hw * sn + b * st.hd * c;
      const q = naturalRaw(wx, wz);
      lo = Math.min(lo, villageBand(wx, wz, q.h, q.s).h);
    }
    h = Math.min(h, lo + 0.35);
    if (st.kind === 'tagakal') h = Math.max(h, 0.45);
    return { x: st.x, z: st.z, c, s: sn, px, pz, cx: st.hw + PAD_CORE, cz: st.hd + PAD_CORE, h, r: Math.hypot(px, pz) + BANK_REACH };
  });
  return PADS;
}
/** terrace pads at (x, z): flat top, an uphill cut laid back to BANK_G, a short ease where the ground falls away */
function padShape(x: number, z: number, h: number): number {
  let flatW = 0, flatH = 0;
  const near: PadNear[] = [];
  let out = h;
  for (const p of pads()) {
    const dx = x - p.x, dz = z - p.z;
    if (Math.abs(dx) > p.r || Math.abs(dz) > p.r) continue;
    const ax = Math.abs(dx * p.c - dz * p.s), az = Math.abs(dx * p.s + dz * p.c);
    const d = Math.hypot(Math.max(0, ax - p.px), Math.max(0, az - p.pz));
    // distance to the building-footprint core of the pad (footprint + PAD_CORE), used to ramp between pads of different level
    const dc = Math.hypot(Math.max(0, ax - p.cx), Math.max(0, az - p.cz));
    if (dc < PAD_LINK_REACH) near.push({ d: dc, h: p.h, p });
    if (d <= 0) { flatW++; flatH += p.h; continue; }
    if (out > p.h) out = cutBank(out, p.h, d, x, z);
    else if (d < PAD_EASE) out = lerp(out, p.h, 1 - smoothstep(0, PAD_EASE, d));
  }
  return linkPads(flatW > 0 ? flatH / flatW : out, near);
}
/**
 * Two pads of different level close together (the back / front vahey rows: tops 3.35 vs 1.29 u, houses 5 u apart so
 * their 1 u margins overlap) cannot each lay their own 37 deg bank without the banks crossing: the uphill cut of the
 * low pad and the ease of the high pad overlapped into a 4.3 u mid-gap bump and a 70 deg face, with the overlap
 * averaged to a 2.3 u flat. Between such a pair the ground is instead one monotone straight ramp from the high pad's
 * building core (footprint + PAD_CORE) to the low pad's, the gentlest slope that still leaves a level floor under both
 * houses, faded back to the independent banks when the gap is wider than the 37 deg run.
 */
const PAD_LINK_REACH = 6;
const PAD_LINK_MIN_DROP = 0.5;
interface PadNear { d: number; h: number; p: Pad }
/** distance between the building cores of two pads (sampled around the first one's boundary) */
const SEP_CACHE = new Map<Pad, Map<Pad, number>>();
function coreSep(a: Pad, b: Pad): number {
  let m = SEP_CACHE.get(a);
  if (!m) SEP_CACHE.set(a, (m = new Map()));
  const hit = m.get(b);
  if (hit !== undefined) return hit;
  let best = Infinity;
  const N = 24;
  for (let i = 0; i < N * 4; i++) {
    const t = ((i % N) / N) * 2 - 1;
    const side = Math.floor(i / N);
    const lx = side === 0 ? a.cx : side === 1 ? -a.cx : t * a.cx;
    const lz = side === 2 ? a.cz : side === 3 ? -a.cz : t * a.cz;
    const wx = a.x + lx * a.c + lz * a.s, wz = a.z - lx * a.s + lz * a.c;
    const dx = wx - b.x, dz = wz - b.z;
    const bx = Math.abs(dx * b.c - dz * b.s), bz = Math.abs(dx * b.s + dz * b.c);
    best = Math.min(best, Math.hypot(Math.max(0, bx - b.cx), Math.max(0, bz - b.cz)));
  }
  m.set(b, best);
  return best;
}
/** strength (0..1) of the pad-to-pad retaining ramp at the last padShape() sample: paints as clean masonry, not strata */
let padWall = 0;
function linkPads(base: number, near: PadNear[]): number {
  let best = 0, link = base;
  for (let i = 0; i < near.length; i++) {
    for (let j = 0; j < near.length; j++) {
      const hi = near[i], lo = near[j];
      const drop = hi.h - lo.h;
      if (drop < PAD_LINK_MIN_DROP) continue;
      const run = drop / BANK_G;
      const gap = hi.d + lo.d;
      // the point must lie between the two cores (on the way from one to the other), not beside one of them
      if (gap > coreSep(hi.p, lo.p) * 1.12 + 0.25) continue;
      const k = 1 - smoothstep(run * 1.05, run * 1.7, gap);
      if (k <= best) continue;
      best = k;
      link = lerp(hi.h, lo.h, hi.d / gap);
    }
  }
  padWall = best;
  return best > 0 ? lerp(base, link, best) : base;
}
/** 1 on a pad top, fading to 0 over 0.6 u beyond its edge (road banks leave pad tops alone) */
function padCore(x: number, z: number): number {
  let k = 0;
  for (const p of pads()) {
    const dx = x - p.x, dz = z - p.z;
    if (Math.abs(dx) > p.r || Math.abs(dz) > p.r) continue;
    const lx = Math.abs(dx * p.c - dz * p.s) - p.px;
    const lz = Math.abs(dx * p.s + dz * p.c) - p.pz;
    const d = Math.hypot(Math.max(0, lx), Math.max(0, lz));
    if (d < 0.6) k = Math.max(k, 1 - smoothstep(0, 0.6, d));
  }
  return k;
}
initFieldTops();

/** the clinic pad level: the natural ground at the clinic (map 1.5: it stands on real slopes), never below 1.3 */
let CLINIC_PAD: number | null = null;
function clinicPadH(): number {
  if (CLINIC_PAD === null) CLINIC_PAD = Math.max(1.3, naturalRaw(FACILITIES.clinic.x, FACILITIES.clinic.z).h);
  return CLINIC_PAD;
}

function shaped(x: number, z: number): Raw {
  const nat = naturalRaw(x, z);
  let h = nat.h;
  let land = smoothstep(-0.005, 0.02, nat.s);

  // shoreline smoothing: the village / pad shaping fades in over the first ~2 u inland of the waterline. It used to
  // switch on at a hard threshold (`h > 0.25 || s > 0.01`), which cut a one-cell cliff along the s = 0.01 contour of the
  // 1 m coast field: on the 0.5 u mesh that contour is a staircase (the "一階一階的怪角" on beaches in front of villages).
  const shapeGate = Math.max(smoothstep(0.2, 0.3, nat.h), smoothstep(0.0, 0.03, nat.s));
  const vb = applyVillageBand(x, z, h, nat.s, shapeGate);
  h = vb.h;
  const village = vb.village;
  // 0.1.5: level terraces under the buildings
  padWall = 0;
  if (shapeGate > 0) h = lerp(h, padShape(x, z, h), shapeGate);
  const wall = padWall * shapeGate;

  // sunken underground-house pits (地下屋 vahey)
  let pit = 0;
  for (const s of VAHEY) {
    const dx = x - s.x;
    const dz = z - s.z;
    if (Math.abs(dx) > 3 || Math.abs(dz) > 3) continue;
    const c = Math.cos(s.yaw);
    const sn = Math.sin(s.yaw);
    const lx = dx * c - dz * sn;
    const lz = dx * sn + dz * c;
    const e = Math.max(Math.abs(lx) / s.hw, Math.abs(lz) / s.hd);
    if (e < 1.08) {
      const k = 1 - smoothstep(0.9, 1.06, e);
      h -= PIT_DEPTH * k;
      pit = Math.max(pit, k);
    }
  }

  // runway (蘭嶼機場) + Kaiyuan harbour apron
  let runway = 0;
  const R = FACILITIES.runway;
  // the runway / apron / harbour flattening also faded in over ~0.5 u instead of switching on at a hard `s > -0.03` /
  // `s > -0.02` offshore threshold (a cliff that followed the 1 m coast grid)
  const rwGate = smoothstep(-0.034, -0.026, nat.s);
  if (rwGate > 0) {
    // 0.1.4: the runway is turned to follow the shore (runway-local across / along)
    const { across, along } = runwayLocal(x, z);
    let hr = flattenRect(h, across, along, 0, 0, R.hx + 2.4, R.hz + 2.4, 1.05, 0.72, x, z);
    runway = smoothstep(1, 0.8, Math.max(Math.abs(across) / (R.hx + 0.2), Math.abs(along) / (R.hz + 0.2))) * rwGate;
    // terminal apron (its long side along the runway)
    const T = FACILITIES.terminal;
    const tl = runwayLocal(T.x, T.z);
    hr = flattenRect(hr, across, along, tl.across, tl.along, 3.6, 6.0, 1.1, 0.55, x, z);
    h = lerp(h, hr, rwGate);
  }
  const hbGate = smoothstep(-0.024, -0.016, nat.s);
  if (hbGate > 0) h = lerp(h, flattenRect(h, x, z, FACILITIES.harbor.x + 3.5, FACILITIES.harbor.z + 0.3, 6.5, 3.4, 0.75), hbGate);
  // 0.1.1: reclaimed quay joining the 開元港 apron to the shore (in 0.1.0 a 4–5 m strip of sea
  // separated the apron from the island, so the arriving party could never walk off the dock)
  {
    const qd = Math.max(Math.abs(x - HARBOUR_QUAY.x) / HARBOUR_QUAY.hx, Math.abs(z - HARBOUR_QUAY.z) / HARBOUR_QUAY.hz);
    if (qd < 1) {
      h = Math.max(h, flattenRect(h, x, z, HARBOUR_QUAY.x, HARBOUR_QUAY.z, HARBOUR_QUAY.hx, HARBOUR_QUAY.hz, 0.75, 0.55));
      land = Math.max(land, 1 - smoothstep(0.6, 0.85, qd));
    }
  }
  // clinic pad (Imorod)
  h = flattenRect(h, x, z, FACILITIES.clinic.x, FACILITIES.clinic.z, 4.0, 4.0, clinicPadH(), 0.5);

  // taro terraces: basin (sunken water / crop) vs stone bund path
  let terrace = 0;
  let bund = 0;
  for (const f of TARO_FIELDS) {
    const t = taroAt(f, x, z);
    if (!t) continue;
    // the uphill side of a field is laid back to a BANK_G bank; where the ground falls away it is a BANK_G embankment
    // (no deep-fill fadeout, so a terrace never drops off as a vertical pedestal; pad tops stay flat)
    if (t.off > 0) {
      const free = 1 - padCore(x, z);
      if (free > 0) {
        if (h > t.h + 0.02) h = lerp(h, cutBank(h, t.h, t.off, x, z), free);
        else if (h < t.h) h = lerp(h, fillBank(h, t.h, t.off, x, z, undefined, false), free);
      }
    } else {
      h = lerp(h, t.h, t.w);
    }
    terrace = Math.max(terrace, t.inCell * t.w);
    // paint-only weight: the stone rim stays on the field itself (plus the ~0.6 u side lip). `t.w` fades over 3.6 u
    // for the height blend, which painted a wide pale paver halo on the open ground / laid-back banks around the field
    bund = Math.max(bund, (1 - smoothstep(0, 0.9, t.off)) * (1 - t.inCell));
  }

  return { h, land, cliff: nat.cliff, road: 0, terrace, bund, village, pit, wall, runway, path: 0 };
}

// 0.1.5: flatten the 環島公路 bed to an along-path moving average and blend the shoulders,
// so walking is less bumpy without cliffs, water ingress, or floating buildings.
const ROAD_WIN = 14;
const ROAD_SHOULDER = 3.6;
/** half width (u) of the flat road bed the banks start from */
const ROAD_FLAT = 0.85;
/** blend width (m) where two road lines meet */
const ROAD_JOIN = 3.0;
/** steepest climb on the 中橫公路 (rise per metre); 0.3 at the 2x vertical exaggeration of map 1.5 (it was 0.2) */
const ROAD_GRADE = 0.3;

type RoadProf = { pts: { x: number; z: number; s: number; h: number }[]; closed: boolean; len: number };
let ROAD_PROF: RoadProf[] | null = null;

function bankedShaped(x: number, z: number): number {
  const r = shaped(x, z);
  let h = r.h;
  if (r.pit === 0 && h < ROAD_BANK_H && h > -3) h = ROAD_BANK_H;
  return Math.max(0.6, h);
}

function ensureRoadProfile(): void {
  if (ROAD_PROF) return;
  const DS = 0.4;
  const out: RoadProf[] = [];
  for (const pl of ROADS) {
    const pts: { x: number; z: number; s: number; h: number }[] = [];
    let s = 0;
    for (let i = 0; i < pl.length - 1; i++) {
      const ax = pl[i][0], az = pl[i][1], bx = pl[i + 1][0], bz = pl[i + 1][1];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 1e-6) continue;
      const n = Math.max(1, Math.ceil(L / DS));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        pts.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, s, h: 0 });
        s += L / n;
      }
    }
    const last = pl[pl.length - 1];
    const first = pl[0];
    const closed = Math.hypot(last[0] - first[0], last[1] - first[1]) < 0.45;
    if (!closed) pts.push({ x: last[0], z: last[1], s, h: 0 });
    const len = closed ? s : (pts[pts.length - 1]?.s ?? 0);
    const hs = pts.map((pt) => bankedShaped(pt.x, pt.z));
    for (let i = 0; i < pts.length; i++) {
      let wsum = 0, hsum = 0;
      for (let j = 0; j < pts.length; j++) {
        let ds = Math.abs(pts[j].s - pts[i].s);
        if (closed && len > 0) ds = Math.min(ds, len - ds);
        if (ds > ROAD_WIN) continue;
        const w = 1 - ds / ROAD_WIN;
        wsum += w;
        hsum += w * hs[j];
      }
      pts[i].h = wsum > 0 ? hsum / wsum : hs[i];
    }
    // 0.1.5: the 中橫公路 climbs at most ROAD_GRADE (a cutting through the crest instead of a steep pitch)
    if (pl === CROSS_ROAD) {
      // both ends sit on the ring road: start from its (already smoothed) bed there
      const ring = out[0];
      const ringH = (x: number, z: number): number => {
        let bd = Infinity, bh = pts[0].h;
        for (const q of ring.pts) { const d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d < bd) { bd = d; bh = q.h; } }
        return bh;
      };
      pts[0].h = ringH(pts[0].x, pts[0].z);
      pts[pts.length - 1].h = ringH(pts[pts.length - 1].x, pts[pts.length - 1].z);
      for (let i = 1; i < pts.length; i++) pts[i].h = Math.min(pts[i].h, pts[i - 1].h + ROAD_GRADE * (pts[i].s - pts[i - 1].s));
      for (let i = pts.length - 2; i >= 0; i--) pts[i].h = Math.min(pts[i].h, pts[i + 1].h + ROAD_GRADE * (pts[i + 1].s - pts[i].s));
      // round the crests / dips (vertical curves) without moving the two ends
      const h0 = pts.map((q) => q.h);
      const W = 9;
      for (let i = 1; i < pts.length - 1; i++) {
        const half = Math.min(W, pts[i].s, len - pts[i].s);
        let ws = 0, hs2 = 0;
        for (let j = 0; j < pts.length; j++) {
          const ds = Math.abs(pts[j].s - pts[i].s);
          if (ds > half) continue;
          const w = 1 - ds / (half + 1e-6);
          ws += w; hs2 += w * h0[j];
        }
        if (ws > 0) pts[i].h = Math.min(h0[i] + 0.05, hs2 / ws);
      }
    }
    out.push({ pts, closed, len });
  }
  ROAD_PROF = out;
}

/** road profile points bucketed on a 32 u hash (index into `pts`), so a query only looks at the 3x3 cells around it */
const RH = 32;
let ROAD_HASH: Map<number, number[]>[] | null = null;
const rhKey = (i: number, j: number): number => (i + 400) * 1000 + (j + 400);
function roadHash(): Map<number, number[]>[] {
  if (ROAD_HASH) return ROAD_HASH;
  ensureRoadProfile();
  ROAD_HASH = ROAD_PROF!.map((pr) => {
    const m = new Map<number, number[]>();
    pr.pts.forEach((pt, i) => {
      const k = rhKey(Math.floor(pt.x / RH), Math.floor(pt.z / RH));
      const arr = m.get(k);
      if (arr) arr.push(i); else m.set(k, [i]);
    });
    return m;
  });
  return ROAD_HASH;
}

/**
 * The slope-limited bank envelope of every road bed point within reach: `cut` = min of (bed + BANK_G * offset),
 * `fill` = max of (bed - BANK_G * offset). Taking the envelope over all points (not only the nearest) keeps the bank
 * continuous where two road sections with different bed heights meet or run side by side.
 */
function roadBank(x: number, z: number): { cut: number; fill: number } {
  const hash = roadHash();
  const ci = Math.floor(x / RH), cj = Math.floor(z / RH);
  let cut = Infinity, fill = -Infinity;
  const R2 = BANK_REACH * BANK_REACH;
  ROAD_PROF!.forEach((pr, ri) => {
    for (let a = ci - 1; a <= ci + 1; a++) for (let b = cj - 1; b <= cj + 1; b++) {
      const cell = hash[ri].get(rhKey(a, b));
      if (!cell) continue;
      for (const i of cell) {
        const pt = pr.pts[i];
        const dd = (pt.x - x) * (pt.x - x) + (pt.z - z) * (pt.z - z);
        if (dd > R2) continue;
        const off = Math.max(0, Math.sqrt(dd) - ROAD_FLAT);
        const c = pt.h + BANK_G * off, f = pt.h - BANK_G * off;
        if (c < cut) cut = c;
        if (f > fill) fill = f;
      }
    }
  });
  return { cut, fill };
}

function roadTarget(x: number, z: number): { d: number; H: number } {
  const d = distToRing(x, z);
  if (d > BANK_REACH) return { d, H: ROAD_BANK_H };
  const hash = roadHash();
  const ci = Math.floor(x / RH), cj = Math.floor(z / RH);
  // nearest point on each road line; where a side road meets the ring the lines are blended by distance,
  // so their smoothed beds join without a step
  const near: { d: number; H: number }[] = [];
  ROAD_PROF!.forEach((pr, ri) => {
    const pts = pr.pts;
    const n = pts.length;
    let best = 1e18, H = ROAD_BANK_H;
    for (let a = ci - 1; a <= ci + 1; a++) for (let b = cj - 1; b <= cj + 1; b++) {
      const cell = hash[ri].get(rhKey(a, b));
      if (!cell) continue;
      for (const i of cell) {
        const pt = pts[i];
        const dd = (pt.x - x) * (pt.x - x) + (pt.z - z) * (pt.z - z);
        if (dd >= best) continue;
        best = dd;
        const q = pts[i + 1 < n ? i + 1 : (pr.closed ? 0 : i)];
        const vx = q.x - pt.x, vz = q.z - pt.z;
        const L2 = vx * vx + vz * vz;
        const u = L2 > 0 ? Math.max(0, Math.min(1, ((x - pt.x) * vx + (z - pt.z) * vz) / L2)) : 0;
        H = pt.h + (q.h - pt.h) * u;
      }
    }
    if (best < 1e17) near.push({ d: Math.sqrt(best), H });
  });
  if (!near.length) return { d, H: ROAD_BANK_H };
  let dMin = Infinity;
  for (const c of near) dMin = Math.min(dMin, c.d);
  let ws = 0, hs = 0;
  for (const c of near) {
    const w = Math.max(0, 1 - (c.d - dMin) / ROAD_JOIN);
    ws += w * w;
    hs += w * w * c.H;
  }
  return { d, H: hs / ws };
}

function applyRoad(r: Raw, x: number, z: number): void {
  const { d, H } = roadTarget(x, z);
  if (d > BANK_REACH) return;
  const pit = r.pit;
  if (d < 5.0 && pit === 0 && r.h < ROAD_BANK_H && r.h > -3) {
    const k = 1 - smoothstep(1.5, 5.0, d);
    r.h = lerp(r.h, ROAD_BANK_H, k * k * (3 - 2 * k));
    r.land = Math.max(r.land, 1 - smoothstep(1.9, 2.4, d));
  }
  // map 1.5: a cut into the hill is laid back to a ~37 degree bank (smooth-min with the natural ground), the
  // downhill side gets the mirror embankment; pad tops (padCore) and real DEM cliffs (bankGuard) are left alone.
  // Gentle ground is not touched, so there is no trench.
  if (pit === 0) {
    const core = padCore(x, z);
    if (core < 1) {
      const bk = roadBank(x, z);
      const hb = r.h > H ? cutTo(r.h, H, bk.cut, x, z, () => r.cliff) : fillTo(r.h, H, bk.fill, x, z, () => r.cliff);
      r.h = lerp(r.h, hb, 1 - core);
    }
  }
  if (d < ROAD_SHOULDER && pit < 0.85) {
    // smooth C1 distance-field shoulder: widen bed ease (0.85..1.55) to overlap sh (1.35..3.6), removing the kerb kink
    const bed = 1 - smoothstep(0.85, 1.55, d);
    const sh = 1 - smoothstep(1.35, ROAD_SHOULDER, d);
    const w = (bed * 0.47 + sh * 0.5) * (1 - pit);
    r.h = lerp(r.h, Math.max(0.6, H), w);
  }
  // soft coastal/height gate instead of a hard per-cell threshold on g.road / mask.b
  r.road = smoothstep(1.25, 0.55, d) * (1 - pit) * smoothstep(0.35, 0.65, r.land) * smoothstep(0.25, 0.45, r.h);
  if (d < 2.4 && pit === 0) r.land = Math.max(r.land, 1 - smoothstep(1.9, 2.4, d));
}

/**
 * 0.1.5: the 氣象站 yard: a level strip from the 中橫公路 to the station (it stood on the bank above the road cut).
 * Capsule from the nearest road point to the station, at the road's bed height.
 */
type Yard = { ax: number; az: number; bx: number; bz: number; ha: number; hb: number; r: number };
let YARDS: Yard[] | null = null;
function yards(): Yard[] {
  if (YARDS) return YARDS;
  const out: Yard[] = [];
  for (const l of LANDMARKS) {
    if (!l.at || l.build !== 'station') continue;
    const rp = nearestRoadPoint(l.at.x, l.at.z);
    const H = roadTarget(rp.x, rp.z).H;
    // extend a little past the station so its whole footprint is level
    const dx = l.at.x - rp.x, dz = l.at.z - rp.z, L = Math.hypot(dx, dz) || 1;
    out.push({ ax: rp.x, az: rp.z, bx: l.at.x + (dx / L) * 1.2, bz: l.at.z + (dz / L) * 1.2, ha: H, hb: H + 0.15, r: 2.4 });
  }
  YARDS = out;
  return out;
}
const YARD_EASE = 2.2;
function applyYards(r: Raw, x: number, z: number): void {
  for (const y of yards()) {
    if (x < Math.min(y.ax, y.bx) - y.r - BANK_REACH || x > Math.max(y.ax, y.bx) + y.r + BANK_REACH) continue;
    if (z < Math.min(y.az, y.bz) - y.r - BANK_REACH || z > Math.max(y.az, y.bz) + y.r + BANK_REACH) continue;
    const { d, t } = segDist(x, z, y.ax, y.az, y.bx, y.bz);
    const e = d - y.r;
    const rt = roadTarget(x, z);
    const target = rt.H + 0.15 * t;
    // level with the road beside it (following its grade), and the road bed itself left alone
    const away = smoothstep(1.0, 2.6, rt.d);
    if (away <= 0) continue;
    if (e <= 0) { r.h = lerp(r.h, target, away); continue; }
    if (r.h > target) r.h = lerp(r.h, cutBank(r.h, target, e, x, z, () => r.cliff), away);
    else if (e < YARD_EASE) r.h = lerp(r.h, target, (1 - smoothstep(0, YARD_EASE, e)) * away);
  }
}

// ---------------------------------------------------------------------------
// 0.1.5: footpaths (小徑) from every building door to the road network
// ---------------------------------------------------------------------------

/** nearest point on the road centre lines */
export function nearestRoadPoint(x: number, z: number): { x: number; z: number } {
  let best = Infinity, bx = x, bz = z;
  for (const [ax, az, cx, cz] of ROAD_SEGS) {
    const vx = cx - ax, vz = cz - az;
    const L2 = vx * vx + vz * vz;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2)) : 0;
    const px = ax + vx * t, pz = az + vz * t;
    const d = (px - x) ** 2 + (pz - z) ** 2;
    if (d < best) { best = d; bx = px; bz = pz; }
  }
  return { x: bx, z: bz };
}

/** every building / facility a footpath leads to (id = kind:village:x,z like the flora audit) */
export function pathTargets(): PathTarget[] {
  const out: PathTarget[] = [];
  for (const st of ALL_STRUCTURES) {
    const f = FOOTPRINT[st.kind];
    const box: Box2 = { x: st.x, z: st.z, yaw: st.yaw, hw: f.hw, hd: f.hd };
    // front door (local +Z faces the road / sea); 涼亭 are open all round, so the side nearest the road
    const door = st.kind === 'tagakal' ? undefined : { x: st.x + Math.sin(st.yaw) * (f.hd + 0.45), z: st.z + Math.cos(st.yaw) * (f.hd + 0.45) };
    out.push({ id: `${st.kind}:${st.village ?? '-'}:${st.x.toFixed(1)},${st.z.toFixed(1)}`, box, door });
  }
  const cl = FACILITIES.clinic;
  out.push({ id: 'clinic', box: { x: cl.x, z: cl.z, yaw: cl.yaw, ...CLINIC_FOOT }, door: { x: cl.x + Math.sin(cl.yaw) * (CLINIC_FOOT.hd + 0.45), z: cl.z + Math.cos(cl.yaw) * (CLINIC_FOOT.hd + 0.45) } });
  const fb = facilityBoxes();
  out.push({ id: 'terminal', box: fb[1] });
  for (const l of LANDMARKS) {
    if (!l.at) continue;
    if (l.build === 'station') out.push({ id: `station:${l.id}`, box: { x: l.at.x, z: l.at.z, yaw: 0, hw: 1.5, hd: 1.2 }, trail: true });
    if (l.build === 'lighthouse') out.push({ id: `lighthouse:${l.id}`, box: { x: l.at.x, z: l.at.z, yaw: 0, hw: 1.3, hd: 1.3 } });
  }
  // map 1.5 (plan 8.7): the 大天池 lookout gets a mountain trail from the road below (the lake is not near a road)
  for (const lk of LAKES) if (lk.id === 'big_lake') out.push({ id: `trail:${lk.id}`, box: { x: lk.view.x, z: lk.view.z, yaw: 0, hw: 0.3, hd: 0.3 }, trail: true });
  return out;
}

/** extra cost a mountain trail pays per step on steep ground (the baked relief; steeper than ~0.3 costs more and more) */
function trailCost(x: number, z: number): number {
  const e = 0.7;
  const gx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const gz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  const s = Math.hypot(gx, gz);
  return s > 0.3 ? 14 * Math.pow(s - 0.3, 1.5) : 0;
}

/** solid boxes the paths keep clear of (buildings, clinic, terminal, plane, yacht, built landmarks) */
export function pathSolidBoxes(): Box2[] {
  const boxes: Box2[] = ALL_STRUCTURES.map((st) => ({ x: st.x, z: st.z, yaw: st.yaw, ...FOOTPRINT[st.kind] }));
  boxes.push(...facilityBoxes());
  for (const l of LANDMARKS) {
    if (l.at && l.build === 'station') boxes.push({ x: l.at.x, z: l.at.z, yaw: 0, hw: 1.5, hd: 1.2 });
    if (l.at && l.build === 'lighthouse') boxes.push({ x: l.at.x, z: l.at.z, yaw: 0, hw: 1.3, hd: 1.3 });
  }
  return boxes;
}

/** ground a footpath must not cross: sea, taro basins (and their bunds), crater lakes, shore rocks */
export function pathBlocked(x: number, z: number): boolean {
  const n = naturalRaw(x, z);
  if (n.s < 0.03 && Math.hypot(x - HARBOUR_QUAY.x, z - HARBOUR_QUAY.z) > 6) return true;
  for (const f of TARO_FIELDS) {
    const { u, v } = fieldLocal(f, x, z);
    if (Math.abs(u) < (f.tiers * f.cellU) / 2 + 0.35 && Math.abs(v) < (f.cols * f.cellV) / 2 + 0.95) return true;
  }
  for (const lk of LAKES) if (Math.hypot(x - lk.x, z - lk.z) < lk.r + 1.0) return true;
  for (const l of LANDMARKS) if (l.rock && Math.hypot(x - l.rock.x, z - l.rock.z) < Math.min(1.6, l.rock.len * 0.32 + 0.4) + 0.6) return true;
  return false;
}

let FOOT: { paths: Footpath[]; failed: string[] } | null = null;
/** the planned footpaths (door → road / another path) */
export function footpaths(): { paths: Footpath[]; failed: string[] } {
  if (!FOOT) FOOT = planFootpaths(pathTargets(), { boxes: pathSolidBoxes(), blocked: pathBlocked, roadDist: distToRing, roadPoint: nearestRoadPoint, cost: trailCost });
  return FOOT;
}

/** path profile: segments (a → b) with the eased ground height at both ends, bucketed on a 3 m hash */
type PathSeg = { ax: number; az: number; bx: number; bz: number; ha: number; hb: number };
let PATH_HASH: Map<number, PathSeg[]> | null = null;
const PH = 3;
const phKey = (i: number, j: number): number => (i + 500) * 1000 + (j + 500);
function pathHash(): Map<number, PathSeg[]> {
  if (PATH_HASH) return PATH_HASH;
  const map = new Map<number, PathSeg[]>();
  const base = (x: number, z: number): number => {
    const r = shaped(x, z);
    applyRoad(r, x, z);
    applyYards(r, x, z);
    applyLakes(r, x, z);
    return r.h;
  };
  for (const p of footpaths().paths) {
    const pts = p.pts;
    if (pts.length < 2) continue;
    const s: number[] = [0];
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    const hs = pts.map((q) => base(q.x, q.z));
    const W = 2.2;
    const sm = hs.map((_, i) => {
      let ws = 0, hsum = 0;
      for (let j = 0; j < pts.length; j++) {
        const d = Math.abs(s[j] - s[i]);
        if (d > W) continue;
        const w = 1 - d / W;
        ws += w; hsum += w * hs[j];
      }
      return hsum / ws;
    });
    // ends meet the door terrace and the road (or the joined path) exactly
    const L = s[s.length - 1];
    const d0 = hs[0] - sm[0], d1 = hs[hs.length - 1] - sm[sm.length - 1];
    const E = Math.min(1.6, L / 2);
    for (let i = 0; i < pts.length; i++) {
      sm[i] += d0 * Math.max(0, 1 - s[i] / E) + d1 * Math.max(0, 1 - (L - s[i]) / E);
    }
    // gentle ramps: relax any step steeper than PATH_GRADE (cut the high side, fill the low side; ends stay put)
    for (let it = 0; it < 60; it++) {
      let moved = false;
      for (let i = 1; i < pts.length; i++) {
        const ds = Math.max(0.05, s[i] - s[i - 1]);
        const ex = Math.abs(sm[i] - sm[i - 1]) - PATH_GRADE * ds;
        if (ex <= 1e-3) continue;
        moved = true;
        const dir = Math.sign(sm[i] - sm[i - 1]);
        const a0 = i - 1 === 0 ? 0 : 0.5, a1 = i === pts.length - 1 ? 0 : 0.5;
        const tot = a0 + a1 || 1;
        sm[i - 1] += (dir * ex * a0) / tot;
        sm[i] -= (dir * ex * a1) / tot;
      }
      if (!moved) break;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const sg = { ax: pts[i].x, az: pts[i].z, bx: pts[i + 1].x, bz: pts[i + 1].z, ha: sm[i], hb: sm[i + 1] };
      const i0 = Math.floor((Math.min(sg.ax, sg.bx) - 1.6) / PH), i1 = Math.floor((Math.max(sg.ax, sg.bx) + 1.6) / PH);
      const j0 = Math.floor((Math.min(sg.az, sg.bz) - 1.6) / PH), j1 = Math.floor((Math.max(sg.az, sg.bz) + 1.6) / PH);
      for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) {
        const k = phKey(a, b);
        let arr = map.get(k);
        if (!arr) map.set(k, (arr = []));
        arr.push(sg);
      }
    }
  }
  PATH_HASH = map;
  return map;
}

/** distance to the nearest footpath centre line and its eased height there (d = Infinity when none near) */
export function pathTarget(x: number, z: number): { d: number; H: number } {
  const arr = pathHash().get(phKey(Math.floor(x / PH), Math.floor(z / PH)));
  if (!arr) return { d: Infinity, H: 0 };
  let best = Infinity, H = 0;
  for (const g of arr) {
    const vx = g.bx - g.ax, vz = g.bz - g.az;
    const L2 = vx * vx + vz * vz;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - g.ax) * vx + (z - g.az) * vz) / L2)) : 0;
    const d = Math.hypot(g.ax + vx * t - x, g.az + vz * t - z);
    if (d < best) { best = d; H = g.ha + (g.hb - g.ha) * t; }
  }
  return { d: best, H };
}

/** distance to the nearest footpath centre line */
export function distToPath(x: number, z: number): number {
  return pathTarget(x, z).d;
}

let correctedPaths: { pts: { x: number; z: number }[]; x0: number; x1: number; z0: number; z1: number }[] = [];
/** Distance to the original or corrected footpaths, used by walking and planting after the terrain is baked. */
export function distToWalkablePath(x: number, z: number): number {
  let best = distToPath(x, z);
  for (const p of correctedPaths) {
    if (x < p.x0 - Math.min(best, 4) || x > p.x1 + Math.min(best, 4) || z < p.z0 - Math.min(best, 4) || z > p.z1 + Math.min(best, 4)) continue;
    for (let i = 0; i < p.pts.length - 1; i++) {
      const a = p.pts[i], b = p.pts[i + 1];
      const vx = b.x - a.x, vz = b.z - a.z, L2 = vx * vx + vz * vz;
      const t = L2 > 0 ? clamp01(((x - a.x) * vx + (z - a.z) * vz) / L2) : 0;
      best = Math.min(best, Math.hypot(x - a.x - vx * t, z - a.z - vz * t));
    }
  }
  return best;
}

const PATH_EASE = 1.35;
/** steepest footpath ramp (rise per metre) */
const PATH_GRADE = 0.75;
function applyPath(r: Raw, x: number, z: number): void {
  const { d, H } = pathTarget(x, z);
  if (d >= PATH_EASE) return;
  const k = 1 - smoothstep(PATH_HALF - 0.1, PATH_EASE, d);
  const notRoad = 1 - r.road;
  if (r.pit < 0.3) r.h = lerp(r.h, H, k * (3 - 2 * k) * k * (1 - r.pit) * (0.15 + 0.85 * notRoad));
  r.path = smoothstep(PATH_HALF + 0.06, PATH_HALF - 0.22, d) * notRoad * (1 - r.pit);
}

/** 0.1.4: crater lakes (小天池 / 大天池): a flat bed under the water and a low rim around it */
function applyLakes(r: Raw, x: number, z: number): void {
  for (const lk of LAKES) {
    const d = Math.hypot(x - lk.x, z - lk.z);
    if (d > lk.r + 2.6) continue;
    const surf = lakeSurface(lk);
    const target = d < lk.r ? surf - 0.45 : surf + 0.12;
    const k = 1 - smoothstep(lk.r + 0.2, lk.r + 2.6, d);
    r.h = lerp(r.h, target, k);
  }
}

function raw(x: number, z: number): Raw {
  const r = shaped(x, z);
  applyRoad(r, x, z);
  applyYards(r, x, z);
  applyLakes(r, x, z);
  // 0.1.5: footpaths last, so nothing re-shapes them
  applyPath(r, x, z);
  let h = r.h;
  let land = r.land;
  const pit = r.pit;

  // Jimagaod
  const j = jimagaod(x, z);
  if (j.h > h) {
    h = j.h;
  }
  land = Math.max(land, j.mask);
  // soft instead of `land > 0.5` : the 0.06 floor on land used to switch on along the land = 0.5 contour
  if (h < 0.06 && pit === 0) h += (0.06 - h) * smoothstep(0.35, 0.65, land);

  r.h = h;
  r.land = land;
  return r;
}

// ---------------------------------------------------------------------------
// baked grid
// ---------------------------------------------------------------------------

/**
 * map 1.5: the whole of 蘭嶼 (x -122..123, z -111..111 at 23.52 u/km, the 開元港 breakwater a little west of it) plus
 * 小蘭嶼 (south-east, x 135..158, z 231..259) with a margin of sea; 0.5 u cells (~0.37 u before the 1.5x map: the
 * box is 2.6x bigger in area, so the cell grew to keep the grid at ~480k cells)
 */
export const TERRAIN_BOX = { xMin: -135, zMin: -122, xMax: 175, zMax: 272 };
export const GRID_CELL = 0.5;
export const GRID_NX = Math.round((TERRAIN_BOX.xMax - TERRAIN_BOX.xMin) / GRID_CELL) + 1;
export const GRID_NZ = Math.round((TERRAIN_BOX.zMax - TERRAIN_BOX.zMin) / GRID_CELL) + 1;
const CX = (TERRAIN_BOX.xMax - TERRAIN_BOX.xMin) / (GRID_NX - 1);
const CZ = (TERRAIN_BOX.zMax - TERRAIN_BOX.zMin) / (GRID_NZ - 1);

export interface Grid {
  h: Float32Array;
  land: Float32Array;
  cliff: Float32Array;
  road: Float32Array;
  terrace: Float32Array;
  /** 0.1.5: footpaths */
  wall: Float32Array;
  path: Float32Array;
  bund: Float32Array;
  village: Float32Array;
  pit: Float32Array;
  runway: Float32Array;
  slope: Float32Array;
  curv: Float32Array;
  forest: Float32Array;
}

let GRID: Grid | null = null;

function allocGrid(): Grid {
  const n = GRID_NX * GRID_NZ;
  return {
    h: new Float32Array(n),
    land: new Float32Array(n),
    cliff: new Float32Array(n),
    road: new Float32Array(n),
    terrace: new Float32Array(n),
    wall: new Float32Array(n),
    path: new Float32Array(n),
    bund: new Float32Array(n),
    village: new Float32Array(n),
    pit: new Float32Array(n),
    runway: new Float32Array(n),
    slope: new Float32Array(n),
    curv: new Float32Array(n),
    forest: new Float32Array(n),
  };
}

function fillRawRows(g: Grid, j0: number, j1: number): void {
  for (let j = j0; j < j1; j++) {
    const z = TERRAIN_BOX.zMin + j * CZ;
    for (let i = 0; i < GRID_NX; i++) {
      const x = TERRAIN_BOX.xMin + i * CX;
      const r = raw(x, z);
      const k = j * GRID_NX + i;
      g.h[k] = r.h;
      g.land[k] = r.land;
      g.cliff[k] = r.cliff;
      g.road[k] = r.road;
      g.terrace[k] = r.terrace;
      g.wall[k] = r.wall;
      g.path[k] = r.path;
      g.bund[k] = r.bund;
      g.village[k] = r.village;
      g.pit[k] = r.pit;
      g.runway[k] = r.runway;
    }
  }
}

function fillSlope(g: Grid): void {
  // slope + curvature (concavity => gullies / AO; convexity => ridge highlights)
  for (let j = 0; j < GRID_NZ; j++) {
    for (let i = 0; i < GRID_NX; i++) {
      const k = j * GRID_NX + i;
      const iL = Math.max(0, i - 1);
      const iR = Math.min(GRID_NX - 1, i + 1);
      const jU = Math.max(0, j - 1);
      const jD = Math.min(GRID_NZ - 1, j + 1);
      const hl = g.h[j * GRID_NX + iL];
      const hr = g.h[j * GRID_NX + iR];
      const hu = g.h[jU * GRID_NX + i];
      const hd = g.h[jD * GRID_NX + i];
      const gx = (hr - hl) / ((iR - iL) * CX);
      const gz = (hd - hu) / ((jD - jU) * CZ);
      g.slope[k] = Math.hypot(gx, gz);
      g.curv[k] = (hl + hr + hu + hd) * 0.25 - g.h[k];
    }
  }
}

function fillForestRows(g: Grid, j0: number, j1: number): void {
  // forest density: mid-slope, not on roads / villages / terraces / bare cliffs
  for (let j = j0; j < j1; j++) {
    const z = TERRAIN_BOX.zMin + j * CZ;
    for (let i = 0; i < GRID_NX; i++) {
      const x = TERRAIN_BOX.xMin + i * CX;
      const k = j * GRID_NX + i;
      const h = g.h[k];
      if (g.land[k] < 0.9 || h < 1.6) continue;
      const n = fbm(x * 0.075 + 40, z * 0.075 - 12, 4);
      const n2 = noise(x * 0.3 + 7, z * 0.3 - 2);
      // forests gather in gullies & sheltered mid-slopes; convex ridgelines stay open grass/rock
      let f = smoothstep(0.5, 0.66, n * 0.85 + g.curv[k] * 5.5 + smoothstep(3, 9, h) * 0.18 - smoothstep(16, 21, h) * 0.3 + n2 * 0.12);
      f *= 1 - smoothstep(0.02, 0.12, -g.curv[k]) * 0.8;
      f *= 1 - smoothstep(2.0, 3.0, g.slope[k]);
      f *= 1 - g.village[k];
      f *= 1 - g.road[k];
      f *= 1 - g.path[k];
      f *= 1 - g.runway[k];
      f *= 1 - smoothstep(0.0, 0.3, g.terrace[k]);
      // 青青草原 grassland headland stays open
      f *= 1 - gauss(x, z, QQ.x, QQ.z, 7 * K, 5 * K); // 青青草原 stays open grass
      // keep taro field surroundings and coastal belt open
      for (const tfld of TARO_FIELDS) f *= 1 - gauss(x, z, tfld.cx, tfld.cz, 6, 6) * 0.9;
      g.forest[k] = clamp01(f);
    }
  }
}

/** Repaint corrected footpaths. Only g.path and the forest mask change; every height stays as baked. */
export function repaintFootpaths(g: Grid, before: readonly Footpath[], after: readonly Footpath[]): void {
  const oldSet = new Set(before), newSet = new Set(after);
  correctedPaths = after.filter((p) => !oldSet.has(p)).map((p) => ({
    pts: p.pts,
    x0: Math.min(...p.pts.map((q) => q.x)), x1: Math.max(...p.pts.map((q) => q.x)),
    z0: Math.min(...p.pts.map((q) => q.z)), z1: Math.max(...p.pts.map((q) => q.z)),
  }));
  const affected = new Set<number>();
  for (const p of [...before.filter((p) => !newSet.has(p)), ...after.filter((p) => !oldSet.has(p))]) {
    for (let i = 0; i < p.pts.length - 1; i++) {
      const a = p.pts[i], b = p.pts[i + 1];
      const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - 1 - TERRAIN_BOX.xMin) / CX));
      const i1 = Math.min(GRID_NX - 1, Math.ceil((Math.max(a.x, b.x) + 1 - TERRAIN_BOX.xMin) / CX));
      const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - 1 - TERRAIN_BOX.zMin) / CZ));
      const j1 = Math.min(GRID_NZ - 1, Math.ceil((Math.max(a.z, b.z) + 1 - TERRAIN_BOX.zMin) / CZ));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) affected.add(j * GRID_NX + i);
    }
  }
  const distance = (paths: readonly Footpath[], x: number, z: number): number => {
    let best = Infinity;
    for (const p of paths) for (let i = 0; i < p.pts.length - 1; i++) {
      const a = p.pts[i], b = p.pts[i + 1];
      if (x < Math.min(a.x, b.x) - 1 || x > Math.max(a.x, b.x) + 1 || z < Math.min(a.z, b.z) - 1 || z > Math.max(a.z, b.z) + 1) continue;
      const vx = b.x - a.x, vz = b.z - a.z, L2 = vx * vx + vz * vz;
      const t = L2 > 0 ? clamp01(((x - a.x) * vx + (z - a.z) * vz) / L2) : 0;
      best = Math.min(best, Math.hypot(x - a.x - vx * t, z - a.z - vz * t));
    }
    return best;
  };
  // only paths near the affected area need to be considered
  let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  for (const k of affected) {
    const x = TERRAIN_BOX.xMin + (k % GRID_NX) * CX, z = TERRAIN_BOX.zMin + Math.floor(k / GRID_NX) * CZ;
    xMin = Math.min(xMin, x); xMax = Math.max(xMax, x); zMin = Math.min(zMin, z); zMax = Math.max(zMax, z);
  }
  const near = after.filter((p) => p.pts.some((q) => q.x >= xMin - 2 && q.x <= xMax + 2 && q.z >= zMin - 2 && q.z <= zMax + 2));
  for (const k of affected) {
    const x = TERRAIN_BOX.xMin + (k % GRID_NX) * CX, z = TERRAIN_BOX.zMin + Math.floor(k / GRID_NX) * CZ;
    const old = g.path[k];
    const next = smoothstep(PATH_HALF + 0.06, PATH_HALF - 0.22, distance(near, x, z)) * (1 - g.road[k]) * (1 - g.pit[k]);
    g.path[k] = next;
    if (next > old && old < 1) g.forest[k] *= (1 - next) / (1 - old);
  }
}

function finishGrid(g: Grid): Grid {
  GRID = g;
  return g;
}

export function grid(): Grid {
  if (GRID) return GRID;
  const g = allocGrid();
  fillRawRows(g, 0, GRID_NZ);
  fillSlope(g);
  fillForestRows(g, 0, GRID_NZ);
  return finishGrid(g);
}

/** Same bake as grid(), but yields so iOS Safari can paint the boot screen and not kill a long script. */
export async function gridAsync(onProgress?: (p: number) => void): Promise<Grid> {
  if (GRID) return GRID;
  const g = allocGrid();
  const rawStep = 4;
  for (let j = 0; j < GRID_NZ; j += rawStep) {
    fillRawRows(g, j, Math.min(GRID_NZ, j + rawStep));
    onProgress?.(0.82 * Math.min(1, (j + rawStep) / GRID_NZ));
    await yieldIfBusy();
  }
  fillSlope(g);
  onProgress?.(0.86);
  await yieldToUi();
  const forestStep = 10;
  for (let j = 0; j < GRID_NZ; j += forestStep) {
    fillForestRows(g, j, Math.min(GRID_NZ, j + forestStep));
    onProgress?.(0.86 + 0.14 * Math.min(1, (j + forestStep) / GRID_NZ));
    await yieldIfBusy();
  }
  return finishGrid(g);
}

function bilerp(arr: Float32Array, x: number, z: number, outside: number): number {
  const fx = (x - TERRAIN_BOX.xMin) / CX;
  const fz = (z - TERRAIN_BOX.zMin) / CZ;
  if (fx < 0 || fz < 0 || fx > GRID_NX - 1 || fz > GRID_NZ - 1) return outside;
  const i = Math.min(GRID_NX - 2, Math.floor(fx));
  const j = Math.min(GRID_NZ - 2, Math.floor(fz));
  const tx = fx - i;
  const tz = fz - j;
  const k = j * GRID_NX + i;
  const a = arr[k];
  const b = arr[k + 1];
  const c = arr[k + GRID_NX];
  const d = arr[k + GRID_NX + 1];
  // match the terrain mesh triangulation exactly: island.ts splits each cell along the b–c diagonal
  // (triangles a,c,b and b,c,d), so interpolate inside the matching triangle instead of plain bilinear.
  if (tx + tz < 1) return a + (b - a) * tx + (c - a) * tz;
  return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
}

export function getHeight(x: number, z: number): number {
  return bilerp(grid().h, x, z, -7.5);
}

export function sample(x: number, z: number): Sample {
  const g = grid();
  const h = bilerp(g.h, x, z, -7.5);
  const land = bilerp(g.land, x, z, 0);
  const cliff = bilerp(g.cliff, x, z, 0);
  const road = bilerp(g.road, x, z, 0);
  const terrace = bilerp(g.terrace, x, z, 0);
  const path = bilerp(g.path, x, z, 0);
  const bund = bilerp(g.bund, x, z, 0);
  const village = bilerp(g.village, x, z, 0);
  const slope = bilerp(g.slope, x, z, 0);
  const forest = bilerp(g.forest, x, z, 0);
  const rock = clamp01(smoothstep(1.35, 2.2, slope) * (1 - forest) + cliff * smoothstep(0.6, 1.3, slope) * 0.5) * land;
  const beach = land * (1 - cliff) * smoothstep(1.4, 0.45, h) * (1 - village * 0.5);
  const sand = Math.max(beach, (1 - land) * smoothstep(-1.2, -0.1, h));
  const grass = Math.max(0, land - sand - rock * 0.8 - terrace * 0.8 - road * 0.8);
  return {
    height: h,
    mask: land,
    beach,
    road,
    terrace,
    path,
    sand,
    rock,
    grass,
    seabed: h < 0 ? 1 : 0,
    cliff,
    village,
    forest,
    slope,
    bund,
  };
}

/** Light sampler for hot bakes that only need height + land mask (land field). */
export function sampleHM(x: number, z: number): { height: number; mask: number } {
  const g = grid();
  return { height: bilerp(g.h, x, z, -7.5), mask: bilerp(g.land, x, z, 0) };
}

export function getSlope(x: number, z: number): number {
  return bilerp(grid().slope, x, z, 0);
}

export const WATER_LEVEL = 0;
export const WALK_WATER_MARGIN = 0.16;
/**
 * map 1.5: there is no height cap any more (the 氣象站 and 大天池 are high up). The ground gradient (rise / run) above
 * which off-road ground is not walkable: 1.0 = 45 degrees. Roads and trails are exempt (collision.ts canStand).
 */
export const WALK_MAX_SLOPE = 1.0;
/** slope speed curve: walking speed factor is 1 on flat ground and falls to this at WALK_MAX_SLOPE (45 degrees) */
export const SLOPE_SPEED_MIN = 0.35;
/** on a road or trail the slope slows you only this fraction as much */
export const SLOPE_SPEED_ROAD_SHARE = 0.3;

/** Sunken 水芋田 basin (not the surrounding stone bund). */
export function inTaroBasin(x: number, z: number): boolean {
  return bilerp(grid().terrace, x, z, 0) > 0.42;
}

