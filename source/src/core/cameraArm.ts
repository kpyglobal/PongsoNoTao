/**
 * Spring-arm for the orbit camera: keeps the terrain (hills, ridges) from sitting between the camera and the party.
 *
 * Each frame the orbit the player asked for (yaw / pitch / distance) is checked against the height grid along the
 * look-target → camera segment. If a hill blocks it, the boom is shortened and / or the pitch is raised until the line
 * is clear; when the hill is gone the boom eases back out. Cheap: one pass of ≤ 32 grid reads when nothing blocks
 * (the common case), a few more passes only while something does. Trees are not handled here (src/render/occluderFade.ts).
 */
import { getHeight } from '../world/height';

/** keep the camera line this far above the terrain (world units) */
const MARGIN_BLOCK = 0.65;
/** …and to let go again the line must be clear by this much (hysteresis) */
const MARGIN_RELEASE = 1.2;
/** sample spacing along the boom */
const STEP = 1.5;
/** never shorten below this, or below this share of the asked distance */
const MIN_DIST = 7;
const MIN_SHARE = 0.32;
/** how far the pitch may be raised on top of the asked pitch */
const MAX_RAISE = 1.1;
const RAISE_STEP = 0.07;
const MAX_PITCH = 1.4;
/** a blocked line costs this much per radian of raised pitch, against 1.0 for losing the whole boom */
const RAISE_COST = 1.6;
/** seconds the asked orbit must stay clear before the boom eases back out (stops flicker on ridge edges) */
const RELEASE_HOLD = 0.35;

export interface ArmResult {
  pitch: number;
  dist: number;
  /** boom shortened or pitch raised right now */
  active: boolean;
  /** 0..1, how much of the asked boom is left (1 = untouched) */
  share: number;
}

export class CameraArm {
  /** eased state applied on top of the asked orbit */
  pitchAdd = 0;
  distMul = 1;
  private tAdd = 0;
  private tMul = 1;
  private clearT = 0;
  /** passes of terrain samples used in the last resolve (perf stat for the check) */
  passes = 0;
  readonly out: ArmResult = { pitch: 0, dist: 0, active: false, share: 1 };

  constructor(private readonly height: (x: number, z: number) => number = getHeight) {}

  /** fraction (0..1] along the boom where the terrain first gets in the way, or -1 when the line is clear */
  firstBlock(tx: number, ty: number, tz: number, yaw: number, pitch: number, dist: number, margin: number): number {
    this.passes++;
    const cp = Math.cos(pitch);
    const dx = Math.sin(yaw) * cp * dist;
    const dy = Math.sin(pitch) * dist;
    const dz = Math.cos(yaw) * cp * dist;
    const n = Math.max(3, Math.min(34, Math.ceil(dist / STEP)));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const h = this.height(tx + dx * t, tz + dz * t);
      if (ty + dy * t < (h > 0 ? h : 0) + margin) return t;
    }
    return -1;
  }

  /** `snap` jumps straight to the answer (teleport / test sync); otherwise it eases (fast in, slow out) */
  resolve(tx: number, ty: number, tz: number, yaw: number, pitch: number, dist: number, dt: number, snap = false): ArmResult {
    this.passes = 0;
    const adjusted = this.tAdd > 0.001 || this.tMul < 0.999;
    const margin = adjusted ? MARGIN_RELEASE : MARGIN_BLOCK;
    let add = 0;
    let mul = 1;
    const t0 = this.firstBlock(tx, ty, tz, yaw, pitch, dist, margin);
    if (t0 >= 0) {
      // blocked: pick the cheapest mix of "raise the pitch" and "shorten the boom". A boom shorter than minLen counts as
      // a failure (the camera would sit on the hill), so a steep slope is answered by tilting up instead
      const minLen = Math.max(MIN_DIST, dist * MIN_SHARE);
      let bestCost = Infinity;
      for (let a = 0; a <= MAX_RAISE + 1e-6; a += RAISE_STEP) {
        const p = Math.min(MAX_PITCH, pitch + a);
        const t = a === 0 ? t0 : this.firstBlock(tx, ty, tz, yaw, p, dist, margin);
        const raw = t < 0 ? dist : Math.min(dist, t * dist - 1.2);
        const len = Math.max(minLen, raw);
        const cost = (1 - len / dist) + (p - pitch) * RAISE_COST + (raw < minLen ? 3 : 0);
        if (cost < bestCost) {
          bestCost = cost;
          add = p - pitch;
          mul = len / dist;
        }
        if (t < 0 || p >= MAX_PITCH) break; // raising more only costs more
      }
      this.clearT = 0;
    } else if (adjusted) {
      // the asked orbit is clear again (with margin): wait a moment before easing back out
      this.clearT += dt;
      if (!snap && this.clearT < RELEASE_HOLD) {
        add = this.tAdd;
        mul = this.tMul;
      }
    }
    this.tAdd = add;
    this.tMul = mul;
    if (snap) {
      this.pitchAdd = add;
      this.distMul = mul;
    } else {
      const fastK = 1 - Math.exp(-dt * 9);
      const slowK = 1 - Math.exp(-dt * 2.2);
      this.pitchAdd += (add - this.pitchAdd) * (add > this.pitchAdd ? fastK : slowK);
      this.distMul += (mul - this.distMul) * (mul < this.distMul ? fastK : slowK);
      if (Math.abs(this.pitchAdd - add) < 1e-3) this.pitchAdd = add;
      if (Math.abs(this.distMul - mul) < 1e-3) this.distMul = mul;
    }
    const o = this.out;
    o.pitch = Math.min(MAX_PITCH, pitch + this.pitchAdd);
    o.dist = dist * this.distMul;
    o.share = this.distMul;
    o.active = this.pitchAdd > 0.004 || this.distMul < 0.996;
    return o;
  }

  /** forget the eased state (new game / cut-scene / overview camera) */
  reset(): void {
    this.pitchAdd = 0;
    this.distMul = 1;
    this.tAdd = 0;
    this.tMul = 1;
    this.clearT = 0;
    this.out.active = false;
    this.out.share = 1;
  }
}
