import { canStand, PLAYER_RADIUS } from '../world/collision';
import { TERRAIN_BOX } from '../world/height';

/**
 * playfix r2 F4: a real walking route for guidance. A* over the island on a 1 m grid of standable ground (the same
 * canStand the stick uses: houses, walls, water, cliffs). The straight-line arrow pointed through walls; this finds the
 * way round (e.g. 大森山 only from the south). Cells are tested lazily and remembered, so only the first search
 * near a place pays for the collision queries.
 */
export interface Pt { x: number; z: number }

const CELL = 1;
const { xMin, zMin, xMax, zMax } = TERRAIN_BOX;
const W = Math.ceil((xMax - xMin) / CELL) + 1;
const H = Math.ceil((zMax - zMin) / CELL) + 1;
let cells: Int8Array | null = null; // 0 unknown, 1 standable, -1 blocked

const gi = (x: number): number => Math.round((x - xMin) / CELL);
const gj = (z: number): number => Math.round((z - zMin) / CELL);

function open(i: number, j: number): boolean {
  if (i < 0 || j < 0 || i >= W || j >= H) return false;
  cells ??= new Int8Array(W * H);
  const k = j * W + i;
  if (!cells[k]) cells[k] = canStand(xMin + i * CELL, zMin + j * CELL, PLAYER_RADIUS) ? 1 : -1;
  return cells[k] === 1;
}

/** true when the straight line a → b is open ground all the way (checked every 0.6 m) */
export function lineClear(a: Pt, b: Pt): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.6));
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    if (!canStand(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, PLAYER_RADIUS * 0.8)) return false;
  }
  return true;
}

/** nearest standable cell to a point (search out to `max` cells), or null */
function snap(p: Pt, max = 8): { i: number; j: number } | null {
  const ci = gi(p.x), cj = gj(p.z);
  if (open(ci, cj)) return { i: ci, j: cj };
  for (let r = 1; r <= max; r++) {
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      if (open(ci + di, cj + dj)) return { i: ci + di, j: cj + dj };
    }
  }
  return null;
}

/**
 * walking route from `a` to within `reach` m of `b` (cell centres, straight runs merged; first point = a, last = near b);
 * null when the grid has no way (or the search gave up)
 */
export function walkRoute(a: Pt, b: Pt, reach = 1.5, cap = 160000): Pt[] | null {
  const s = snap(a);
  const e = snap(b, 12);
  if (!s || !e) return null;
  const goalK = e.j * W + e.i;
  const g = new Float32Array(W * H).fill(Infinity);
  const from = new Int32Array(W * H).fill(-1);
  const closed = new Uint8Array(W * H);
  const h = (i: number, j: number): number => Math.hypot(i - e.i, j - e.j) * CELL;
  const heap: [number, number][] = [];
  const push = (f: number, k: number): void => {
    heap.push([f, k]);
    let n = heap.length - 1;
    while (n > 0) { const p = (n - 1) >> 1; if (heap[p][0] <= heap[n][0]) break; [heap[p], heap[n]] = [heap[n], heap[p]]; n = p; }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let n = 0;
      for (;;) {
        const l = n * 2 + 1, r = l + 1;
        let m = n;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === n) break;
        [heap[m], heap[n]] = [heap[n], heap[m]];
        n = m;
      }
    }
    return top;
  };
  const sk = s.j * W + s.i;
  g[sk] = 0;
  push(h(s.i, s.j), sk);
  let reached = -1;
  for (let steps = 0; heap.length && steps < cap; steps++) {
    const [, k] = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    const i = k % W, j = (k - i) / W;
    if (k === goalK || h(i, j) <= reach) { reached = k; break; }
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (!open(ni, nj)) continue;
      if (di && dj && (!open(i + di, j) || !open(i, j + dj))) continue; // no corner cutting
      const nk = nj * W + ni;
      if (closed[nk]) continue;
      // a thin wall between two standable cell centres: the step itself must be open too
      if (!canStand(xMin + (i + ni) * 0.5 * CELL, zMin + (j + nj) * 0.5 * CELL, PLAYER_RADIUS * 0.8)) continue;
      const ng = g[k] + (di && dj ? 1.4142 : 1) * CELL;
      if (ng < g[nk]) { g[nk] = ng; from[nk] = k; push(ng + h(ni, nj), nk); }
    }
  }
  if (reached < 0) return null;
  const cellsPath: Pt[] = [];
  for (let k = reached; k >= 0; k = from[k]) {
    const i = k % W, j = (k - i) / W;
    cellsPath.push({ x: xMin + i * CELL, z: zMin + j * CELL });
  }
  cellsPath.reverse();
  // string-pull: keep a point only when the straight line to the next kept point is blocked
  const out: Pt[] = [{ x: a.x, z: a.z }];
  let anchor = out[0];
  for (let k = 1; k < cellsPath.length; k++) {
    if (!lineClear(anchor, cellsPath[k])) {
      anchor = cellsPath[Math.max(0, k - 1)];
      out.push(anchor);
    }
  }
  out.push(cellsPath[cellsPath.length - 1]);
  return out;
}

