/**
 * The Iraraley millet field (朗島小米田, content/places.json millet_iraraley, about -57, -55.4).
 *
 * Crop: `addMilletCrop` scatters painted millet billboards (flora_atlas cells `millet` / `millet_b`, added by
 * scripts/pack-millet-cell.py) in dense rows that run along z. They go into the shared Flora instanced mesh, so the whole
 * field is part of the one flora draw call, with wind sway like the other grasses and no colliders. A walkable aisle
 * runs through the middle (the quest spot is its centre) and a strip along the rim stays clear.
 * Soil: `buildMilletPlot` is a soft darker field floor under the plants (rows read as soil between stalks); its edges fade
 * out into the terrain.
 * Fallback: while the atlas has no `millet` cell the field is the soil patch only (no stakes, no stones, no plants).
 */
import * as THREE from 'three';
import type { Flora } from './flora';
import { floraCell } from './flora';
import { getHeight } from './height';
import { rng } from './textures';

export const MILLET_PLOT = { cx: -57, cz: -55.4, hx: 5, hz: 3.5 } as const;

/** true when (x, z) is inside the plot grown by `margin` metres (keeps grass tufts and bushes off the soil) */
export function inMilletPlot(x: number, z: number, margin = 0): boolean {
  return Math.abs(x - MILLET_PLOT.cx) < MILLET_PLOT.hx + margin && Math.abs(z - MILLET_PLOT.cz) < MILLET_PLOT.hz + margin;
}

const ROW_SPACING = 0.5; // across the rows (x)
const PLANT_SPACING = 0.35; // along a row (z)
const AISLE_HALF = 0.5; // clear walkway along z through the middle (quest spot at its centre)
const EDGE_CLEAR = 0.35; // clear strip along the rim
const QUEST_CLEAR = 1.0; // nothing grows within this distance of the quest spot

/** seeded millet rows; no-op when the atlas has no millet cell yet */
export function addMilletCrop(flora: Flora): number {
  if (!floraCell('millet')) return 0;
  const hasB = !!floraCell('millet_b');
  const { cx, cz, hx, hz } = MILLET_PLOT;
  const r = rng(7731);
  let n = 0;
  const rows = Math.floor((hx * 2 - EDGE_CLEAR * 2) / ROW_SPACING);
  for (let i = 0; i <= rows; i++) {
    const rowX = cx - hx + EDGE_CLEAR + i * ROW_SPACING;
    if (Math.abs(rowX - cx) < AISLE_HALF) continue;
    const rowWobble = (r() - 0.5) * 0.06;
    const cols = Math.floor((hz * 2 - EDGE_CLEAR * 2) / PLANT_SPACING);
    for (let j = 0; j <= cols; j++) {
      const x = rowX + rowWobble + (r() - 0.5) * 0.12;
      const z = cz - hz + EDGE_CLEAR + j * PLANT_SPACING + (r() - 0.5) * 0.12;
      if (Math.hypot(x - cx, z - cz) < QUEST_CLEAR) continue;
      if (r() < 0.04) continue; // the odd gap
      const kind = hasB && r() < 0.35 ? 'millet_b' : 'millet';
      const h = 0.85 + r() * 0.3; // height variation
      flora.add(kind, x, z, h, { crop: true, tint: 0.88 + r() * 0.22, seed: r() });
      n++;
    }
  }
  return n;
}

/** the field floor: furrowed soil that follows the ground, darker between the rows, soft at the rim (no stones, no stakes) */
export function buildMilletPlot(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'milletPlot';
  const { cx, cz, hx, hz } = MILLET_PLOT;
  const r = rng(4417);
  const planted = !!floraCell('millet');

  const NX = 40, NZ = 28;
  const pos = new Float32Array((NX + 1) * (NZ + 1) * 3);
  const col = new Float32Array((NX + 1) * (NZ + 1) * 4);
  const idx: number[] = [];
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) {
      const x = cx - hx + (i / NX) * hx * 2;
      const z = cz - hz + (j / NZ) * hz * 2;
      const k = j * (NX + 1) + i;
      // furrows between the plant rows: rows sit on the crests, soil shows in the troughs
      const ridge = Math.sin(((x - cx) / ROW_SPACING) * Math.PI * 2) * 0.5 + 0.5;
      pos[k * 3] = x;
      pos[k * 3 + 1] = getHeight(x, z) + 0.04 + ridge * 0.03;
      pos[k * 3 + 2] = z;
      const n = 0.94 + r() * 0.12;
      const f = 0.6 + ridge * 0.4;
      // soft rim: alpha fades to 0 over the outer 0.8 m so the plot melts into the terrain
      const ex = 1 - Math.abs(x - cx) / hx;
      const ez = 1 - Math.abs(z - cz) / hz;
      const edge = Math.min(1, Math.min(ex * hx, ez * hz) / 0.8);
      col[k * 4] = 0.2 * f * n;
      col[k * 4 + 1] = 0.14 * f * n;
      col[k * 4 + 2] = 0.09 * f * n;
      col[k * 4 + 3] = (planted ? 0.62 : 0.8) * edge;
    }
  }
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i;
      idx.push(a, a + NX + 1, a + 1, a + 1, a + NX + 1, a + NX + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const soil = new THREE.Mesh(
    geo,
    new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  soil.receiveShadow = true;
  soil.renderOrder = 1;
  g.add(soil);
  return g;
}
