import * as THREE from 'three';
import { HD2D, type Assets } from '../core/assets';
import { NPC_STREAM_BUDGET, defaultNpcStreamTier, parseNpcStreamTier, type NpcStreamTier } from '../core/npcStreamQuality';

import { BlobShadow, CHAR_WORLD_H, makeNpcCharacter, type SpriteBillboard } from './billboard';
import type { NpcSheetRef } from '../core/assets';
import {
  canStand,
  findSafeStand,
  hitsSolid,
  slideMove,
  NPC_RADIUS,
} from '../world/collision';
import { nearestRoadPoint, roadPolylines, ALL_STRUCTURES } from '../world/height';
import type { Period, Season } from '../core/timeSeason';
import { LANDMARKS } from '../world/layout';
import { fixRoute, separateSpawn, type P } from '../world/standValidator';
import { isKeyNpc, isPasserby, isPeriodMover, KEY_NPC_EXCLUSION, leashOf } from './npcRoles';

const PERIOD_ORDER: Period[] = ['dawn', 'day', 'dusk', 'night'];

/** 4.4: on screen, a new post closer than this (m) is walked to; farther is a fade out / fade in */
export const NEAR_WALK = 16;
const FADE_SECONDS = 0.5;

/** 0.7: two NPCs never start (or take their first stop) closer than this */
const SPAWN_SEP = 1.0;
import { WALK_SPEED } from './player';

import type { NpcDef } from '../content/types';

/** quest-guide focus dim: desaturation strength at full dim, and the lowest opacity a focused-dim NPC may show */
const FOCUS_DESAT = 0.5;
const FOCUS_MIN_OPACITY = 0.85;
export type { NpcDef } from '../content/types';

/** walk sheet used when an NPC's own art is not there yet (new data-only NPCs: content/npcs/*.json) */
export function fallbackSheetOf(def: NpcDef): string {
  return def.fallbackSheet ?? (def.outsider ? 'tourist' : 'uncle');
}

/** what talking to the NPC does when no quest step runs: special action, dialogue id, or '' (ambient, no prompt) */
export function interactOf(def: NpcDef): string {
  if (def.talkable === false) return '';
  return def.action ?? def.dialogue ?? 'chat';
}

/**
 * NPC streaming radii (m), around a point a little ahead of the camera target (the camera looks one way, so the
 * visible ground lies mostly in front): load inside LOAD = BASE + PER_ZOOM × camera distance (default zoom ≈ 28 m,
 * max zoom ≈ 46 m), unload beyond LOAD + HYST (hysteresis, so walking along a village edge never thrashes).
 */
/** Ambient wanderers walk at 1/3 of the party's walk speed; escort / quest-follow uses the full speed. */
export const NPC_AMBIENT_SPEED_SCALE = 1 / 3;
export const NPC_AMBIENT_SPEED = WALK_SPEED * NPC_AMBIENT_SPEED_SCALE;
export const NPC_ESCORT_SPEED = WALK_SPEED;
export type NpcPace = 'ambient' | 'escort';
export function npcWalkSpeed(pace: NpcPace): number {
  return pace === 'escort' ? NPC_ESCORT_SPEED : NPC_AMBIENT_SPEED;
}
export function npcWalkRate(pace: NpcPace): number {
  return pace === 'escort' ? 1 : NPC_AMBIENT_SPEED_SCALE;
}

/** farthest a background NPC's route spot may be from its first spot (m); the geologist covers more ground */
export const ROUTE_SPAN = 12;
export const ROUTE_SPAN_WIDE = 24;

export const NPC_LOAD_BASE = 12;
export const NPC_LOAD_PER_ZOOM = 0.75;
export const NPC_HYST = 12;

/** how far ahead of the target the streaming centre sits, × camera distance */
export const NPC_LOAD_AHEAD = 0.4;

export class NpcActor {
  def: NpcDef;
  /** null while streamed out (far from the player): the actor keeps walking its route, nothing is on the GPU */
  sprite: SpriteBillboard | null = null;
  shadow: BlobShadow | null = null;
  /** streaming: wanted = inside the load radius; loading = sheet request in flight */
  wanted = false;
  private loading = false;
  /** texture path under assets/sprites (the village atlas); switches to the fallback sheet when the art is missing */
  sheet: string;
  ref: NpcSheetRef;
  /** sheet name used for the frame layout */
  sheetName: string;
  private fellBack = false;
  x = 0;
  z = 0;
  yaw = 0;
  wpIndex = 0;
  waypoints: { x: number; z: number }[] = [];
  wait = 0;
  stuck = 0;
  pace: NpcPace = 'ambient';
  homeX = 0;
  homeZ = 0;
  /** 4.1 / 4.2: max distance from the work point (m); 0 = stays put, Infinity = free roaming */
  leash = Infinity;
  /**
   * 4.4 fade state: opacity share (1 = fully shown) and the pending fade-out / fade-in.
   * Without a sprite there is nothing to show, so alpha is 0 until a sprite exists (load() sets it: 1, or 0 + reveal).
   */
  alpha = 0;
  /** alpha ramps 0 -> 1 after the sprite arrived on screen / after the NPC moved while it had no sprite (never a hard pop) */
  private revealing = false;
  /** the NPC was moved (period change) while it had no sprite: when the sprite arrives it must fade in, not pop */
  private revealOnLoad = false;
  /** 4.3: true while this NPC is the tracked quest target and a period mover: it does not walk */
  held = false;
  /** 4.5: key NPCs a passer-by keeps KEY_NPC_EXCLUSION away from (null for everyone else) */
  keepOut: NpcActor[] | null = null;
  private fade: { phase: 'out' | 'in'; to: { x: number; z: number } } | null = null;
  interactId: string;
  private synced = { x: NaN, z: NaN, yaw: NaN };

