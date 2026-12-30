/**
 * 0.1.5: roaming goat herds (山羊群) that graze and wander in small groups.
 * Mostly black Lanyu goats, with a few brown or white coats. Ideas reused from
 * the parked 0.1.5 world work, without pens, pigs, or scooter road-blocks.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canStand, findSafeStand } from './collision';
import { distToRing, getHeight, getSlope } from './height';
import { LANDMARKS, RING_ROAD, VILLAGE_DEFS, type Vec2 } from './layout';
import { rng } from './textures';
import { wname } from './names';

export type GoatCoat = 'black' | 'brown' | 'white';
export type AnimalPeriod = 'dawn' | 'day' | 'dusk' | 'night';
export interface HerdDef {
  id: string;
  zh: string;
  owner: string;
  n: number;
  spots: { kind: 'graze' | 'shore' | 'cliff' | 'road'; x: number; z: number }[];
  home: Vec2;
}

interface Goat {
  x: number; z: number; vx: number; vz: number; yaw: number; coat: GoatCoat; herd: number; phase: number; graze: number;
  travel?: boolean; way?: Vec2; look?: number; remaining?: number;
}
/** Navigation field shared by a herd: distance to its destination around obstacles, and the next cell to take. */
interface GoatFlow { x0: number; z0: number; nx: number; nz: number; cell: number; dist: Float32Array; next: Int32Array }
interface Herd { def: HerdDef; target: number; tx: number; tz: number; dwell: number; flow?: GoatFlow; routeTx?: number; routeTz?: number }

const GOAT_R = 0.22;
const SPEED = 0.55;
const ACTIVE_R = 75;

/** [id, zh, place or landmark id, n, brown, white] — the rest are black */
const HERD_SEEDS: [string, string, string, number, number, number][] = [
  ['herd_hutou', '虎頭坡的羊群', 'hutou_slope', 7, 1, 1],
  ['herd_hongtou', '紅頭山的羊群', 'hongtoushan', 6, 1, 1],
  ['herd_thatch', '茅草坡的羊群', 'thatch_field', 5, 1, 0],
  ['herd_badai', '八代灣的羊群', 'badai_view', 8, 1, 2],
  ['herd_dasen', '大天池下的羊群', 'big_lake_view', 6, 1, 1],
  ['herd_tianchi', '小天池旁的羊群', 'small_lake_view', 4, 1, 0],
];

function goatOk(x: number, z: number): boolean {
  return getHeight(x, z) > 0.28 && canStand(x, z, GOAT_R);
}

function seedPos(places: Record<string, { x: number; z: number }>, id: string): Vec2 | null {
  if (places[id]) return { x: places[id].x, z: places[id].z };
  const l = LANDMARKS.find((x) => x.id === id);
  return l ? { x: l.x, z: l.z } : null;
}

/** 0.1.5: goats walk straight between their spots, so the line there must be open ground (no house in the way) */
function lineOk(a: Vec2, x: number, z: number): boolean {
  const L = Math.hypot(x - a.x, z - a.z);
  const n = Math.ceil(L / 0.3);
  for (let i = 1; i < n; i++) if (!goatOk(a.x + ((x - a.x) * i) / n, a.z + ((z - a.z) * i) / n)) return false;
  return true;
}

function goatLine(a: Vec2, b: Vec2): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1));
  for (let i = 1; i <= n; i++) if (!goatOk(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)) return false;
  return true;
}

function flowPoint(f: GoatFlow, k: number): Vec2 {
  return { x: f.x0 + (k % f.nx) * f.cell, z: f.z0 + Math.floor(k / f.nx) * f.cell };
}

/** Nearest reachable field cell with a clear line from the goat. */
function flowCell(f: GoatFlow, p: Vec2): number {
  const ci = Math.round((p.x - f.x0) / f.cell), cj = Math.round((p.z - f.z0) / f.cell);
  let best = -1, bd = Infinity;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const i = ci + di, j = cj + dj;
    if (i < 0 || j < 0 || i >= f.nx || j >= f.nz) continue;
    const k = j * f.nx + i;
    if (!Number.isFinite(f.dist[k])) continue;
    const q = flowPoint(f, k);
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < bd && goatLine(p, q)) { best = k; bd = d; }
  }
  return best;
}

