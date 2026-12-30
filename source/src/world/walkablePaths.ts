/**
 * Footpaths used by the player, guides and terrain painting. The original footpaths still shape the terrain;
 * only those that run into a collider or up too steep a slope are rerouted over the finished ground.
 */
import { footpaths, pathTargets, distToRing, nearestRoadPoint, getHeight, repaintFootpaths, type Grid } from './height';
import { staticColliders, canStand, PLAYER_RADIUS } from './collision';
import { fishRacks } from './racks';
import { boxDist, boxSides, planFootpaths, type Footpath, type PathEnv, type PathTarget } from './paths';

type Network = { paths: Footpath[]; failed: string[] };
let cached: Network | null = null;
let painted: Grid | null = null;
let changed = false;

function valid(p: Footpath, t: PathTarget): boolean {
  const col = staticColliders();
  for (let i = 0; i < p.pts.length; i++) {
    const q = p.pts[i];
    if (!canStand(q.x, q.z, PLAYER_RADIUS)) return false;
    for (const b of col.solids) {
      const own = Math.abs(b.x - t.box.x) < 0.01 && Math.abs(b.z - t.box.z) < 0.01;
      if (boxDist(b, q.x, q.z) < (own ? 0.3 : 0.4)) return false;
    }
    for (const d of col.discs) if (Math.hypot(d.x - q.x, d.z - q.z) - d.r < 0.4) return false;
    for (const r of fishRacks()) if (Math.hypot(r.x - q.x, r.z - q.z) < 1.2) return false;
    if (i > 0) {
      const a = p.pts[i - 1];
      const ds = Math.hypot(q.x - a.x, q.z - a.z);
      if (Math.abs(getHeight(q.x, q.z) - getHeight(a.x, a.z)) / Math.max(0.05, ds) > 1.2) return false;
    }
  }
  return true;
}

export function walkablePaths(): Network {
  if (cached) return cached;
  const base = footpaths();
  const targets = pathTargets();
  const byId = new Map(base.paths.map((p) => [p.id, p] as const));
  const repair = new Set<string>();
  for (const t of targets) {
    const p = byId.get(t.id);
    if (!p || !valid(p, t)) repair.add(t.id);
  }
  // a path joining a rerouted one must find a new connection too
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of base.paths) {
      if (!repair.has(p.id) && repair.has(p.joins)) { repair.add(p.id); grew = true; }
    }
  }
  if (!repair.size) return (cached = base);

  const paths = base.paths.filter((p) => !repair.has(p.id));
  const failed: string[] = [];
  const col = staticColliders();
  const racks = fishRacks();

  for (const original of targets) {
    if (!repair.has(original.id)) continue;
    const actual = col.solids.find((b) => b.x === original.box.x && b.z === original.box.z);
    // landmarks whose rendered orientation differs from the legacy planning footprint
    const t = actual && actual.yaw !== original.box.yaw ? { ...original, box: { ...original.box, yaw: actual.yaw } } : original;
    const solid = [...col.solids].filter((b) => Math.hypot(b.x - t.box.x, b.z - t.box.z) < 65);
    const discs = col.discs.filter((d) => Math.hypot(d.x - t.box.x, d.z - t.box.z) < 65 + d.r);
    const env: PathEnv = {
      boxes: solid.map((b) => ({ x: b.x, z: b.z, yaw: b.yaw, hw: b.hw, hd: b.hd })),
      blocked: (x, z) => {
        if (!canStand(x, z, PLAYER_RADIUS)) return true;
        for (const d of discs) if (Math.hypot(d.x - x, d.z - z) - d.r < 0.45) return true;
        for (const r of racks) if (Math.hypot(r.x - x, r.z - z) < 1.25) return true;
        return false;
      },
      roadDist: distToRing,
      roadPoint: nearestRoadPoint,
      strict: true,
      stepBlocked: (a, b) => {
        const ds = Math.hypot(b.x - a.x, b.z - a.z);
        return ds > 0 && Math.abs(getHeight(b.x, b.z) - getHeight(a.x, a.z)) / ds > 1.1;
      },
    };
    // front door first, then points beside it along the same front, then the sides and finally the back
    const sides = boxSides(t.box, 0.45);
    const c = Math.cos(t.box.yaw), sn = Math.sin(t.box.yaw);
    const front = sides[0];
    const frontOffsets = [-0.7, 0.7, -1, 1].map((k) => ({ x: front.x + c * t.box.hw * k, z: front.z - sn * t.box.hw * k }));
    const sortedSides = t.door ? [sides[2], sides[3], sides[1]] : [...sides].sort((a, b) => distToRing(a.x, a.z) - distToRing(b.x, b.z));
    const doors = t.door ? [t.door, ...sortedSides] : sortedSides;
    let found: Footpath | null = null;
    const attempt = (door: { x: number; z: number }, trail: boolean): boolean => {
      if (env.blocked(door.x, door.z) || col.solids.some((b) => {
        const own = b.x === t.box.x && b.z === t.box.z;
        return boxDist(b, door.x, door.z) < (own ? 0.3 : 0.45);
      })) return false;
      const result = planFootpaths([{ ...t, door, trail }], env, paths);
      const p = result.paths[0];
      if (p && valid(p, t)) { found = p; return true; }
      return false;
    };
    // Prefer any accessible point in front of the doorway before using another wall.
    const groups = t.door ? [[t.door], frontOffsets, sortedSides] : [doors];
    for (const group of groups) {
      let usable = group.filter((door) => {
        if (env.blocked(door.x, door.z)) return false;
        return !col.solids.some((b) => boxDist(b, door.x, door.z) < (b.x === t.box.x && b.z === t.box.z ? 0.3 : 0.45));
      });
      if (group === frontOffsets) {
        // among extra front exits, prefer gentle ground immediately outside
        usable = usable.filter((door) => {
          const out = { x: door.x + sn * 0.4, z: door.z + c * 0.4 };
          return !env.blocked(out.x, out.z) && !env.stepBlocked!(door, out);
        });
      }
      for (const door of usable) if (attempt(door, !!t.trail)) break;
      if (found) break;
    }
    if (!found && !t.trail) {
      for (const door of doors) if (attempt(door, true)) break;
    }
    if (found) paths.push(found);
    else failed.push(t.id);
  }
  changed = true;
  return (cached = { paths, failed });
}

/** Update only the painted path mask; terrain heights remain those baked from the original paths. */
export function paintWalkablePaths(g: Grid): void {
  if (painted === g) return;
  painted = g;
  const next = walkablePaths();
  if (changed) repaintFootpaths(g, footpaths().paths, next.paths);
}