  constructor(assets: Assets | null, def: NpcDef, home: { x: number; z: number }) {
    this.def = def;
    this.interactId = interactOf(def);
    this.sheetName = def.sheet ?? def.kind;
    this.ref = assets ? assets.npcSheet(def.id, this.sheetName) : { rel: '', group: null };
    this.sheet = this.ref.rel;
    const homeSafe = findSafeStand(home.x + (Math.random() - 0.5) * 1.4, home.z + (Math.random() - 0.5) * 1.4, NPC_RADIUS);
    this.x = homeSafe.x;
    this.z = homeSafe.z;
    this.homeX = homeSafe.x;
    this.homeZ = homeSafe.z;
    this.sync();
  }

  get groupParts(): THREE.Object3D[] {
    return this.sprite && this.shadow ? [this.sprite.mesh, this.shadow.mesh] : [];
  }

  /** on screen: streamed in and not culled */
  get visible(): boolean {
    return !!this.sprite && this.sprite.mesh.visible;
  }

  get loaded(): boolean {
    return !!this.sprite;
  }

  /** stream in: hold the sheet, build sprite + shadow, add to the NPC group (no-op when already in / loading) */
  load(assets: Assets, group: THREE.Group, zoomScale = 1, onScreen?: ((x: number, z: number) => boolean) | null): void {
    this.wanted = true;
    if (this.sprite || this.loading) return;
    this.loading = true;
    void assets.acquire(this.sheet).then(
      () => {
        this.loading = false;
        if (!this.wanted || this.sprite) {
          assets.release(this.sheet);
          return;
        }
        // one px-per-unit for everyone; elders are already drawn ~5% shorter in their sheets
        this.sprite = makeNpcCharacter(assets, this.ref, this.sheetName, CHAR_WORLD_H);
        this.sprite.mesh.scale.setScalar(zoomScale);
        this.shadow = new BlobShadow(0.4, 0.26);
        for (const p of this.groupParts) group.add(p);
        this.sync(true);
        // a sprite that shows up in view (late load after a move, or streamed in on screen) fades in instead of popping
        if (this.fade) {
          // a fade in progress owns alpha
        } else if (this.revealOnLoad || (onScreen ? onScreen(this.x, this.z) : false)) {
          this.alpha = 0;
          this.revealing = true;
        } else {
          this.alpha = 1;
          this.revealing = false;
        }
        this.revealOnLoad = false;
        this.shownAlpha = NaN;
        this.applyAlpha(0);
      },
      () => {
        this.loading = false;
        assets.release(this.sheet);
        // art not there (yet): use the generic sheet once and try again
        if (!this.fellBack) {
          this.fellBack = true;
          this.sheetName = fallbackSheetOf(this.def);
          this.ref = assets.npcSheet(this.def.id + '#fallback', this.sheetName);
          this.sheet = this.ref.rel;
          if (this.wanted) this.load(assets, group, zoomScale, onScreen);
        }
      },
    );
  }

  /** holds a sheet reference, including a request still in flight */
  get holdingSheet(): boolean {
    return !!this.sprite || this.loading;
  }

  /** stream out: dispose texture clone, geometry, materials; drop the sheet hold */
  unload(assets: Assets): void {
    this.wanted = false;
    if (!this.sprite) return;
    this.sprite.dispose();
    this.shadow?.dispose();
    this.sprite = null;
    this.shadow = null;
    this.alpha = 0;
    this.revealing = false;
    assets.release(this.sheet);
  }

  setRoute(pts: { x: number; z: number }[]): void {
    this.waypoints = pts.length ? pts : [{ x: this.x, z: this.z }];
    this.wpIndex = 0;
  }

  /** Place sprite + shadow; skipped when the actor has not moved (idle NPCs stand still most of the time). */
  sync(force = false): void {
    if (!this.sprite || !this.shadow) return;
    const s = this.synced;
    if (!force && s.x === this.x && s.z === this.z && s.yaw === this.yaw) return;
    s.x = this.x;
    s.z = this.z;
    s.yaw = this.yaw;
    const ground = this.sprite.setPosition(this.x, this.z);
    this.sprite.facing = this.yaw;
    this.shadow.follow(this.x, this.z, ground);
  }

  setPace(pace: NpcPace): void {
    this.pace = pace;
    if (this.sprite) this.sprite.walkRate = npcWalkRate(pace);
  }

