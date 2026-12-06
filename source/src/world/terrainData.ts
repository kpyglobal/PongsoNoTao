/**
 * Map 1.5×: the baked real-elevation grid (SRTM 30 m, coast-aware smoothing, vertical exaggeration 2×, 23.52 u/km).
 * 1 u cells, uint16: 0 = not land, else height_u = (v - 1) / 2000. See scripts/map-1.5/README.md.
 * The grid is a base64 module (scripts/map-1.5/export-runtime-ts.mjs), decoded once on first use.
 */
import { TERRAIN_GRID_B64, TERRAIN_GRID_META } from './data/terrainGridB64';

const { nx: NX, nz: NZ, x0: X0, z0: Z0, cell: CELL } = TERRAIN_GRID_META;

let DATA: Uint16Array | null = null;

function decode(): Uint16Array {
  const bin = atob(TERRAIN_GRID_B64);
  const n = bin.length >> 1;
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) out[i] = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
  return out;
}

function data(): Uint16Array {
  return DATA ?? (DATA = decode());
}

/** the baked height (game units) of the cell at index (i, j), or -1 when the cell is not land / outside the grid */
export function terrainCell(i: number, j: number): number {
  if (i < 0 || j < 0 || i >= NX || j >= NZ) return -1;
  const v = data()[j * NX + i];
  return v === 0 ? -1 : (v - 1) / 2000;
}

/**
 * The baked land height at (x, z) in game units. The four surrounding cells are blended with their land cells only, so
 * the value stays a real height right up to the coast (a plain bilinear would be pulled to 0 by the sea cells).
 * Returns -1 where all four are not land.
 */
export function terrainHeight(x: number, z: number): number {
  const fx = (x - X0) / CELL;
  const fz = (z - Z0) / CELL;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const a = terrainCell(i, j);
  const b = terrainCell(i + 1, j);
  const c = terrainCell(i, j + 1);
  const d = terrainCell(i + 1, j + 1);
  const wa = (1 - tx) * (1 - tz), wb = tx * (1 - tz), wc = (1 - tx) * tz, wd = tx * tz;
  let ws = 0, hs = 0;
  if (a >= 0) { ws += wa; hs += wa * a; }
  if (b >= 0) { ws += wb; hs += wb * b; }
  if (c >= 0) { ws += wc; hs += wc * c; }
  if (d >= 0) { ws += wd; hs += wd * d; }
  return ws > 1e-6 ? hs / ws : -1;
}

/** 0..1 land coverage at (x, z): bilinear blend of the 0 / 1 land flags of the four surrounding cells */
export function terrainCoverage(x: number, z: number): number {
  const fx = (x - X0) / CELL;
  const fz = (z - Z0) / CELL;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const f = (a: number, b: number): number => (terrainCell(a, b) >= 0 ? 1 : 0);
  return (f(i, j) * (1 - tx) + f(i + 1, j) * tx) * (1 - tz) + (f(i, j + 1) * (1 - tx) + f(i + 1, j + 1) * tx) * tz;
}

/** distance (game units, capped at maxR) from (x, z) to the nearest land cell centre; 0 when the point is on land */
export function terrainLandDist(x: number, z: number, maxR: number): number {
  if (terrainCoverage(x, z) >= 0.5) return 0;
  const ci = Math.round((x - X0) / CELL);
  const cj = Math.round((z - Z0) / CELL);
  const r = Math.ceil(maxR / CELL);
  let best = maxR * maxR;
  for (let dj = -r; dj <= r; dj++) {
    for (let di = -r; di <= r; di++) {
      if (terrainCell(ci + di, cj + dj) < 0) continue;
      const dx = X0 + (ci + di) * CELL - x;
      const dz = Z0 + (cj + dj) * CELL - z;
      best = Math.min(best, dx * dx + dz * dz);
    }
  }
  return Math.sqrt(best);
}

/** highest baked cell (game units) */
export const TERRAIN_PEAK_U = 23.14;