/** One search from the destination gives every goat in the herd a route around obstacles. */
function goatFlow(members: Goat[], target: Vec2, margin = 10): GoatFlow {
  const cell = 0.5;
  const xs = [target.x, ...members.map((g) => g.x)], zs = [target.z, ...members.map((g) => g.z)];
  const left = Math.ceil((target.x - Math.min(...xs) + margin) / cell);
  const top = Math.ceil((target.z - Math.min(...zs) + margin) / cell);
  const right = Math.ceil((Math.max(...xs) - target.x + margin) / cell);
  const bottom = Math.ceil((Math.max(...zs) - target.z + margin) / cell);
  const nx = left + right + 1, nz = top + bottom + 1, N = nx * nz;
  const f: GoatFlow = {
    x0: target.x - left * cell, z0: target.z - top * cell, nx, nz, cell,
    dist: new Float32Array(N).fill(Infinity), next: new Int32Array(N).fill(-1),
  };
  const walk = new Int8Array(N);
  const free = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= nx || j >= nz) return false;
    const k = j * nx + i;
    if (!walk[k]) walk[k] = goatOk(f.x0 + i * cell, f.z0 + j * cell) ? 1 : -1;
    return walk[k] > 0;
  };
  const start = top * nx + left;
  const heap: { k: number; d: number }[] = [];
  // walking close to walls and rocks costs a little more, so herds keep to the middle of open ground
  const clearanceCache = new Float32Array(N).fill(-1);
  const obstacleCost = (k: number): number => {
    if (clearanceCache[k] < 0) {
      const x = f.x0 + (k % nx) * cell, z = f.z0 + Math.floor(k / nx) * cell;
      clearanceCache[k] = getHeight(x, z) > 0.28 && canStand(x, z, GOAT_R + 0.18) ? 0 : cell * 1.5;
    }
    return clearanceCache[k];
  };
  const push = (k: number, d: number): void => {
    heap.push({ k, d });
    let i = heap.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (heap[j].d <= d) break;
      heap[i] = heap[j]; i = j;
    }
    heap[i] = { k, d };
  };
  const pop = (): { k: number; d: number } => {
    const topItem = heap[0], last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        if (l >= heap.length) break;
        const m = r < heap.length && heap[r].d < heap[l].d ? r : l;
        if (heap[m].d >= last.d) break;
        heap[i] = heap[m]; i = m;
      }
      heap[i] = last;
    }
    return topItem;
  };
  // cells adjacent to each goat: stop once the whole herd has been reached
  const wanted = members.map((g) => {
    const cells: number[] = [];
    const ci = Math.round((g.x - f.x0) / cell), cj = Math.round((g.z - f.z0) / cell);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = ci + di, j = cj + dj;
      if (free(i, j) && goatLine(g, flowPoint(f, j * nx + i))) cells.push(j * nx + i);
    }
    return cells;
  });
  const settled = new Uint8Array(N);
  f.dist[start] = 0;
  push(start, 0);
  while (heap.length) {
    const { k, d } = pop();
    if (settled[k]) continue;
    settled[k] = 1;
    if (wanted.every((cells) => cells.some((c) => settled[c]))) break;
    const i = k % nx, j = Math.floor(k / nx);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ii = i + di, jj = j + dj;
      if (!free(ii, jj)) continue;
      if (di && dj && (!free(i + di, j) || !free(i, j + dj))) continue;
      const n = jj * nx + ii;
      if (settled[n]) continue;
      const nd = d + cell * (di && dj ? Math.SQRT2 : 1) + obstacleCost(n);
      if (nd >= f.dist[n]) continue;
      // near obstacles, check the whole connection so the planned route never clips a corner
      if (obstacleCost(n) > 0 || obstacleCost(k) > 0) {
        if (!goatLine(flowPoint(f, k), flowPoint(f, n))) continue;
      } else if (!goatOk(f.x0 + (i + di * 0.5) * cell, f.z0 + (j + dj * 0.5) * cell)) continue;
      f.dist[n] = nd;
      f.next[n] = k;
      push(n, nd);
    }
  }
  if (margin < 24 && wanted.some((cells) => !cells.some((c) => settled[c]))) return goatFlow(members, target, 24);
  return f;
}