  /** Headless wander / escort step (sprites optional). `follow` is the player when escorting. */
  tickMove(dt: number, follow?: { x: number; z: number } | null, onScreen?: ((x: number, z: number) => boolean) | null, fadeDt = dt): void {
    const spr = this.sprite;
    const rate = npcWalkRate(this.pace);
    if (spr) spr.walkRate = rate;
    if (this.revealing && !this.fade) {
      if (!spr) this.revealing = false;
      else {
        this.alpha = Math.min(1, this.alpha + fadeDt / FADE_SECONDS);
        if (this.alpha >= 1) this.revealing = false;
      }
    }
    if (this.fade) {
      this.tickFade(fadeDt);
      return;
    }
    // 4.3: a tracked geologist / cultural worker stands still so the player can find them
    if (this.held && this.pace !== 'escort') {
      if (spr) spr.walking = false;
      return;
    }

    if (!canStand(this.x, this.z, NPC_RADIUS) || hitsSolid(this.x, this.z, NPC_RADIUS * 0.85)) {
      const safe = findSafeStand(this.x, this.z, NPC_RADIUS);
      this.x = safe.x;
      this.z = safe.z;
      this.stuck = 0;
      this.wait = idlePause(this.def.kind);
      if (spr) spr.walking = false;
      return;
    }

    if (this.pace === 'escort' && follow) {
      const dx = follow.x - this.x;
      const dz = follow.z - this.z;
      const dist = Math.hypot(dx, dz);
      const gap = 1.4;
      if (dist <= gap + 0.2) {
        this.stuck = 0;
        if (spr) spr.walking = false;
        return;
      }
      const sp = npcWalkSpeed('escort');
      const want = Math.min(dist - gap, sp * dt);
      const step = slideMove(this.x, this.z, (dx / dist) * want, (dz / dist) * want, NPC_RADIUS);
      const moved = Math.hypot(step.x - this.x, step.z - this.z);
      this.stuck = moved < want * 0.25 && dist > 2.5 ? this.stuck + dt : 0;
      if (this.stuck > 1.4) {
        this.stuck = 0;
        // 0.5: never pop in front of the player; wait and try again (the walk is retried next tick)
        if (onScreen && (onScreen(this.x, this.z) || onScreen(follow.x - Math.sin(this.yaw) * gap, follow.z - Math.cos(this.yaw) * gap))) {
          if (spr) spr.walking = false;
          return;
        }
        const safe = findSafeStand(follow.x - Math.sin(this.yaw) * gap, follow.z - Math.cos(this.yaw) * gap, NPC_RADIUS);
        this.x = safe.x;
        this.z = safe.z;
        this.stuck = 0;
        if (spr) spr.walking = false;
        return;
      }
      this.x = step.x;
      this.z = step.z;
      this.yaw = Math.atan2(dx, dz);
      if (spr) spr.walking = true;
      return;
    }

    // 4.5: a passer-by that finds itself within the exclusion radius of a key NPC (the key walked up) walks out of it
    if (this.keepOut) {
      const k = nearestKey(this.keepOut, this.x, this.z);
      if (k && k.d < KEY_NPC_EXCLUSION) {
        // off screen (and tests): snap to a clear stand immediately so they never loiter inside the radius
        if (!(onScreen && onScreen(this.x, this.z))) {
          const free = clearOfKeys({ x: this.x, z: this.z }, this.keepOut, this, true);
          this.x = free.x;
          this.z = free.z;
          this.stuck = 0;
          if (spr) spr.walking = false;
          return;
        }
        const sp = npcWalkSpeed(this.pace);
        const base = Math.atan2(this.x - k.a.x, this.z - k.a.z);
        // straight away first; when a wall is in the way, 60 / 120 degrees to either side
        for (const turn of [0, 1, -1, 2, -2]) {
          const yaw = base + (turn * Math.PI) / 3;
          const out = slideMove(this.x, this.z, Math.sin(yaw) * sp * dt, Math.cos(yaw) * sp * dt, NPC_RADIUS);
          if (Math.hypot(out.x - this.x, out.z - this.z) < sp * dt * 0.5 && turn !== 2 && turn !== -2) continue;
          this.x = out.x;
          this.z = out.z;
          this.yaw = yaw;
          break;
        }
        // cornered for a while and nobody is looking: step out of the radius
        this.stuck += dt;
        if (this.stuck > 2) {
          const free = clearOfKeys({ x: this.x, z: this.z }, this.keepOut, this, true);
          this.x = free.x;
          this.z = free.z;
          this.stuck = 0;
        }
        if (spr) spr.walking = true;
        return;
      }
    }

    if (this.wait > 0) {
      this.wait -= dt;
      if (spr) spr.walking = false;
      return;
    }
    let target = this.waypoints[this.wpIndex] ?? this.waypoints[0];
    if (target && !canStand(target.x, target.z, NPC_RADIUS)) {
      const safe = findSafeStand(target.x, target.z, NPC_RADIUS);
      if (canStand(safe.x, safe.z, NPC_RADIUS)) {
        this.waypoints[this.wpIndex] = safe;
        target = safe;
      } else {
        this.wpIndex = (this.wpIndex + 1) % Math.max(1, this.waypoints.length);
        this.wait = idlePause(this.def.kind);
        if (spr) spr.walking = false;
        return;
      }
    }
    if (!target) {
      if (spr) spr.walking = false;
      return;
    }
    const dx = target.x - this.x;
    const dz = target.z - this.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.45) {
      this.wpIndex = (this.wpIndex + 1) % Math.max(1, this.waypoints.length);
      this.wait = idlePause(this.def.kind);
      this.stuck = 0;
      if (spr) spr.walking = false;
      return;
    }
    const sp = npcWalkSpeed(this.pace);
    const step = slideMove(this.x, this.z, (dx / dist) * sp * dt, (dz / dist) * sp * dt, NPC_RADIUS);
    // 4.5: a passer-by never steps into the exclusion radius of a key NPC; it gives up that stop and picks the next
    if (this.keepOut) {
      const here = nearestKey(this.keepOut, this.x, this.z);
      const there = nearestKey(this.keepOut, step.x, step.z);
      if (there && there.d < KEY_NPC_EXCLUSION && (!here || there.d < here.d)) {
        this.wpIndex = (this.wpIndex + 1) % Math.max(1, this.waypoints.length);
        this.wait = 1 + Math.random() * 2;
        this.stuck = 0;
        if (spr) spr.walking = false;
        return;
      }
    }
    const moved = Math.hypot(step.x - this.x, step.z - this.z);
    this.stuck = moved < sp * dt * 0.25 ? this.stuck + dt : 0;
    if (this.stuck > 1.2) {
      this.stuck = 0;
      this.wpIndex = (this.wpIndex + 1) % Math.max(1, this.waypoints.length);
      this.wait = idlePause(this.def.kind);
      if (spr) spr.walking = false;
      // 0.5: in view, only wait and pick another waypoint; the snap home is for off-screen NPCs
      if (onScreen && (onScreen(this.x, this.z) || onScreen(this.homeX, this.homeZ))) return;
      let roam = Number.isFinite(this.leash) ? roamWithin(this.homeX, this.homeZ, this.leash) : roamNear(this.homeX, this.homeZ, 5.5);
      if (this.keepOut) roam = clearOfKeys(roam, this.keepOut, this);
      this.x = roam.x;
      this.z = roam.z;
      return;
    }
    this.x = step.x;
    this.z = step.z;
    this.yaw = Math.atan2(dx, dz);
    if (spr) spr.walking = true;
  }

  update(dt: number, camera: THREE.Camera, follow?: { x: number; z: number } | null, onScreen?: ((x: number, z: number) => boolean) | null, fadeDt = dt): void {
    this.tickMove(dt, follow, onScreen, fadeDt);
    const spr = this.sprite;
    if (!spr) return;
    this.sync();
    spr.updateBillboard(camera, dt, true);
    this.applyAlpha(fadeDt);
  }

  /** 4.4: fade out where it stands, then fade in at `to`. Nothing else moves it meanwhile. */
  startFade(to: { x: number; z: number }): void {
    this.revealing = false;
    this.fade = { phase: this.sprite && this.alpha > 0 ? 'out' : 'in', to: { x: to.x, z: to.z } };
    if (this.fade.phase === 'in') {
      this.finishFadeOut();
      if (!this.sprite) {
        // nothing to show yet: stay hidden at the new post until the sprite arrives, then fade in
        this.alpha = 0;
        this.revealOnLoad = true;
        this.fade = null;
      }
    }
  }

  get fading(): boolean {
    return !!this.fade;
  }

  private finishFadeOut(): void {
    const f = this.fade;
    if (!f) return;
    this.x = f.to.x;
    this.z = f.to.z;
    this.wait = 0;
    this.stuck = 0;
    this.wpIndex = 0;
    this.fade = { phase: 'in', to: f.to };
    this.sync();
  }

  private tickFade(dt: number): void {
    const f = this.fade;
    if (!f) return;
    if (this.sprite) this.sprite.walking = false;
    if (!this.sprite) {
      // no sprite (streamed out or still loading): finish the move at once, stay hidden, and fade in when the sprite arrives
      this.finishFadeOut();
      this.alpha = 0;
      this.revealOnLoad = true;
      this.fade = null;
      return;
    }
    if (f.phase === 'out') {
      const next = this.alpha - dt / FADE_SECONDS;
      this.alpha = Math.max(0, next);
      if (this.alpha <= 0) {
        this.finishFadeOut();
        if (next < 0) this.tickFade(-next * FADE_SECONDS);
      }
    } else {
      this.alpha = Math.min(1, this.alpha + dt / FADE_SECONDS);
      if (this.alpha >= 1) this.fade = null;
    }
  }

  /** 2.3: other NPCs near the tracked target dim to this share while it is the focus (shown as desaturation) */
  dimTarget = 1;
  private dim = 1;
  private shownAlpha = 1;

  /** push fade alpha (4.4) onto the sprite; the sprite's own overlap fade is kept as the base.
   *  The quest-guide focus dim (2.3) no longer lowers opacity: it desaturates the sprite instead, and while it is on
   *  the opacity never drops below FOCUS_MIN_OPACITY (focus dim 0.6 x overlap fade 0.6 used to leave ghostly passers-by). */
  private applyAlpha(dt: number): void {
    const spr = this.sprite;
    if (!spr || !this.shadow) return;
    // self-heal: with no fade or reveal running a sprite must end fully shown (a stalled fade left ghosts standing about)
    if (!this.fade && !this.revealing && this.alpha < 1) this.alpha = Math.min(1, this.alpha + dt / FADE_SECONDS);
    this.dim += (this.dimTarget - this.dim) * (1 - Math.exp(-dt * 8));
    if (Math.abs(this.dim - this.dimTarget) < 0.01) this.dim = this.dimTarget;
    const focused = this.dim < 0.999;
    spr.desat = focused ? Math.min(1, (1 - this.dim) / 0.4) * FOCUS_DESAT : 0;
    const a = this.alpha;
    if (a === 1 && this.shownAlpha === 1 && !focused && !this.wasFocused) return;
    this.wasFocused = focused;
    this.shownAlpha = a;
    const mat = spr.mesh.material as THREE.MeshBasicMaterial;
    const base = spr.opacityValue;
    let op = base * a;
    // a focus-dimmed NPC that also overlaps a nearer character keeps at least FOCUS_MIN_OPACITY (unless it is fading in / out)
    if (focused && !this.fade && !this.revealing && a >= 0.999) op = Math.max(op, FOCUS_MIN_OPACITY);
    mat.opacity = op;
    mat.alphaTest = 0.55 * op;
    (this.shadow.mesh.material as THREE.MeshBasicMaterial).opacity = 0.18 * a;
  }
  private wasFocused = false;
}

