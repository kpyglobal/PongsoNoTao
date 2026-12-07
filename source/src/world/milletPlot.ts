/**
 * TEMPORARY millet plot at 朗島小米田 (content/places.json millet_iraraley, about -57, -55.4).
 *
 * There is no millet sprite yet (flora_atlas has no grain cell). Until Digital Painter supplies one, the field reads as
 * a tilled dry plot: a furrowed bare-earth patch that follows the ground, edge stones and short stakes. All of it is
 * seeded, purely visual (no colliders, so paths and the quest spot stay walkable), and costs three draw calls.
 * When a millet cell lands in the flora atlas, scatter it inside `inMilletPlot` and drop the stakes.
 */
import * as THREE from 'three';
import { getHeight } from './height';
import { rng } from './textures';

export const MILLET_PLOT = { cx: -57, cz: -55.4, hx: 5, hz: 3.5 } as const;

/** true when (x, z) is inside the plot grown by `margin` metres (keeps grass tufts and bushes off the soil) */
export function inMilletPlot(x: number, z: number, margin = 0): boolean {
  return Math.abs(x - MILLET_PLOT.cx) < MILLET_PLOT.hx + margin && Math.abs(z - MILLET_PLOT.cz) < MILLET_PLOT.hz + margin;
}

export function buildMilletPlot(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'milletPlot';
  const { cx, cz, hx, hz } = MILLET_PLOT;
  const r = rng(4417);

  // furrowed soil: ridges run along z, one furrow per 0.5 m, a little colour noise
  const NX = 20, NZ = 14;
  const pos = new Float32Array((NX + 1) * (NZ + 1) * 3);
  const col = new Float32Array((NX + 1) * (NZ + 1) * 3);
  const idx: number[] = [];
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) {
      const x = cx - hx + (i / NX) * hx * 2;
      const z = cz - hz + (j / NZ) * hz * 2;
      const k = j * (NX + 1) + i;
      const ridge = Math.sin(((x - cx) / 0.5) * Math.PI * 2) * 0.5 + 0.5;
      pos[k * 3] = x;
      pos[k * 3 + 1] = getHeight(x, z) + 0.05 + ridge * 0.08;
      pos[k * 3 + 2] = z;
      const n = 0.92 + r() * 0.16;
      const f = 0.55 + ridge * 0.45;
      col[k * 3] = 0.27 * f * n;
      col[k * 3 + 1] = 0.17 * f * n;
      col[k * 3 + 2] = 0.10 * f * n;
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
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const soil = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  soil.receiveShadow = true;
  g.add(soil);

  // edge stones: along the rim, a gap mid-way on each side so the plot is open to walk into
  const stones: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const rim: [number, number][] = [];
  for (let t = -hx; t <= hx; t += 0.75) { rim.push([cx + t, cz - hz]); rim.push([cx + t, cz + hz]); }
  for (let t = -hz + 0.75; t < hz; t += 0.75) { rim.push([cx - hx, cz + t]); rim.push([cx + hx, cz + t]); }
  for (const [x, z] of rim) {
    if (Math.abs(x - cx) < 0.8 || Math.abs(z - cz) < 0.8) continue;
    const s = 0.16 + r() * 0.12;
    const px = x + (r() - 0.5) * 0.25;
    const pz = z + (r() - 0.5) * 0.25;
    e.set((r() - 0.5) * 0.4, r() * Math.PI * 2, (r() - 0.5) * 0.4);
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(px, getHeight(px, pz) + s * 0.35, pz), q, new THREE.Vector3(s * 1.3, s * 0.8, s));
    stones.push(m.clone());
  }
  const stoneMesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: 0x77736b, roughness: 0.9, flatShading: true }),
    stones.length,
  );
  stones.forEach((mm, k) => stoneMesh.setMatrixAt(k, mm));
  stoneMesh.castShadow = true;
  g.add(stoneMesh);

  // short stakes at the corners and mid-sides of the long edges
  const stakePts: [number, number][] = [
    [cx - hx, cz - hz], [cx + hx, cz - hz], [cx - hx, cz + hz], [cx + hx, cz + hz],
    [cx - hx / 2, cz - hz], [cx + hx / 2, cz - hz], [cx - hx / 2, cz + hz], [cx + hx / 2, cz + hz],
  ];
  const stakeMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.04, 0.05, 1, 5),
    new THREE.MeshLambertMaterial({ color: 0x6b4a2b }),
    stakePts.length,
  );
  stakePts.forEach(([x, z], k) => {
    const h = 0.7 + r() * 0.2;
    q.setFromEuler(e.set(0, 0, (r() - 0.5) * 0.15));
    m.compose(new THREE.Vector3(x, getHeight(x, z) + h / 2, z), q, new THREE.Vector3(1, h, 1));
    stakeMesh.setMatrixAt(k, m);
  });
  stakeMesh.castShadow = true;
  g.add(stakeMesh);
  return g;
}
