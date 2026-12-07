import * as THREE from 'three';
import { canStand, PLAYER_RADIUS, surfaceHeight } from '../world/collision';
import type { Pt } from './roadRoute';

/**
 * S2 2.2 mid-range guidance: a short trail of footprints from the player toward the tracked target. One instanced
 * mesh with a fixed pool (POOL decals), one draw call; each print fades in and out in a travelling wave.
 */
export const FOOT_POOL = 20;
/** metres between prints along the trail, and how far ahead of the player the trail reaches */
const STEP = 1.15;
const SIDE = 0.15;

const VERT = `
attribute float aAlpha;
varying float vA;
varying vec2 vUv;
void main() {
  vA = aAlpha;
  vUv = uv;
  vec4 p = vec4(position, 1.0);
  #ifdef USE_INSTANCING
  p = instanceMatrix * p;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * p;
}`;
const FRAG = `
varying float vA;
varying vec2 vUv;
uniform vec3 uColor;
void main() {
  vec2 q = (vUv - 0.5) * vec2(2.0, 2.0);
  // a sole and a smaller heel
  float sole = 1.0 - smoothstep(0.7, 1.0, length(q * vec2(1.0, 0.62) - vec2(0.0, 0.28)));
  float heel = 1.0 - smoothstep(0.55, 0.9, length(q * vec2(1.35, 1.0) + vec2(0.0, 0.62)));
  float a = max(sole, heel) * vA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

export class Footprints {
  readonly mesh: THREE.InstancedMesh;
  private alpha: THREE.InstancedBufferAttribute;
  private pts: { x: number; z: number; yaw: number }[] = [];
  private t = 0;
  /** eased 0..1 master fade (trail appears / disappears smoothly) */
  private vis = 0;
  /** the last show / hide request (the fade lags behind it) */
  wanted = false;
  private lastPlan = { x: NaN, z: NaN, at: 0 };

  constructor(scene: THREE.Scene) {
    const geo = new THREE.PlaneGeometry(0.2, 0.34);
    geo.rotateX(-Math.PI / 2);
    this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(FOOT_POOL), 1);
    this.alpha.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', this.alpha);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uColor: { value: new THREE.Color(0x4a3524) } },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, FOOT_POOL);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** prints placed so far (pool is capped at FOOT_POOL) */
  get count(): number {
    return this.pts.length;
  }

  /**
   * lay prints along `path` (player first, target last) from its start, up to `reach` metres; prints only land on ground
   * the player can stand on (never in the sea or inside a house). Throttled: cheap to call every frame.
   */
  plan(path: Pt[], reach: number, force = false): void {
    const now = performance.now();
    const p0 = path[0];
    if (!force && Math.hypot(p0.x - this.lastPlan.x, p0.z - this.lastPlan.z) < 0.8 && now - this.lastPlan.at < 600) return;
    this.lastPlan = { x: p0.x, z: p0.z, at: now };
    const out: { x: number; z: number; yaw: number }[] = [];
    let acc = STEP; // first print one step ahead of the player
    let side = 1;
    let walked = 0;
    for (let i = 1; i < path.length && out.length < FOOT_POOL && walked < reach; i++) {
      const a = path[i - 1];
      const b = path[i];
      const seg = Math.hypot(b.x - a.x, b.z - a.z);
      if (seg < 1e-4) continue;
      const dx = (b.x - a.x) / seg;
      const dz = (b.z - a.z) / seg;
      const yaw = Math.atan2(dx, dz);
      while (acc <= seg && out.length < FOOT_POOL && walked + acc < reach) {
        const x = a.x + dx * acc - dz * SIDE * side;
        const z = a.z + dz * acc + dx * SIDE * side;
        side = -side;
        acc += STEP;
        if (canStand(x, z, PLAYER_RADIUS)) out.push({ x, z, yaw });
      }
      acc -= seg;
      walked += seg;
    }
    this.pts = out;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    out.forEach((p, i) => {
      e.set(0, p.yaw, 0);
      q.setFromEuler(e);
      pos.set(p.x, surfaceHeight(p.x, p.z) + 0.05, p.z);
      m.compose(pos, q, one);
      this.mesh.setMatrixAt(i, m);
    });
    this.mesh.count = out.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** per frame: fade the master switch, and run the travelling wave over the prints */
  update(dt: number, show: boolean): void {
    this.wanted = show;
    this.vis += ((show ? 1 : 0) - this.vis) * (1 - Math.exp(-dt * 6));
    if (this.vis < 0.01 && !show) {
      this.vis = 0;
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = this.pts.length > 0;
    this.t += dt;
    const arr = this.alpha.array as Float32Array;
    const n = this.pts.length;
    for (let i = 0; i < n; i++) {
      // each print lights up in turn along the trail, then fades; 3.4 s cycle
      const phase = (((this.t - i * 0.16) % 3.4) + 3.4) % 3.4;
      const w = phase < 1.4 ? Math.sin((phase / 1.4) * Math.PI) : 0;
      // the nearer prints are the stronger ones
      arr[i] = w * (1 - (i / Math.max(1, n)) * 0.55) * 0.85 * this.vis;
    }
    this.alpha.needsUpdate = true;
  }

  /** alpha values now (checks) */
  alphas(): number[] {
    return Array.from((this.alpha.array as Float32Array).slice(0, this.pts.length));
  }
}
