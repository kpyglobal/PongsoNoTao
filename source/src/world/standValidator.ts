/**
 * Generic "can somebody stand here, and can they get there" validator (S1 0.6 + 0.7).
 *
 * Instead of hand-tuning waypoint / spawn coordinates (they all move when the map is rescaled), routes and spawn
 * points are corrected at load time against the collision world:
 *   - fixRoute: a waypoint that is blocked, or sits in a pocket the route's first stop cannot walk to (a taro
 *     basin, a fish rack, a gap between houses) is moved to the nearest cell the walker can really reach;
 *   - separateSpawn: a spawn / first stop that overlaps one already claimed is moved to a nearby free spot.
 * Everything is deterministic (no Math.random), so a reload gives the same result.
 */
import { canStand, findSafeStand, hitsSolid } from './collision';

export interface P { x: number; z: number }

/** extra clearance a place to stand should have beyond the walker's own radius */
export const STAND_ROOM = 0.25;
const CELL = 0.7;
/** flood-fill budget: bigger windows are skipped (reachability unknown = trusted) */
const MAX_CELLS = 16000; // map 1.5: the island is 1.5x wider, so routes span more ground (was 9000)

/** standing here is allowed and not squeezed against a wall */
export function canStandAt(x: number, z: number, r: number): boolean {
  return canStand(x, z, r) && !hitsSolid(x, z, r + STAND_ROOM);
}

/** nothing blocks the straight walk a → b (sampled every half metre) */
export function lineClear(a: P, b: P, r: number): boolean {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(d / 0.5));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    if (!canStand(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, r)) return false;
  }
  return true;
}

/** cells a walker of radius r can reach from `from`, inside the box (box = bounding box of the points to test) */
export class ReachField {
  private cells = new Set<number>();
  private ox: number;
  private oz: number;
  private w: number;
  private h: number;
  /** false when the box was too big to flood: has() then trusts everything */
  readonly known: boolean;

  constructor(from: P, private r: number, box: { x0: number; z0: number; x1: number; z1: number }) {
    this.ox = box.x0;
    this.oz = box.z0;
    this.w = Math.ceil((box.x1 - box.x0) / CELL) + 1;
    this.h = Math.ceil((box.z1 - box.z0) / CELL) + 1;
    this.known = this.w * this.h <= MAX_CELLS;
    if (this.known) this.fill(from);
  }

  private key(i: number, j: number): number {
    return j * this.w + i;
  }

  private cellOf(p: P): [number, number] {
    return [Math.round((p.x - this.ox) / CELL), Math.round((p.z - this.oz) / CELL)];
  }

  private centre(i: number, j: number): P {
    return { x: this.ox + i * CELL, z: this.oz + j * CELL };
  }

  private fill(from: P): void {
    const start = canStand(from.x, from.z, this.r) ? from : findSafeStand(from.x, from.z, this.r);
    let [i0, j0] = this.cellOf(start);
    i0 = Math.min(this.w - 1, Math.max(0, i0));
    j0 = Math.min(this.h - 1, Math.max(0, j0));
    const stack: number[] = [this.key(i0, j0)];
    this.cells.add(stack[0]);
    while (stack.length) {
      const k = stack.pop()!;
      const i = k % this.w;
      const j = (k - i) / this.w;
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          if (!di && !dj) continue;
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= this.w || nj >= this.h) continue;
          const nk = this.key(ni, nj);
          if (this.cells.has(nk)) continue;
          const c = this.centre(ni, nj);
          if (!canStand(c.x, c.z, this.r)) continue;
          this.cells.add(nk);
          stack.push(nk);
        }
      }
    }
  }

  /** the walker can get to (x, z) from the start */
  has(p: P): boolean {
    if (!this.known) return true;
    if (!canStand(p.x, p.z, this.r)) return false;
    const [i, j] = this.cellOf(p);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) if (this.cells.has(this.key(i + di, j + dj))) return true;
    return false;
  }

  /** nearest reachable cell centre with some room around it (null: field unknown or empty) */
  nearest(p: P): P | null {
    if (!this.known) return null;
    let best: P | null = null;
    let bd = Infinity;
    for (const k of this.cells) {
      const i = k % this.w;
      const c = this.centre(i, (k - i) / this.w);
      const d = Math.hypot(c.x - p.x, c.z - p.z) + (canStandAt(c.x, c.z, this.r) ? 0 : 3);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }
}

/** Correct a route in place of hand-tuned coordinates: stops that are blocked or unreachable from stop 0 move to the nearest reachable cell. */
export function fixRoute(pts: P[], r: number): P[] {
  if (pts.length < 2) return pts;
  const anchor = pts[0];
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x); z0 = Math.min(z0, p.z);
    x1 = Math.max(x1, p.x); z1 = Math.max(z1, p.z);
  }
  const field = new ReachField(anchor, r, { x0: x0 - 4, z0: z0 - 4, x1: x1 + 4, z1: z1 + 4 });
  return pts.map((p, i) => {
    if (i === 0 || field.has(p)) return p;
    const fix = field.nearest(p);
    if (fix) return fix;
    const safe = findSafeStand(p.x, p.z, r);
    return canStand(safe.x, safe.z, r) ? safe : p;
  });
}

/** Move `p` to the nearest free spot that keeps `minSep` from every claimed point (p itself when it already does). */
export function separateSpawn(p: P, claimed: P[], minSep: number, r: number): P {
  const free = (q: P): boolean => claimed.every((c) => Math.hypot(c.x - q.x, c.z - q.z) >= minSep);
  if (free(p)) return p;
  for (let ring = 1; ring <= 12; ring++) {
    const rad = minSep * 0.6 + ring * 0.5;
    const steps = 8 + ring * 3;
    // start angle differs per call site (claimed.length) so a crowd fans out instead of stacking on one side
    const a0 = claimed.length * 2.399;
    for (let k = 0; k < steps; k++) {
      const a = a0 + (k / steps) * Math.PI * 2;
      const q = { x: p.x + Math.cos(a) * rad, z: p.z + Math.sin(a) * rad };
      if (free(q) && canStandAt(q.x, q.z, r) && lineClear(p, q, r)) return q;
    }
  }
  return p;
}
