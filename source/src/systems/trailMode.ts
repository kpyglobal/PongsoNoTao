/**
 * S2 2.4: the ground footprint trail setting and its "auto" triggers. Default is off (one main guide on screen). Auto: the trail shows after the player
 * stands still for 2.5 s, after a wrong turn (walking away from where the guide points), or when the way is blocked
 * (walking into something). The player can also pin it always on or always off. The edge arrow is not affected.
 * Storage is plain localStorage; the settings UI (UI agent) only needs get/setTrailMode.
 */
export type TrailMode = 'auto' | 'on' | 'off';

const KEY = 'tao-trail-mode';
/** S2 stored the setting under this key; it is migrated to KEY on first read */
const OLD_KEY = 'tao-trail';
export const TRAIL_STILL_S = 2.5;
export const TRAIL_BLOCKED_S = 1.2;
export const TRAIL_WRONG_S = 1.5;
/** the trail goes away once the player walked this long in the right direction again */
const RELEASE_ALIGNED_S = 3;

let cached: TrailMode | null = null;

export function getTrailMode(): TrailMode {
  if (cached) return cached;
  try {
    let v = localStorage.getItem(KEY);
    if (v === null) {
      const old = localStorage.getItem(OLD_KEY);
      if (old === 'auto' || old === 'on' || old === 'off') {
        v = old;
        localStorage.setItem(KEY, old);
      }
    }
    cached = v === 'on' || v === 'off' || v === 'auto' ? v : 'off';
  } catch {
    cached = 'off';
  }
  return cached;
}

export function setTrailMode(m: TrailMode): void {
  cached = m;
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* private mode: the setting just does not persist */
  }
}

/** why the auto trail is up right now ('' = it is not) */
export type TrailWhy = '' | 'still' | 'wrong' | 'blocked';

export class TrailAuto {
  private lx = NaN;
  private lz = NaN;
  private still = 0;
  private blocked = 0;
  private wrong = 0;
  private aligned = 0;
  why: TrailWhy = '';

  reset(): void {
    this.lx = this.lz = NaN;
    this.still = this.blocked = this.wrong = this.aligned = 0;
    this.why = '';
  }

  /**
   * one frame. `wantsToMove`: the player is pressing / auto-walking (sprite walking). `want`: unit direction the guide
   * wants the player to go (toward the next point of the route), or null.
   */
  update(dt: number, px: number, pz: number, wantsToMove: boolean, want: { x: number; z: number } | null): TrailWhy {
    if (dt <= 0) return this.why;
    const mx = Number.isFinite(this.lx) ? px - this.lx : 0;
    const mz = Number.isFinite(this.lz) ? pz - this.lz : 0;
    this.lx = px;
    this.lz = pz;
    const speed = Math.hypot(mx, mz) / dt;
    this.still = speed < 0.15 && !wantsToMove ? this.still + dt : 0;
    this.blocked = wantsToMove && speed < 0.25 ? this.blocked + dt : Math.max(0, this.blocked - dt * 2);
    // heading against the guide: moving, and more than ~100 degrees off the wanted direction
    let cos = 1;
    if (want && speed > 0.6) cos = (mx * want.x + mz * want.z) / (Math.hypot(mx, mz) * Math.hypot(want.x, want.z) || 1);
    if (want && speed > 0.6 && cos < -0.2) this.wrong += dt;
    else this.wrong = Math.max(0, this.wrong - dt);
    this.aligned = speed > 0.6 && cos > 0.5 ? this.aligned + dt : speed > 0.6 ? 0 : this.aligned;
    if (!this.why) {
      if (this.still >= TRAIL_STILL_S) this.why = 'still';
      else if (this.blocked >= TRAIL_BLOCKED_S) this.why = 'blocked';
      else if (this.wrong >= TRAIL_WRONG_S) this.why = 'wrong';
      if (this.why) this.aligned = 0;
    } else if (this.aligned >= RELEASE_ALIGNED_S && this.still === 0) {
      this.why = '';
      this.wrong = 0;
      this.blocked = 0;
    }
    return this.why;
  }
}