function findSpot(seed: Vec2, kind: 'shore' | 'cliff' | 'road'): Vec2 | null {
  let best: Vec2 | null = null;
  let bd = Infinity;
  for (let r = 1.5; r <= 16; r += 1.0) {
    const n = Math.round(r * 6);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = seed.x + Math.cos(a) * r;
      const z = seed.z + Math.sin(a) * r;
      if (!goatOk(x, z)) continue;
      const h = getHeight(x, z);
      const ok = kind === 'shore' ? h < 0.85 && distToRing(x, z) > 1.8
        : kind === 'cliff' ? getSlope(x, z) > 0.9 && getSlope(x, z) < 2.2 && distToRing(x, z) > 1.8
        : distToRing(x, z) < 0.5;
      if (ok && r < bd && lineOk(seed, x, z)) { bd = r; best = { x, z }; }
    }
    if (best) return best;
  }
  return best;
}

export function herdDefs(places: Record<string, { x: number; z: number }>): { def: HerdDef; brown: number; white: number }[] {
  const out: { def: HerdDef; brown: number; white: number }[] = [];
  for (const [id, zh, place, n, brown, white] of HERD_SEEDS) {
    const p = seedPos(places, place);
    if (!p) continue;
    const seed = findSafeStand(p.x, p.z, GOAT_R);
    const spots: HerdDef['spots'] = [{ kind: 'graze', x: seed.x, z: seed.z }];
    for (const k of ['shore', 'cliff', 'road'] as const) {
      const s = findSpot(seed, k);
      if (s) spots.push({ kind: k, ...s });
    }
    if (!spots.some((s) => s.kind === 'road')) {
      let best: Vec2 | null = null;
      let bd = 14; // 0.1.5: a nearby, open stretch of road only (long walks string the herd out)
      for (let k = 1; k < RING_ROAD.length; k++) {
        const [ax, az] = RING_ROAD[k - 1];
        const [bx, bz] = RING_ROAD[k];
        for (let u = 0; u <= 1; u += 0.1) {
          const x = ax + (bx - ax) * u, z = az + (bz - az) * u;
          const d = Math.hypot(x - seed.x, z - seed.z);
          if (d < bd && goatOk(x, z) && lineOk(seed, x, z)) { bd = d; best = { x, z }; }
        }
      }
      if (best) spots.push({ kind: 'road', ...best });
    }
    const v = VILLAGE_DEFS.reduce((a, b) => (Math.hypot(b.cx - seed.x, b.cz - seed.z) < Math.hypot(a.cx - seed.x, a.cz - seed.z) ? b : a));
    const d = Math.hypot(seed.x - v.cx, seed.z - v.cz) || 1;
    const k = Math.min(13, d * 0.8) / d;
    const home = findSafeStand(v.cx + (seed.x - v.cx) * k, v.cz + (seed.z - v.cz) * k, GOAT_R);
    out.push({ def: { id, zh: wname(id, zh), owner: v.id, n, spots, home }, brown, white });
  }
  return out;
}

function boxAt(w: number, h: number, d: number, x: number, y: number, z: number, col: THREE.Color): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.translate(x, y, z);
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.deleteAttribute('uv');
  return g;
}

function goatGeometry(): THREE.BufferGeometry {
  const coat = new THREE.Color(1, 1, 1);
  const horn = new THREE.Color(0.12, 0.1, 0.09);
  const parts = [
    boxAt(0.22, 0.22, 0.52, 0, 0.42, 0, coat),
    boxAt(0.14, 0.16, 0.2, 0, 0.58, 0.32, coat),
    boxAt(0.03, 0.12, 0.03, -0.04, 0.7, 0.28, horn),
    boxAt(0.03, 0.12, 0.03, 0.04, 0.7, 0.28, horn),
    boxAt(0.05, 0.05, 0.05, 0, 0.52, -0.27, coat),
  ];
  for (const [lx, lz] of [[-0.07, 0.18], [0.07, 0.18], [-0.07, -0.18], [0.07, -0.18]]) {
    parts.push(boxAt(0.05, 0.31, 0.05, lx, 0.155, lz, coat));
  }
  return mergeGeometries(parts)!;
}

const COAT_COLOR: Record<GoatCoat, THREE.Color> = {
  black: new THREE.Color('#2a2420'),
  brown: new THREE.Color('#6b4528'),
  white: new THREE.Color('#ece5d6'),
};

export class GoatHerds {
  readonly group = new THREE.Group();
  readonly defs: HerdDef[] = [];
  private goats: Goat[] = [];
  private herds: Herd[] = [];
  private mesh: THREE.InstancedMesh;
  private r = rng(9090);
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3(1, 1, 1);
  private p = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private pitch = new THREE.Quaternion();
  private period: AnimalPeriod = 'day';