function idlePause(kind?: string): number {
  if (kind === 'clinic') return 5 + Math.random() * 8;
  if (kind === 'elder') return 3.5 + Math.random() * 7;
  return 2.8 + Math.random() * 7.5;
}

function roamNear(hx: number, hz: number, radius: number): { x: number; z: number } {
  for (let i = 0; i < 18; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = 1.2 + Math.random() * radius;
    const p = findSafeStand(hx + Math.cos(a) * d, hz + Math.sin(a) * d, NPC_RADIUS);
    if (canStand(p.x, p.z, NPC_RADIUS) && !hitsSolid(p.x, p.z, NPC_RADIUS + 0.4)) return p;
  }
  return findSafeStand(hx, hz, NPC_RADIUS);
}

function nearestKey(keys: NpcActor[], x: number, z: number): { a: NpcActor; d: number } | null {
  let best: { a: NpcActor; d: number } | null = null;
  for (const k of keys) {
    const d = Math.hypot(k.x - x, k.z - z);
    if (!best || d < best.d) best = { a: k, d };
  }
  return best;
}

/** how close `q` is to a key NPC's current position and every scheduled stop (not the whole path: roads are shared) */
function distToKeyExclusion(q: P, k: NpcActor, nowOnly = false): number {
  let d = Math.hypot(q.x - k.x, q.z - k.z);
  if (nowOnly) return d;
  for (const w of k.waypoints) d = Math.min(d, Math.hypot(q.x - w.x, q.z - w.z));
  return d;
}

