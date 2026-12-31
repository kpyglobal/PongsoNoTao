import { roadPolylines } from '../world/height';
import { walkablePaths } from '../world/walkablePaths';

/**
 * S2 2.1: route along the baked road / footpath network (no navmesh). The ring road and every door footpath become one
 * small graph (nodes ~1.5 m apart, joined where polylines meet); Dijkstra runs on it. The far guide arrow aims at a
 * point a little way along the route, so it points the way to walk instead of straight through houses and water.
 */
export interface Pt { x: number; z: number }

interface Graph {
  xs: number[];
  zs: number[];
  adj: { to: number; w: number }[][];
}

const ROAD_STEP = 1.5;
const PATH_STEP = 1.5;
const JOIN_R = 1.6;
/** the start / goal must be this close to the network, otherwise there is no route (caller falls back to straight) */
const ACCESS_MAX = 40;

/** guideRoute ignores a route longer than DETOUR_MAX x straight + DETOUR_SLACK (m) */
export const DETOUR_MAX = 2.2;
export const DETOUR_SLACK = 20;

let G: Graph | null = null;

function build(): Graph {
  const g: Graph = { xs: [], zs: [], adj: [] };
  const poly: number[] = [];
  const addPoly = (pts: readonly Pt[], step: number, id: number): void => {
    let prev = -1;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      // resample the segment a → b so nodes are at most `step` apart
      const n = b ? Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step)) : 1;
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const x = b ? a.x + (b.x - a.x) * t : a.x;
        const z = b ? a.z + (b.z - a.z) * t : a.z;
        const idx = g.xs.length;
        g.xs.push(x);
        g.zs.push(z);
        g.adj.push([]);
        poly.push(id);
        if (prev >= 0) link(g, prev, idx);
        prev = idx;
      }
    }
  };
  let id = 0;
  for (const pl of roadPolylines()) addPoly(pl.map(([x, z]) => ({ x, z })), ROAD_STEP, id++);
  for (const fp of walkablePaths().paths) addPoly(fp.pts, PATH_STEP, id++);
  // join polylines that touch (road ends, footpath foot on the road, footpath on footpath)
  const cell = 3;
  const hash = new Map<string, number[]>();
  const key = (i: number, j: number): string => `${i},${j}`;
  for (let i = 0; i < g.xs.length; i++) {
    const k = key(Math.floor(g.xs[i] / cell), Math.floor(g.zs[i] / cell));
    (hash.get(k) ?? hash.set(k, []).get(k)!).push(i);
  }
  for (let i = 0; i < g.xs.length; i++) {
    const ci = Math.floor(g.xs[i] / cell);
    const cj = Math.floor(g.zs[i] / cell);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        for (const j of hash.get(key(ci + di, cj + dj)) ?? []) {
          if (j <= i || poly[j] === poly[i]) continue;
          if (Math.hypot(g.xs[i] - g.xs[j], g.zs[i] - g.zs[j]) <= JOIN_R) link(g, i, j);
        }
      }
    }
  }
  return g;
}

function link(g: Graph, a: number, b: number): void {
  const w = Math.hypot(g.xs[a] - g.xs[b], g.zs[a] - g.zs[b]);
  g.adj[a].push({ to: b, w });
  g.adj[b].push({ to: a, w });
}

function nearest(g: Graph, p: Pt): { i: number; d: number } {
  let bi = -1;
  let bd = Infinity;
  for (let i = 0; i < g.xs.length; i++) {
    const d = Math.hypot(g.xs[i] - p.x, g.zs[i] - p.z);
    if (d < bd) { bd = d; bi = i; }
  }
  return { i: bi, d: bd };
}

/** route from `from` to `to` over roads and footpaths: [from, ...network points..., to]; null when either end is far from the network or unconnected */
export function roadRoute(from: Pt, to: Pt): Pt[] | null {
  G ??= build();
  const g = G;
  if (!g.xs.length) return null;
  const s = nearest(g, from);
  const e = nearest(g, to);
  if (s.d > ACCESS_MAX || e.d > ACCESS_MAX) return null;
  const n = g.xs.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap: [number, number][] = [[0, s.i]];
  dist[s.i] = 0;
  const push = (f: number, k: number): void => {
    heap.push([f, k]);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p][0] <= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        c = m;
      }
    }
    return top;
  };
  let found = false;
  while (heap.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    if (u === e.i) { found = true; break; }
    for (const { to: v, w } of g.adj[u]) {
      const nd = d + w;
      if (nd < dist[v]) {
        dist[v] = nd;
        prev[v] = u;
        push(nd, v);
      }
    }
  }
  if (!found) return null;
  const mid: Pt[] = [];
  for (let u = e.i; u >= 0; u = prev[u]) mid.push({ x: g.xs[u], z: g.zs[u] });
  mid.reverse();
  return [{ x: from.x, z: from.z }, ...mid, { x: to.x, z: to.z }];
}

/** debug / checks: graph size, connected components and the largest one's node share */
export function roadGraphInfo(): { nodes: number; components: number; largest: number } {
  G ??= build();
  const n = G.xs.length;
  const comp = new Int32Array(n).fill(-1);
  let components = 0;
  let largest = 0;
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    let size = 0;
    const stack = [s];
    comp[s] = components;
    while (stack.length) {
      const u = stack.pop()!;
      size++;
      for (const { to } of G.adj[u]) if (comp[to] < 0) { comp[to] = components; stack.push(to); }
    }
    largest = Math.max(largest, size);
    components++;
  }
  return { nodes: n, components, largest };
}

/** total length of a polyline */
export function routeLength(r: Pt[]): number {
  let L = 0;
  for (let i = 1; i < r.length; i++) L += Math.hypot(r[i].x - r[i - 1].x, r[i].z - r[i - 1].z);
  return L;
}

/** the point `ahead` metres along the route from its start (the goal when it is shorter) */
export function pointAlong(r: Pt[], ahead: number): Pt {
  let acc = 0;
  for (let i = 1; i < r.length; i++) {
    const seg = Math.hypot(r[i].x - r[i - 1].x, r[i].z - r[i - 1].z);
    if (acc + seg >= ahead && seg > 0) {
      const t = (ahead - acc) / seg;
      return { x: r[i - 1].x + (r[i].x - r[i - 1].x) * t, z: r[i - 1].z + (r[i].z - r[i - 1].z) * t };
    }
    acc += seg;
  }
  return r[r.length - 1];
}

/** cached route for the guide: rebuilt when the target moved, or the player strayed from where it was planned */
let cache: { tx: number; tz: number; px: number; pz: number; route: Pt[] | null } | null = null;
export function guideRoute(p: Pt, target: Pt): Pt[] | null {
  const c = cache;
  if (c && Math.hypot(c.tx - target.x, c.tz - target.z) < 2 && Math.hypot(c.px - p.x, c.pz - p.z) < 5) return c.route;
  let route = roadRoute(p, target);
  // the ring road can wind far round for places that are close as the crow flies: then walk straight (the player can)
  if (route && routeLength(route) > Math.hypot(target.x - p.x, target.z - p.z) * DETOUR_MAX + DETOUR_SLACK) route = null;
  cache = { tx: target.x, tz: target.z, px: p.x, pz: p.z, route };
  return route;
}