  constructor(places: Record<string, { x: number; z: number }>) {
    const seeds = herdDefs(places);
    seeds.forEach(({ def, brown, white }, hi) => {
      this.defs.push(def);
      const g0 = def.spots[0];
      this.herds.push({ def, target: 0, tx: g0.x, tz: g0.z, dwell: 6 + this.r() * 10 });
      for (let i = 0; i < def.n; i++) {
        const a = this.r() * Math.PI * 2;
        const d = 0.6 + this.r() * 1.8;
        let x = g0.x + Math.cos(a) * d;
        let z = g0.z + Math.sin(a) * d;
        if (!goatOk(x, z)) { x = g0.x; z = g0.z; }
        const coat: GoatCoat = i < white ? 'white' : i < white + brown ? 'brown' : 'black';
        this.goats.push({ x, z, vx: 0, vz: 0, yaw: this.r() * 6.28, coat, herd: hi, phase: this.r() * 100, graze: this.r() * 4 });
      }
    });
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, vertexColors: true });
    this.mesh = new THREE.InstancedMesh(goatGeometry(), mat, Math.max(1, this.goats.length));
    this.goats.forEach((g, i) => this.mesh.setColorAt(i, COAT_COLOR[g.coat]));
    this.mesh.count = this.goats.length;
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    this.writeAll();
  }

  setPeriod(p: AnimalPeriod): void {
    if (p === this.period) return;
    this.period = p;
    for (const h of this.herds) {
      if (p === 'dusk' || p === 'night') { h.tx = h.def.home.x; h.tz = h.def.home.z; }
      else {
        const s = h.def.spots[0];
        h.target = 0; h.tx = s.x; h.tz = s.z; h.dwell = 4 + this.r() * 6;
      }
    }
  }

  private centre(hi: number): Vec2 {
    let x = 0, z = 0, n = 0;
    for (const g of this.goats) if (g.herd === hi) { x += g.x; z += g.z; n++; }
    return n ? { x: x / n, z: z / n } : { x: 0, z: 0 };
  }

  private startJourney(h: Herd, hi: number): void {
    const members = this.goats.filter((g) => g.herd === hi);
    const target = { x: h.tx, z: h.tz };
    h.routeTx = h.tx; h.routeTz = h.tz;
    h.flow = goatFlow(members, target);
    for (const g of members) {
      g.travel = true;
      g.way = undefined;
      g.look = 0;
      g.remaining = this.remaining(h.flow, g);
    }
  }

  private remaining(f: GoatFlow, g: Goat): number {
    const k = flowCell(f, g);
    return k < 0 ? (g.remaining ?? 0) : f.dist[k];
  }

  update(dt: number, px: number, pz: number): void {
    const step = Math.min(dt, 0.05);
    this.herds.forEach((h, hi) => {
      const c = this.centre(hi);
      if (Math.hypot(c.x - px, c.z - pz) > ACTIVE_R) return;
      const members = this.goats.filter((g) => g.herd === hi);
      const roam = this.period === 'dawn' || this.period === 'day';
      if (roam && !members.some((g) => g.travel) && Math.hypot(c.x - h.tx, c.z - h.tz) < 2.2) {
        h.dwell -= step;
        if (h.dwell <= 0) {
          // 0.1.5: back to the grazing spot between two other spots (each spot has an open straight line to it)
          h.target = h.target !== 0 || h.def.spots.length < 2 ? 0 : 1 + Math.floor(this.r() * (h.def.spots.length - 1));
          const s = h.def.spots[h.target];
          h.tx = s.x; h.tz = s.z;
          h.dwell = (s.kind === 'shore' ? 14 : s.kind === 'road' ? 5 : 10) + this.r() * 8;
        }
      }
      if (h.routeTx === undefined) {
        h.routeTx = h.tx; h.routeTz = h.tz;
        if (members.some((g) => !goatLine(g, { x: h.tx, z: h.tz }))) this.startJourney(h, hi);
      } else if (h.routeTx !== h.tx || h.routeTz !== h.tz) {
        this.startJourney(h, hi);
      }

      const target = { x: h.tx, z: h.tz };
      let rear = 0;
      for (const g of members) {
        if (!g.travel || !h.flow) continue;
        g.look = (g.look ?? 0) - step;
        const direct = Math.hypot(target.x - g.x, target.z - g.z);
        if (direct < 1.1) {
          g.travel = false; g.remaining = 0; g.way = undefined;
          continue;
        }
        if (g.look <= 0 || !g.way || Math.hypot(g.way.x - g.x, g.way.z - g.z) < 0.12) {
          g.look = 0.4;
          const f = h.flow;
          const k = flowCell(f, g);
          if (k >= 0) {
            // look along the field to cut grid corners, keeping the change in route distance modest
            let best = k, cur = k;
            for (let n = 0; n < 6 && f.next[cur] >= 0; n++) {
              cur = f.next[cur];
              if (!goatLine(g, flowPoint(f, cur))) break;
              best = cur;
            }
            if (best === k && f.next[k] >= 0 && Math.hypot(g.x - flowPoint(f, k).x, g.z - flowPoint(f, k).z) < 0.12) {
              // choose another improving neighbour if the preferred connection is obstructed
              let bestCost = Infinity;
              const ci = k % f.nx, cj = Math.floor(k / f.nx);
              for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
                const i = ci + di, j = cj + dj;
                if ((!di && !dj) || i < 0 || j < 0 || i >= f.nx || j >= f.nz) continue;
                const n = j * f.nx + i, q = flowPoint(f, n);
                const cost = f.dist[n] + Math.hypot(q.x - g.x, q.z - g.z);
                if (f.dist[n] < f.dist[k] && cost < bestCost && goatLine(g, q)) { best = n; bestCost = cost; }
              }
            }
            g.way = f.next[best] < 0 ? target : flowPoint(f, best);
            g.remaining = f.dist[k];
          } else {
            // the goat moved outside the explored field: rebuild it for the current herd positions
            this.startJourney(h, hi);
            break;
          }
        }
        rear = Math.max(rear, g.remaining ?? 0);
      }

      for (const g of members) {
        g.graze -= step;
        const grazing = g.graze > 0 && !g.travel && Math.hypot(h.tx - g.x, h.tz - g.z) < 2.8;
        if (g.graze < -2.5) g.graze = 2 + this.r() * 5;
        if (g.travel && g.way) {
          g.phase += step * 0.6;
          const dx = g.way.x - g.x, dz = g.way.z - g.z, d = Math.hypot(dx, dz);
          let sx = 0, sz = 0;
          for (const o of members) {
            if (o === g) continue;
            const ox = g.x - o.x, oz = g.z - o.z, sd = Math.hypot(ox, oz);
            if (sd > 0 && sd < 0.65) { sx += (ox / sd) * (0.65 - sd) * 4; sz += (oz / sd) * (0.65 - sd) * 4; }
          }
          // lead goats wait for the rest, so the whole herd passes obstacles together
          const ahead = rear - (g.remaining ?? 0);
          const speed = ahead > 2.5 ? 0 : SPEED * (ahead < 0.5 ? 1.15 : 1);
          const move = Math.min(d, speed * step);
          let vx = d > 0 ? dx / d * move / Math.max(step, 1e-6) : 0;
          let vz = d > 0 ? dz / d * move / Math.max(step, 1e-6) : 0;
          const px2 = g.x + (vx + sx * 0.15) * step, pz2 = g.z + (vz + sz * 0.15) * step;
          if (goatOk(px2, pz2) && goatLine({ x: px2, z: pz2 }, g.way)) {
            g.x = px2; g.z = pz2;
            vx += sx * 0.15; vz += sz * 0.15;
          } else if (goatOk(g.x + vx * step, g.z + vz * step)) {
            g.x += vx * step; g.z += vz * step;
          } else {
            // try nearby directions along the obstacle; prefer the one that makes progress toward the waypoint
            const base = Math.atan2(dz, dx);
            let moved = false;
            for (const turn of [0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2]) {
              const tx = g.x + Math.cos(base + turn) * speed * step;
              const tz = g.z + Math.sin(base + turn) * speed * step;
              if (!goatOk(tx, tz)) continue;
              const k = flowCell(h.flow!, { x: tx, z: tz });
              if (k < 0 || h.flow!.dist[k] > (g.remaining ?? 0) + 0.5) continue;
              vx = (tx - g.x) / step; vz = (tz - g.z) / step;
              g.x = tx; g.z = tz;
              moved = true;
              break;
            }
            if (!moved) { vx = 0; vz = 0; }
            g.way = undefined;
            g.look = 0;
          }
          g.vx = vx; g.vz = vz;
          if (Math.hypot(vx, vz) > 0.06) g.yaw = Math.atan2(vx, vz);
          continue;
        }
        let ax = 0, az = 0;
        const dx = h.tx - g.x, dz = h.tz - g.z;
        const dl = Math.hypot(dx, dz);
        if (dl > 1.2) { ax += (dx / dl) * 0.9; az += (dz / dl) * 0.9; }
        const gather = members.some((o) => o.travel) ? target : c;
        ax += (gather.x - g.x) * 0.25; az += (gather.z - g.z) * 0.25;
        for (const o of this.goats) {
          if (o === g || o.herd !== hi) continue;
          const sx = g.x - o.x, sz = g.z - o.z;
          const sd = Math.hypot(sx, sz);
          if (sd > 0 && sd < 0.65) { ax += (sx / sd) * (0.65 - sd) * 4; az += (sz / sd) * (0.65 - sd) * 4; }
        }
        g.phase += step * 0.6;
        if (!grazing) {
          ax += Math.sin(g.phase * 1.7 + g.herd) * 0.35;
          az += Math.cos(g.phase * 1.3) * 0.35;
        }
        const damp = grazing ? 0.7 : 0.85;
        g.vx = g.vx * damp + ax * step * (grazing ? 0.4 : 1.6);
        g.vz = g.vz * damp + az * step * (grazing ? 0.4 : 1.6);
        const sp = Math.hypot(g.vx, g.vz);
        const max = grazing ? SPEED * 0.25 : SPEED;
        if (sp > max) { g.vx *= max / sp; g.vz *= max / sp; }
        const nx = g.x + g.vx * step, nz = g.z + g.vz * step;
        if (goatOk(nx, nz)) { g.x = nx; g.z = nz; } else {
          g.vx = 0; g.vz = 0;
          for (const [mx, mz] of [[nx, g.z], [g.x, nz]]) {
            if (goatOk(mx, mz)) { g.x = mx; g.z = mz; break; }
          }
          // if wandering or separation leaves a goat behind an obstacle, lead it back along a clear route
          if (dl > 1.5 && !members.some((o) => o.travel) && !goatLine(g, target)) this.startJourney(h, hi);
        }
        if (sp > 0.06) g.yaw = Math.atan2(g.vx, g.vz);
      }
    });
    this.writeAll();
  }

  private writeAll(): void {
    this.goats.forEach((g, i) => {
      this.q.setFromAxisAngle(this.up, g.yaw);
      // head dips a little while grazing
      if (g.graze > 0) {
        this.pitch.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.18);
        this.q.multiply(this.pitch);
      }
      this.p.set(g.x, getHeight(g.x, g.z), g.z);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  herdInfo(): { id: string; zh: string; owner: string; n: number; coats: Record<GoatCoat, number>; home: Vec2; spots: HerdDef['spots']; centre: Vec2; goats: { x: number; z: number; coat: GoatCoat }[] }[] {
    return this.herds.map((h, hi) => {
      const goats = this.goats.filter((g) => g.herd === hi);
      const coats = { black: 0, brown: 0, white: 0 } as Record<GoatCoat, number>;
      for (const g of goats) coats[g.coat]++;
      return { id: h.def.id, zh: h.def.zh, owner: h.def.owner, n: h.def.n, coats, home: h.def.home, spots: h.def.spots, centre: this.centre(hi), goats: goats.map((g) => ({ x: g.x, z: g.z, coat: g.coat })) };
    });
  }

  placeHerd(id: string, x: number, z: number): boolean {
    const hi = this.herds.findIndex((h) => h.def.id === id);
    if (hi < 0) return false;
    const h = this.herds[hi];
    h.tx = x; h.tz = z; h.dwell = 30;
    h.routeTx = x; h.routeTz = z; h.flow = undefined;
    let k = 0;
    for (const g of this.goats) if (g.herd === hi) {
      const a = (k++ / h.def.n) * Math.PI * 2;
      const gx = x + Math.cos(a) * 0.55, gz = z + Math.sin(a) * 0.55;
      if (goatOk(gx, gz)) { g.x = gx; g.z = gz; } else { g.x = x; g.z = z; }
      g.vx = 0; g.vz = 0;
      g.travel = false; g.way = undefined;
    }
    this.writeAll();
    return true;
  }
}