/** playfix r2b F4: the village 涼亭 (tagakal) and its approach stay free: nobody but the elder who tells the night story stands within this many metres */
export const GAZEBO_FREE_R = 3.4;
const gazebos = (): { x: number; z: number }[] => ALL_STRUCTURES.filter((st) => st.kind === 'tagakal'); // read late: the structure list is built with the height grid

/** `p` moved out of every gazebo's free zone (a standable spot just outside it), or `p` itself */
export function clearOfGazebo(p: P, apart: P[] = []): P {
  const gz = gazebos();
  const free = (q: P): boolean => gz.every((g) => Math.hypot(q.x - g.x, q.z - g.z) >= GAZEBO_FREE_R) && apart.every((o) => Math.hypot(q.x - o.x, q.z - o.z) >= SPAWN_SEP);
  if (gz.every((g) => Math.hypot(p.x - g.x, p.z - g.z) >= GAZEBO_FREE_R)) return p;
  let best: P | null = null;
  let bestD = Infinity;
  for (let r = 1; r <= 12; r += 0.75) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const q = { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r };
      if (!free(q) || !canStand(q.x, q.z, NPC_RADIUS) || hitsSolid(q.x, q.z, NPC_RADIUS + 0.25)) continue;
      if (r < bestD) { bestD = r; best = q; }
    }
    if (best) return best; // the nearest free standable spot
  }
  return p;
}

/** 4.5: `p`, or a standable spot outside KEY_NPC_EXCLUSION of every key NPC. `nowOnly` = only their current position (runtime flee). */
export function clearOfKeys(p: P, keys: NpcActor[], self: NpcActor, nowOnly = false): P {
  const margin = KEY_NPC_EXCLUSION + 0.3;
  const score = (q: P): number => {
    let m = Infinity;
    for (const k of keys) if (k !== self) m = Math.min(m, distToKeyExclusion(q, k, nowOnly));
    return m;
  };
  if (score(p) >= margin && canStand(p.x, p.z, NPC_RADIUS)) return p;
  let best: P | null = null;
  let bestScore = -1;
  const consider = (q: P) => {
    if (!canStand(q.x, q.z, NPC_RADIUS) || hitsSolid(q.x, q.z, NPC_RADIUS + 0.25)) return;
    const s = score(q);
    if (s > bestScore) {
      bestScore = s;
      best = q;
    }
  };
  for (let r = 1.5; r <= 28; r += 1.5) {
    const n = r <= 12 ? 16 : 20;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      consider(findSafeStand(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, NPC_RADIUS));
    }
    if (best && bestScore >= margin) return best;
  }
  // along the ring / cross roads: a 4 u gap along the road is always standable even when the shoulder is a cliff
  const origin = nearestRoadPoint(p.x, p.z);
  consider(origin);
  for (const pl of roadPolylines()) {
    for (let i = 0; i < pl.length - 1; i++) {
      const ax = pl[i][0], az = pl[i][1], bx = pl[i + 1][0], bz = pl[i + 1][1];
      const len = Math.hypot(bx - ax, bz - az);
      const step = 2;
      for (let t = 0; t <= len; t += step) {
        const u = len < 1e-6 ? 0 : t / len;
        const q = { x: ax + (bx - ax) * u, z: az + (bz - az) * u };
        if (Math.hypot(q.x - p.x, q.z - p.z) > 40) continue;
        consider(q);
      }
    }
  }
  if (best && bestScore >= margin) return best;
  if (best && bestScore > score(p)) return best;
  return best ?? p;
}

/** a standable spot within `radius` of the work point (radius 0 = the work point itself) */
function roamWithin(hx: number, hz: number, radius: number): { x: number; z: number } {
  if (radius > 0.3) {
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * radius;
      const p = findSafeStand(hx + Math.cos(a) * d, hz + Math.sin(a) * d, NPC_RADIUS);
      if (Math.hypot(p.x - hx, p.z - hz) <= radius + 0.01 && canStand(p.x, p.z, NPC_RADIUS) && !hitsSolid(p.x, p.z, NPC_RADIUS + 0.25)) return p;
    }
  }
  return findSafeStand(hx, hz, NPC_RADIUS);
}

export class NpcSystem {
  actors: NpcActor[] = [];
  group = new THREE.Group();

  constructor(
    private assets: Assets | null,
    defs: NpcDef[],
    private places: Record<string, { x: number; z: number }>,
  ) {
    // 0.7: spawn and standing spot are separate; several NPCs share a village centre, so fan them out
    const claimed: P[] = [];
    for (const d of defs) {
      const home = this.places[d.home] ?? { x: 0, z: 0 };
      const a = new NpcActor(assets, d, home);
      const s = separateSpawn({ x: a.x, z: a.z }, claimed, SPAWN_SEP, NPC_RADIUS);
      a.x = a.homeX = s.x;
      a.z = a.homeZ = s.z;
      a.sync();
      claimed.push(s);
      this.actors.push(a);
    }
    // 4.5: passers-by keep out of a 4 u radius around key NPCs (only them; nobody else steps aside for anybody)
    const keys = this.actors.filter((a) => isKeyNpc(a.def));
    for (const a of this.actors) if (isPasserby(a.def)) a.keepOut = keys;
  }

  /**
   * Distance streaming with hysteresis (Larry 2026-11-14 #4「到附近再載入」): an NPC's sheet / sprite exists only
   * while it is within the load radius of the camera target; it is disposed once it is HYST metres beyond it.
   * The radius grows with the camera distance so zooming out never shows an empty village.
   */
  /** active streaming tier; follows the settings quality switch */
  private tier: NpcStreamTier | null = null;
  private tierListener = false;

  get streamTier(): NpcStreamTier {
    if (!this.tier) this.tier = HD2D ? defaultNpcStreamTier() : 'high';
    return this.tier;
  }

  set streamTier(t: NpcStreamTier) {
    this.tier = t;
    const c = this.streamCentre;
    if (c && this.lastCamDist !== null) this.stream(c.x, c.z, this.lastCamDist, c.zoomScale);
  }