let cache: { key: string; at: number; path: Pt[] } | null = null;

/**
 * guidance aim point: null when the straight line to the target is open (point straight at it). Otherwise the route is
 * found (and kept ~2 s / until the player is far off it) and the aim is a point `look` m ahead along it.
 * `route` gets the whole path for the footprint trail.
 */
let clearMemo: { key: string; at: number; x: number; z: number; clear: boolean } | null = null;

export function walkAim(from: Pt, to: Pt, look: number, now: number): { aim: Pt; path: Pt[] } | null {
  const ck = `${Math.round(to.x)},${Math.round(to.z)}`;
  if (!clearMemo || clearMemo.key !== ck || now - clearMemo.at > 400 || Math.hypot(clearMemo.x - from.x, clearMemo.z - from.z) > 1) {
    clearMemo = { key: ck, at: now, x: from.x, z: from.z, clear: lineClear(from, to) };
  }
  if (clearMemo.clear) return null;
  const key = `${Math.round(to.x)},${Math.round(to.z)}`;
  const stale = !cache || cache.key !== key || now - cache.at > 2000 || distToPath(cache.path, from) > 6;
  if (stale) {
    const p = walkRoute(from, to, 1.5);
    cache = p ? { key, at: now, path: p } : { key, at: now, path: [] };
  }
  const path = cache!.path;
  if (path.length < 2) return null;
  // restart the route at the player
  const full = [{ x: from.x, z: from.z }, ...path.slice(1)];
  return { aim: along(full, look), path: full };
}

function distToPath(path: Pt[], p: Pt): number {
  let best = Infinity;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
    best = Math.min(best, Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z));
  }
  return best;
}

function along(path: Pt[], d: number): Pt {
  let left = d;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l >= left) return { x: a.x + ((b.x - a.x) * left) / (l || 1), z: a.z + ((b.z - a.z) * left) / (l || 1) };
    left -= l;
  }
  return path[path.length - 1];
}

/** metres² of open ground connected to `p` within `r` m (4-neighbour flood on a 1 m grid, thin walls respected); 0 when p is not standable */
export function openArea(p: Pt, r = 14, cap = 600): number {
  const sx = Math.round(p.x), sz = Math.round(p.z);
  if (!canStand(p.x, p.z, PLAYER_RADIUS)) return 0;
  const seen = new Set<string>([`${sx},${sz}`]);
  const q: Pt[] = [{ x: sx, z: sz }];
  while (q.length && seen.size < cap) {
    const c = q.pop()!;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: c.x + dx, z: c.z + dz };
      const k = `${n.x},${n.z}`;
      if (seen.has(k) || Math.hypot(n.x - p.x, n.z - p.z) > r) continue;
      if (!canStand(n.x, n.z, PLAYER_RADIUS) || !canStand((n.x + c.x) / 2, (n.z + c.z) / 2, PLAYER_RADIUS * 0.8)) continue;
      seen.add(k);
      q.push(n);
    }
  }
  return seen.size;
}

/** the standable spot nearest `start` that has room around it (not a pocket between sheds, canoes or a wall) */
export function roomyStand(start: Pt, minArea = 120): Pt {
  if (openArea(start) >= minArea) return start;
  for (let r = 1.5; r <= 18; r += 1.5) {
    const n = Math.round((2 * Math.PI * r) / 1.5);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const c = { x: start.x + Math.cos(a) * r, z: start.z + Math.sin(a) * r };
      if (openArea(c) >= minArea) return c;
    }
  }
  return start;
}