  /** follow the renderer's quality without streaming twice in the same tick */
  syncStreamTier(t: NpcStreamTier): void {
    this.tier = t;
  }

  private lastCamDist: number | null = null;

  stream(x: number, z: number, camDist: number, zoomScale = 1): { loaded: number; inRange: number } {
    if (HD2D && !this.tierListener && typeof window !== 'undefined') {
      this.tierListener = true;
      window.addEventListener('tao:quality-change', (ev) => {
        const t = parseNpcStreamTier((ev as CustomEvent<{ tier?: string }>).detail?.tier);
        if (t && t !== this.streamTier) this.streamTier = t;
      });
    }
    this.lastCamDist = camDist;
    const rIn = NPC_LOAD_BASE + camDist * NPC_LOAD_PER_ZOOM;
    const rOut = rIn + NPC_HYST;
    let loaded = 0;
    let inRange = 0;
    this.streamCentre = { x, z, r: rIn, zoomScale };
    if (HD2D && this.assets) return this.streamBudgeted(this.assets, x, z, rIn, rOut, zoomScale);
    for (const a of this.actors) {
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < rIn) {
        inRange++;
        if (this.assets) a.load(this.assets, this.group, zoomScale, this.isOnScreen);
      } else if (d > rOut && this.assets) a.unload(this.assets);
      if (a.loaded) loaded++;
    }
    return { loaded, inRange };
  }

  /** keep nearby NPCs first; free everything else before requesting another village atlas */
  private streamBudgeted(assets: Assets, x: number, z: number, rIn: number, rOut: number, zoomScale: number): { loaded: number; inRange: number } {
    const budget = NPC_STREAM_BUDGET[this.streamTier] ?? NPC_STREAM_BUDGET.high;
    const groups = new Map<string, { actors: NpcActor[]; score: number }>();
    let inRange = 0;
    for (const a of this.actors) {
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < rIn) inRange++;
      const retained = a.holdingSheet && a.wanted && d <= rOut;
      if (d >= rIn && !retained) continue;
      let g = groups.get(a.sheet);
      if (!g) {
        g = { actors: [], score: Infinity };
        groups.set(a.sheet, g);
      }
      g.actors.push(a);
      // quest targets and NPCs already held get a small preference to avoid repeated loading at the boundary
      const score = this.pins.has(a.def.id) ? -1000 + d : d - (retained ? 2 : 0);
      g.score = Math.min(g.score, score);
    }
    const ranked = [...groups.entries()].sort((p, q) => p[1].score - q[1].score || (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : 0));
    const chosen = new Set<string>();
    let bytes = 0;
    for (const [rel] of ranked) {
      const size = assets.streamedSheetBytes(rel);
      if (chosen.size + 1 > budget.maxAtlases || bytes + size > budget.maxBytes) continue;
      chosen.add(rel);
      bytes += size;
    }
    const keep = new Set<NpcActor>();
    for (const rel of chosen) for (const a of groups.get(rel)!.actors) keep.add(a);
    for (const a of this.actors) if (!keep.has(a)) a.unload(assets);

    // a cancelled request still occupies its slot until the load finishes and releases it
    const occupied = new Map<string, number>();
    for (const a of this.actors) {
      if (a.holdingSheet) occupied.set(a.sheet, assets.streamedSheetBytes(a.sheet));
    }
    let used = 0;
    for (const size of occupied.values()) used += size;
    for (const [rel, g] of ranked) {
      if (!chosen.has(rel)) continue;
      if (!occupied.has(rel)) {
        const size = assets.streamedSheetBytes(rel);
        if (occupied.size + 1 > budget.maxAtlases || used + size > budget.maxBytes) continue;
        occupied.set(rel, size);
        used += size;
      }
      for (const a of g.actors) {
        const d = Math.hypot(a.x - x, a.z - z);
        if (d < rIn || (a.holdingSheet && a.wanted)) a.load(assets, this.group, zoomScale, this.isOnScreen);
      }
    }
    let loaded = 0;
    for (const a of this.actors) if (a.loaded) loaded++;
    return { loaded, inRange };
  }

  /** debug / perf: atlas groups held right now */
  loadedGroups(): string[] {
    return [...new Set(this.actors.filter((a) => a.loaded).map((a) => a.ref.group ?? a.sheet))];
  }

  /** debug / perf: which NPCs have a sprite right now */
  loadedIds(): string[] {
    return this.actors.filter((a) => a.loaded).map((a) => a.def.id);
  }

  /** last streaming centre / radius (for period-change preloading) */
  private streamCentre: { x: number; z: number; r: number; zoomScale: number } | null = null;

  /**
   * Make sure the sprite of an NPC that is, or is about to be, in view is requested before it is moved at a period
   * change (old or new spot inside the streaming radius or on screen). If it is still not ready when it moves, it stays
   * hidden at the new spot and fades in once the sprite arrives (see NpcActor.load).
   */
  private preload(a: NpcActor, post: P): void {
    if (a.sprite || !this.assets) return;
    const c = this.streamCentre;
    const near = (x: number, z: number) => !!this.isOnScreen && this.isOnScreen(x, z) || (!!c && Math.hypot(x - c.x, z - c.z) < c.r + NPC_HYST);
    if (!near(a.x, a.z) && !near(post.x, post.z)) return;
    if (HD2D) {
      const budget = NPC_STREAM_BUDGET[this.streamTier] ?? NPC_STREAM_BUDGET.high;
      const held = new Set<string>();
      for (const o of this.actors) if (o.holdingSheet) held.add(o.sheet);
      if (!held.has(a.sheet)) {
        let bytes = this.assets.streamedSheetBytes(a.sheet);
        for (const rel of held) bytes += this.assets.streamedSheetBytes(rel);
        if (held.size + 1 > budget.maxAtlases || bytes > budget.maxBytes) return;
      }
    }
    a.load(this.assets, this.group, c?.zoomScale ?? 1, this.isOnScreen);
  }

  /** playfix r3 N14a: NPCs a quest step has called to a spot (id → standing point); the day schedule leaves them there */
  private pins = new Map<string, P>();

  get pinned(): ReadonlyMap<string, P> {
    return this.pins;
  }

  /** call an NPC to a spot for a quest step: a standable point as near `at` as possible; seen → fades over, unseen → just there */
  pin(id: string, at: P): P | null {
    const a = this.actors.find((x) => x.def.id === id);
    if (!a) return null;
    // a standable spot beside it (within 2 m), else the nearest safe one
    let spot: P | null = null;
    for (const [dx, dz] of [[1.4, 0.8], [-1.4, 0.8], [0, 1.8], [0, -1.8], [1.8, 0], [-1.8, 0]]) {
      const x = at.x + dx;
      const z = at.z + dz;
      if (canStand(x, z, NPC_RADIUS) && !hitsSolid(x, z, NPC_RADIUS + 0.25)) { spot = { x, z }; break; }
    }
    spot ??= findSafeStand(at.x, at.z, NPC_RADIUS);
    this.pins.set(id, spot);
    a.setRoute([spot]);
    a.homeX = spot.x;
    a.homeZ = spot.z;
    a.wait = 0;
    this.moveToPost(a, spot, false);
    return spot;
  }

  /** the step is over: the NPC goes back to its normal post */
  unpin(id: string, period: Period, season: Season): void {
    if (!this.pins.delete(id)) return;
    this.applySchedule(period, season, false, id);
  }

  /** `snap`: world set-up / load, everyone is placed at the post at once (no walking, no fade); `only`: just that NPC */
  applySchedule(period: Period, season: Season, snap = false, only?: string): void {
    const claimed: P[] = only ? this.actors.filter((a) => a.def.id !== only).map((a) => ({ x: a.homeX, z: a.homeZ })) : [];
    for (const a of this.actors) {
      if (only && a.def.id !== only) continue;
      if (this.pins.has(a.def.id)) continue;
      const rule =
        a.def.schedule.find((s) => match(s.seasons, season) && match(s.times, period)) ??
        a.def.schedule[a.def.schedule.length - 1];
      let wps = rule?.waypoints ?? [a.def.home];
      // 4.3: the geologist and the cultural worker hold one post per period (dawn, day, dusk, night = waypoint 0, 1, 2 ...)
      if (isPeriodMover(a.def) && wps.length > 1) wps = [wps[PERIOD_ORDER.indexOf(period) % wps.length]];
      const pts = wps.map((id) => {
        // defensive: a missing waypoint *and* home falls back to where the actor stands now
        // 0.1.4: a landmark id works as a waypoint too (the geologist's rocks)
        const p = this.places[id] ?? LANDMARKS.find((l) => l.id === id) ?? this.places[a.def.home] ?? { x: a.x, z: a.z };
        const jitter = a.def.kind === 'clinic' ? 0.2 : 1.2;
        let x = p.x;
        let z = p.z;
        // stand in front of the clinic door (south of the building) — must stay walkable, not inside the house
        if (id === 'clinic') { x = p.x + 0.2; z = p.z + 2.8; }
        else if (a.def.kind === 'elder') { x = p.x - 1.4; z = p.z + 2.6; }
        else {
          x = p.x + (Math.random() - 0.5) * jitter;
          z = p.z + (Math.random() - 0.5) * jitter;
        }
        let safe = findSafeStand(x, z, NPC_RADIUS);
        if (!canStand(safe.x, safe.z, NPC_RADIUS) || hitsSolid(safe.x, safe.z, NPC_RADIUS + 0.25)) {
          safe = findSafeStand(p.x, p.z, NPC_RADIUS);
        }
        return safe;
      });
      // 0.1.5 fix: background wanderers keep to a small area around their first spot. Spots far apart made
      // them walk one way along the road for a long time and slide along road edges / house walls.
      const span = a.def.id === 'geologist' ? ROUTE_SPAN_WIDE : ROUTE_SPAN;
      const p0 = pts[0];
      for (let i = 1; i < pts.length; i++) {
        if (p0 && Math.hypot(pts[i].x - p0.x, pts[i].z - p0.z) > span) pts[i] = roamNear(p0.x, p0.z, span * 0.45);
      }
      // 0.6 / 0.7: first stops do not overlap; every other stop must be walkable from the first (auto-corrected)
      if (pts[0]) {
        pts[0] = separateSpawn(pts[0], claimed, SPAWN_SEP, NPC_RADIUS);
      }
      const fixed = fixRoute(pts, NPC_RADIUS);
      pts.splice(0, pts.length, ...fixed);
      // 4.5 last: no passer-by stop stays inside a key NPC's exclusion (after separate/fixRoute, so they cannot undo it)
      if (a.keepOut) for (let i = 0; i < pts.length; i++) pts[i] = clearOfKeys(pts[i], a.keepOut, a);
      // the gazebos stay free (the host elder's night-story seat is the one exception)
      if (!/^(elder|weaver_elder)/.test(a.def.kind ?? '')) for (let i = 0; i < pts.length; i++) pts[i] = clearOfGazebo(pts[i], i === 0 ? claimed : []);
      if (pts[0]) claimed.push(pts[0]);
      // 4.1 / 4.2: leashed NPCs keep to the work point (staff: only the post itself)
      a.leash = leashOf(a.def);
      if (a.leash === 0) pts.splice(1);
      else if (Number.isFinite(a.leash) && pts[0]) {
        for (let i = 1; i < pts.length; i++) {
          if (Math.hypot(pts[i].x - pts[0].x, pts[i].z - pts[0].z) > a.leash) pts[i] = roamWithin(pts[0].x, pts[0].z, a.leash);
        }
      }
      a.setRoute(pts);
      if (pts[0]) { a.homeX = pts[0].x; a.homeZ = pts[0].z; }
      a.wait = idlePause(a.def.kind) * Math.random();
      // 4.4: how the NPC gets to its new post depends on who can see it (also gates the old start-snap)
      const start = pts[0];
      if (start && a.pace !== 'escort') this.moveToPost(a, start, snap || !this.scheduled);
    }
    // 4.5 second pass: key NPCs listed after a passer-by only have their new posts now
    for (const a of this.actors) {
      const keys = a.keepOut;
      if (!keys) continue;
      let changed = false;
      const wps = a.waypoints.map((p) => {
        const q = clearOfKeys(p, keys, a);
        if (q !== p) changed = true;
        return q;
      });
      if (changed && wps[0]) {
        a.setRoute(wps);
        a.homeX = wps[0].x;
        a.homeZ = wps[0].z;
      }
      const k = nearestKey(keys, a.x, a.z);
      if (k && k.d < KEY_NPC_EXCLUSION && !a.fading && !(this.isOnScreen && this.isOnScreen(a.x, a.z))) {
        const free = clearOfKeys({ x: a.x, z: a.z }, keys, a);
        a.x = free.x;
        a.z = free.z;
        a.sync();
      }
    }
    this.scheduled = true;
  }

  /** false until the first applySchedule (world set-up: everybody is placed, nobody is watching) */
  private scheduled = false;

  /**
   * 4.4 period change. Off screen (or at set-up): snap to the new post. On screen and near: walk there. On screen and
   * far: fade out where it stands, fade in at the post. An NPC never pops or teleports in view.
   */
  private moveToPost(a: NpcActor, post: P, setup: boolean): void {
    const dist = Math.hypot(a.x - post.x, a.z - post.z);
    const blocked = !canStand(a.x, a.z, NPC_RADIUS);
    if (dist < 0.6 && !blocked) return;
    if (!setup) this.preload(a, post);
    const seen = !setup && !!this.isOnScreen && (this.isOnScreen(a.x, a.z) || this.isOnScreen(post.x, post.z));
    if (!seen) {
      a.x = post.x;
      a.z = post.z;
      a.wait = 0;
      a.sync();
      return;
    }
    if (dist <= NEAR_WALK && !blocked) {
      a.wait = 0;
      return;
    }
    a.startFade(post);
  }

  /** 2.3: while the player is near the tracked person, the others within `radius` of them dim to `dim` (null = all normal) */
  setFocus(focus: { x: number; z: number; id: string } | null, radius = 7, dim = 0.6): void {
    for (const a of this.actors) {
      a.dimTarget = focus && a.def.id !== focus.id && Math.hypot(a.x - focus.x, a.z - focus.z) < radius ? dim : 1;
    }
  }

  /** 4.3: ids of the NPCs the player is tracking now; period movers among them stop walking until untracked */
  setTracked(ids: Iterable<string>): void {
    const set = new Set(ids);
    for (const a of this.actors) a.held = isPeriodMover(a.def) && set.has(a.def.id);
  }

  /** set by Game: is this ground point inside the camera view? Stuck NPCs only snap when it says no (0.5) */
  isOnScreen: ((x: number, z: number) => boolean) | null = null;

  /** After everyone has moved, snap off-screen passers-by still inside a key NPC's radius (a key can walk up after the passer-by has already stepped). */
  private enforcePasserbyKeepOut(): void {
    for (const a of this.actors) {
      if (!a.keepOut) continue;
      if (this.isOnScreen && this.isOnScreen(a.x, a.z)) continue;
      const k = nearestKey(a.keepOut, a.x, a.z);
      if (!k || k.d >= KEY_NPC_EXCLUSION) continue;
      const free = clearOfKeys({ x: a.x, z: a.z }, a.keepOut, a, true);
      a.x = free.x;
      a.z = free.z;
      a.sync();
    }
  }

  private lastFadeAt = 0;
  update(dt: number, camera: THREE.Camera, follow?: { x: number; z: number } | null, realTime = false): void {
    // visual fades follow wall-clock time: at low frame rates the clamped simulation dt left NPCs see-through for seconds
    let fadeDt = dt;
    if (realTime) {
      const now = performance.now();
      if (this.lastFadeAt && dt > 0) fadeDt = Math.max(dt, (now - this.lastFadeAt) / 1000);
      this.lastFadeAt = now;
    }
    for (const a of this.actors) a.update(dt, camera, a.pace === 'escort' ? follow : null, this.isOnScreen, fadeDt);
    this.enforcePasserbyKeepOut();
  }

  /** Advance movement only (tests / audit), no billboards required. */
  tickMoves(dt: number, follow?: { x: number; z: number } | null): void {
    for (const a of this.actors) a.tickMove(dt, a.pace === 'escort' ? follow : null, this.isOnScreen);
    this.enforcePasserbyKeepOut();
  }

  byId(id: string): NpcActor | undefined {
    return this.actors.find((a) => a.def.id === id);
  }

  /** park an NPC at a spot (used by the screenshot/demo API and scripted scenes) */
  place(id: string, x: number, z: number, yaw = 0): void {
    const a = this.byId(id);
    if (!a) return;
    const safe = findSafeStand(x, z, NPC_RADIUS);
    a.x = safe.x;
    a.z = safe.z;
    a.yaw = yaw;
    a.setRoute([{ x: safe.x, z: safe.z }]);
    a.wait = 9999;
  }

  /** every interactable NPC within r (unsorted); the interact priority scorer picks among them */
  within(x: number, z: number, r = 2.2): NpcActor[] {
    return this.actors.filter((a) => a.interactId && Math.hypot(a.x - x, a.z - z) < r);
  }

  nearest(x: number, z: number, r = 2.2): NpcActor | null {
    let best: NpcActor | null = null;
    let bd = r;
    for (const a of this.actors) {
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < bd && a.interactId) {
        bd = d;
        best = a;
      }
    }
    return best;
  }
}

function match(list: string[], value: string): boolean {
  return list.includes('*') || list.includes(value);
}
