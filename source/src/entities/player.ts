import { outfitBaseSheet } from '../systems/outfits';
import * as THREE from 'three';
import { PLAYER_OUTFITS, type Assets, type PlayerOutfit } from '../core/assets';
import { partyBlank } from '../core/partyStream';
import type { Input } from '../core/input';
import { distToRing, roadNear, WATER_LEVEL } from '../world/height';
import {
  canStand,
  ensureStanding,
  findSafeStand,
  findWaterNear,
  paddleMove,
  slideMove,
  PLAYER_RADIUS,
  onRoadOrPath,
  onNarrowGround,
  slopeSpeedFactor,
} from '../world/collision';
import { BlobShadow, CHAR_WORLD_H, makeCharacter, SpriteBillboard } from './billboard';

export const WALK_SPEED = 6.2;
export const SCOOTER_ROAD_SPEED = 15.4;
export const SCOOTER_OPEN_SPEED = 9.6;
export const SCOOTER_NARROW_SPEED = 4.4;
export const PADDLE_SPEED = 3.6;

/** How the player gets around: on foot, on the rented scooter, or paddling a tatala. */
export type PlayerMode = 'walk' | 'scooter' | 'canoe';

/** canoe sheet: waterline on frame row 88 of 96 → sink the frame so that row sits on the sea surface */
const CANOE_SINK = -((96 - 88.5) / 96) * CHAR_WORLD_H;

export class Player {
  /** walking sheet (64x96 frames) */
  sprite: SpriteBillboard;
  /** scooter riding sheet (96x96 frames, scooter drawn in) */
  rideSprite: SpriteBillboard;
  /** tatala paddling sheet (128x96 frames, paddle animation) */
  canoeSprite: SpriteBillboard;
  shadow: BlobShadow;
  group = new THREE.Group();
  x = 0;
  z = 0;
  yaw = 0;
  mode: PlayerMode = 'walk';
  /** distance actually moved by walking, riding or paddling; excludes teleports and loading */
  travel = 0;
  /** WD-66: current ground speed (m/s) after acceleration / deceleration */
  private vel = 0;
  /** WD-66: direction the body actually travels (turns smoothly toward the input) */
  private travelYaw = 0;
  private headingX = 0;
  private headingZ = 1;
  private movingNow = false;
  /** accumulated automatic camera rotation: a held stick keeps its world direction while the camera swings behind */
  autoCameraOffset = 0;
  private moveBasis: { yaw: number; raw: number; auto: number; angle: number } | null = null;

  /** WD-66 camera follow: is the player really moving, and along which world heading */
  get motion(): { moving: boolean; hx: number; hz: number; speed: number } {
    return { moving: this.movingNow, hx: this.headingX, hz: this.headingZ, speed: this.vel };
  }
  outfit: PlayerOutfit = 'player';
  private bobT = 0;
  /** last dry-land spot (where the player steps back ashore after paddling) */
  private shore = { x: 0, z: 0 };
  /** 0.1.6 tap-to-walk: waypoints to follow while the stick is idle (any stick / key input cancels) */
  autoPath: { x: number; z: number }[] | null = null;
  private autoI = 0;
  private autoCheck = { t: 0, x: 0, z: 0 };
  /** set for one read when the last waypoint is reached / when the walk was cut short */
  autoResult: 'arrived' | 'cancelled' | 'stuck' | null = null;
  /** 0.1.6: on the scooter, steer along the road while the stick points roughly along it */
  roadFollow = true;

  startAuto(path: { x: number; z: number }[]): void {
    this.autoPath = path.length ? path : null;
    this.autoI = 0;
    this.autoResult = null;
    this.autoCheck = { t: 0, x: this.x, z: this.z };
  }

  stopAuto(why: 'cancelled' | 'stuck' | null = 'cancelled'): void {
    if (!this.autoPath) return;
    this.autoPath = null;
    this.autoResult = why;
  }

  /** stick direction (world) → the road's direction when it points within ~40° of it, pulled back toward the centre */
  private followRoad(mx: number, mz: number): { mx: number; mz: number } {
    const r = roadNear(this.x, this.z, 2.6);
    if (!r) return { mx, mz };
    let { tx, tz } = r;
    let off = r.off;
    const dot = mx * tx + mz * tz;
    if (dot < 0) { tx = -tx; tz = -tz; off = -off; }
    if (Math.abs(dot) < 0.76) return { mx, mz }; // pushing across the road: the rider turns off it
    // left normal of the travel direction is (-tz, tx); steer against the sideways offset (gently)
    const pull = Math.max(-0.35, Math.min(0.35, off * 0.22));
    const nx = tx * 0.92 + mx * 0.08 + tz * pull;
    const nz = tz * 0.92 + mz * 0.08 - tx * pull;
    const L = Math.hypot(nx, nz) || 1;
    return { mx: nx / L, mz: nz / L };
  }

  private streamAssets: Assets | null = null;

  constructor(assets: Assets) {
    this.streamAssets = assets.partyStream ? assets : null;
    this.sprite = makeCharacter(assets, 'player');
    this.rideSprite = new SpriteBillboard(assets.partyStream ? partyBlank('ride') : assets.sheetClone('characters/ride_player_sheet.png'), { cols: 4, rows: 4, worldH: CHAR_WORLD_H, kind: 'ride' });
    this.canoeSprite = new SpriteBillboard(assets.partyStream ? partyBlank('canoe') : assets.sheetClone('characters/canoe_player_sheet.png'), { cols: 4, rows: 4, worldH: CHAR_WORLD_H, kind: 'canoe' });
    this.rideSprite.mesh.visible = false;
    this.canoeSprite.mesh.visible = false;
    this.shadow = new BlobShadow(0.45, 0.3);
    this.group.add(this.sprite.mesh, this.rideSprite.mesh, this.canoeSprite.mesh, this.shadow.mesh);
    if (assets.partyStream) {
      this.rideSprite.streamBlank(partyBlank('ride'));
      this.canoeSprite.streamBlank(partyBlank('canoe'));
      assets.partyStream.attachPlayer(this);
    }
  }

  /** back-compat alias used by the UI / tests */
  get scooter(): boolean {
    return this.mode === 'scooter';
  }

  /** the billboard currently shown */
  get active(): SpriteBillboard {
    return this.mode === 'scooter' ? this.rideSprite : this.mode === 'canoe' ? this.canoeSprite : this.sprite;
  }

  /** 0.1.4: a plain modern canoe instead of the tatala (族女 / 旅人; only Tao men paddle a tatala) */
  canoeModern = false;

  /** the canoe sheet for an outfit: `canoe_modern_<kind>` when on a modern canoe, else the tatala `canoe_<kind>` */
  private canoeSheet(assets: Assets, kind: string, rideKind: string): string {
    const pre = this.canoeModern ? 'canoe_modern_' : 'canoe_';
    return `characters/${assets.textures.has(`characters/${pre}${kind}_sheet.png`) ? `${pre}${kind}` : `${pre}${rideKind}`}_sheet.png`;
  }

  /** switch the hull (load `canoe_modern_*` first: Assets.acquire); keeps the tatala when the sheet is missing */
  setCanoeHull(assets: Assets, modern: boolean): void {
    this.canoeModern = modern;
    if (assets.partyStream) { assets.partyStream.request(); return; }
    const kind = this.outfit;
    const rideKind = assets.textures.has(`characters/ride_${kind}_sheet.png`) ? kind : outfitBaseSheet(kind);
    const rel = this.canoeSheet(assets, kind, rideKind);
    if (assets.textures.has(rel)) this.canoeSprite.swapSheet(assets.sheetClone(rel));
  }

  /** origin x gender → outfit; swaps all three sheets so every pose matches */
  setOutfit(assets: Assets, kind: string): void {
    if (kind === this.outfit) return;
    if (assets.partyStream) {
      this.outfit = kind as PlayerOutfit;
      assets.partyStream.request();
      return;
    }
    this.outfit = kind as PlayerOutfit;
    this.sprite.swapSheet(assets.sheetClone(`characters/${kind}_sheet.png`));
    // outfit variants (`player_trad`, `player_visitor_acc`) ride / paddle with their own sheets when drawn, else the base outfit's
    const rideKind = assets.textures.has(`characters/ride_${kind}_sheet.png`) ? kind : outfitBaseSheet(kind);
    if ((PLAYER_OUTFITS as readonly string[]).includes(rideKind) || assets.textures.has(`characters/ride_${rideKind}_sheet.png`)) {
      this.rideSprite.swapSheet(assets.sheetClone(`characters/ride_${rideKind}_sheet.png`));
      const rel = this.canoeSheet(assets, kind, rideKind);
      if (assets.textures.has(rel)) this.canoeSprite.swapSheet(assets.sheetClone(rel));
    }
  }

  private setMode(mode: PlayerMode): void {
    this.vel = 0;
    this.mode = mode;
    this.streamAssets?.partyStream?.request();
    this.sprite.mesh.visible = mode === 'walk';
    this.rideSprite.mesh.visible = mode === 'scooter';
    this.canoeSprite.mesh.visible = mode === 'canoe';
    this.shadow.mesh.visible = mode !== 'canoe';
    this.shadow.mesh.scale.set(mode === 'scooter' ? 0.8 : 0.45, mode === 'scooter' ? 0.42 : 0.3, 1);
    for (const s of [this.sprite, this.rideSprite, this.canoeSprite]) s.facing = this.yaw;
    this.sync(true);
  }

  setScooter(on: boolean): void {
    if (this.mode === 'canoe') return;
    this.setMode(on ? 'scooter' : 'walk');
  }

  /**
   * Board / leave a tatala. Boarding launches from the nearest water (null when none is close);
   * leaving steps back onto the nearest dry land. Ready for the tatala quest line.
   */
  setCanoe(on: boolean, at?: { x: number; z: number }): boolean {
    if (on) {
      const from = at ?? { x: this.x, z: this.z };
      const w = findWaterNear(from.x, from.z);
      if (!w) return false;
      if (this.mode !== 'canoe') this.shore = { x: this.x, z: this.z };
      this.x = w.x;
      this.z = w.z;
      this.setMode('canoe');
      return true;
    }
    if (this.mode !== 'canoe') return true;
    const land = findSafeStand(this.x, this.z, PLAYER_RADIUS);
    const far = Math.hypot(land.x - this.x, land.z - this.z) > 30;
    const p = far ? findSafeStand(this.shore.x, this.shore.z, PLAYER_RADIUS) : land;
    this.x = p.x;
    this.z = p.z;
    this.setMode('walk');
    return true;
  }

  spawn(x: number, z: number): void {
    this.vel = 0;
    if (this.mode === 'canoe') {
      this.setMode('walk');
    }
    const safe = findSafeStand(x, z, PLAYER_RADIUS);
    this.x = safe.x;
    this.z = safe.z;
    this.sync();
  }

  private synced = { x: NaN, z: NaN, yaw: NaN, mode: 'walk' as PlayerMode };

  private sync(force = true): void {
    const s = this.synced;
    if (!force && this.mode !== 'canoe' && s.x === this.x && s.z === this.z && s.yaw === this.yaw && s.mode === this.mode) return;
    s.x = this.x;
    s.z = this.z;
    s.yaw = this.yaw;
    s.mode = this.mode;
    const spr = this.active;
    if (this.mode === 'canoe') {
      const bob = Math.sin(this.bobT * 2.1) * 0.035;
      spr.setPosition(this.x, this.z, CANOE_SINK + bob, WATER_LEVEL);
    } else {
      const ground = spr.setPosition(this.x, this.z);
      this.shadow.follow(this.x, this.z, ground);
    }
    spr.facing = this.yaw;
  }

  /**
   * Camera-relative movement: stick/key UP walks away from the camera along
   * the ground (into the screen), DOWN walks toward the camera, LEFT/RIGHT
   * follow screen axes. Rotating the camera therefore rotates the walk basis.
   */
  private planarFromInput(input: Input, camera: THREE.Camera): { mx: number; mz: number } {
    const rawYaw = Math.atan2(camera.position.x - this.x, camera.position.z - this.z);
    let camYaw = rawYaw;
    if (Math.hypot(input.moveX, input.moveZ) > 0.15) {
      const angle = Math.atan2(input.moveX, input.moveZ);
      const b = this.moveBasis;
      if (!b) this.moveBasis = { yaw: rawYaw, raw: rawYaw, auto: this.autoCameraOffset, angle };
      else {
        const change = rawYaw - b.raw - (this.autoCameraOffset - b.auto);
        b.yaw += Math.atan2(Math.sin(change), Math.cos(change)); // manual camera turns still steer
        b.raw = rawYaw;
        b.auto = this.autoCameraOffset;
        const turn = angle - b.angle;
        const da = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
        // when the player changes the stick direction, bring the controls back in line with the current view
        if (da > 0.02) {
          const diff = rawYaw - b.yaw;
          b.yaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-da * 3));
          b.angle = angle;
        }
        camYaw = b.yaw;
      }
    } else this.moveBasis = null;
    // Horizontal look (toward the focus, away from the camera position).
    const fwdX = -Math.sin(camYaw);
    const fwdZ = -Math.cos(camYaw);
    const rightX = Math.cos(camYaw);
    const rightZ = -Math.sin(camYaw);
    // input.moveZ: -1 = W / stick-up, +1 = S / stick-down
    // input.moveX: +1 = D / stick-right
    let ix = input.moveX;
    let iz = input.moveZ;
    // WD-66: no 45° snap any more: the stick / keys give a stepless direction; only the sprite picks the nearest of its 8 / 4 rows
    return {
      mx: fwdX * -iz + rightX * ix,
      mz: fwdZ * -iz + rightZ * ix,
    };
  }

  currentSpeed(): number {
    if (this.mode === 'canoe') return PADDLE_SPEED;
    // map 1.5: slope slows walking and riding (slopeSpeedFactor: 1.0 flat -> 0.35 at 45 degrees; roads and trails only mildly)
    const k = slopeSpeedFactor(this.x, this.z);
    if (this.mode === 'walk') return WALK_SPEED * k;
    if (onNarrowGround(this.x, this.z)) return SCOOTER_NARROW_SPEED * k;
    if (onRoadOrPath(this.x, this.z) || distToRing(this.x, this.z) < 2.1) return SCOOTER_ROAD_SPEED * k;
    return SCOOTER_OPEN_SPEED * k;
  }

  update(dt: number, input: Input, camera: THREE.Camera, blocked: boolean): void {
    const canoe = this.mode === 'canoe';
    this.bobT += dt;
    // If something pushed us into water / a wall, immediately step back onto land.
    if (!canoe && !canStand(this.x, this.z, PLAYER_RADIUS)) {
      const safe = ensureStanding(this.x, this.z, PLAYER_RADIUS);
      this.x = safe.x;
      this.z = safe.z;
    }
    let mx = 0;
    let mz = 0;
    if (!blocked) {
      const v = this.planarFromInput(input, camera);
      mx = v.mx;
      mz = v.mz;
    } else {
      this.vel = 0;
      this.movingNow = false;
      this.moveBasis = null;
    }
    const stick = Math.hypot(mx, mz) > 0.15;
    if (stick && this.autoPath) this.stopAuto('cancelled');
    if (stick && this.mode === 'scooter' && this.roadFollow) {
      const L = Math.hypot(mx, mz);
      const f = this.followRoad(mx / L, mz / L);
      mx = f.mx * L;
      mz = f.mz * L;
    }
    if (!stick && !blocked && this.autoPath && !canoe) {
      // tap-to-walk: head for the next waypoint
      let p = this.autoPath[this.autoI];
      while (p && Math.hypot(p.x - this.x, p.z - this.z) < 0.3) p = this.autoPath[++this.autoI];
      if (!p) {
        this.autoPath = null;
        this.autoResult = 'arrived';
      } else {
        const dx = p.x - this.x;
        const dz = p.z - this.z;
        const L = Math.hypot(dx, dz) || 1;
        // slow down onto the last point instead of overshooting it
        const last = this.autoI === this.autoPath.length - 1;
        const k = last ? Math.min(1, Math.max(0.35, L / (this.currentSpeed() * dt * 2))) : 1;
        mx = (dx / L) * k;
        mz = (dz / L) * k;
        // no progress for a second (someone in the way): give up
        this.autoCheck.t += dt;
        if (this.autoCheck.t > 1) {
          if (Math.hypot(this.x - this.autoCheck.x, this.z - this.autoCheck.z) < 0.25) this.stopAuto('stuck');
          this.autoCheck = { t: 0, x: this.x, z: this.z };
        }
      }
    }
    const len = Math.hypot(mx, mz);
    const spr = this.active;
    const wants = len > 0.15 || (!!this.autoPath && len > 0.01);
    spr.walking = wants;
    if (wants) {
      mx /= len;
      mz /= len;
    }
    if (canoe) {
      // WD-66: both hulls (tatala and modern canoe) paddle with short acceleration and deceleration.
      // A boat glides a little longer and turns more slowly than the scooter.
      if (wants) {
        const wantYaw = Math.atan2(mx, mz);
        if (this.vel < 0.05) this.travelYaw = this.yaw; // turn away from the heading the boat already has
        let d = wantYaw - this.travelYaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        const maxTurn = 3.4 * dt;
        this.travelYaw += Math.max(-maxTurn, Math.min(maxTurn, d));
        d = wantYaw - this.travelYaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        // slow down through a sharp turn instead of sliding sideways along the old heading
        const align = 0.35 + 0.65 * Math.max(0, Math.cos(d));
        const target = this.currentSpeed() * (this.autoPath ? Math.min(1, len) : 1) * align;
        const rate = 2.8;
        this.vel += (target - this.vel) * (1 - Math.exp(-dt * rate * (target < this.vel ? 1.6 : 1)));
      } else {
        this.vel *= Math.exp(-dt * 3.6);
        if (this.vel < 0.04) this.vel = 0;
      }
      if (this.vel > 0) {
        this.headingX = Math.sin(this.travelYaw);
        this.headingZ = Math.cos(this.travelYaw);
        const step = this.vel * dt;
        const bx = this.x;
        const bz = this.z;
        const next = paddleMove(this.x, this.z, this.headingX * step, this.headingZ * step);
        this.travel += Math.hypot(next.x - this.x, next.z - this.z);
        this.x = next.x;
        this.z = next.z;
        const moved = Math.hypot(this.x - bx, this.z - bz);
        if (moved < step * 0.25) this.vel *= 0.5;
        this.yaw = this.travelYaw; // already limited to a smooth turning rate
      }
      this.headingX = Math.sin(this.yaw);
      this.headingZ = Math.cos(this.yaw);
      this.movingNow = this.vel > 0.3;
    } else {
      // WD-66: short acceleration / deceleration, and the travel direction turns at a limited rate instead of jumping
      const scooter = this.mode === 'scooter';
      const top = this.currentSpeed();
      if (wants) {
        const wantYaw = Math.atan2(mx, mz);
        if (this.vel < 0.05) this.travelYaw = wantYaw;
        else {
          let d = wantYaw - this.travelYaw;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          const maxTurn = (scooter ? 5.5 : 14) * dt;
          this.travelYaw += Math.max(-maxTurn, Math.min(maxTurn, d));
        }
        const target = top * (this.autoPath ? Math.min(1, len) : 1);
        const rate = scooter ? 2.4 : 6.5; // 1/s: ~0.35 s to reach scooter speed, ~0.15 s on foot
        this.vel += (target - this.vel) * (1 - Math.exp(-dt * rate * (target < this.vel ? 1.6 : 1)));
        this.headingX = Math.sin(this.travelYaw);
        this.headingZ = Math.cos(this.travelYaw);
      } else {
        const rate = scooter ? 5 : 11; // coast to a stop in ~0.2 s (scooter ~0.45 s)
        this.vel *= Math.exp(-dt * rate);
        if (this.vel < 0.04) this.vel = 0;
      }
      if (this.vel > 0) {
        const step = this.vel * dt;
        const bx = this.x;
        const bz = this.z;
        const next = slideMove(this.x, this.z, this.headingX * step, this.headingZ * step, PLAYER_RADIUS);
        this.travel += Math.hypot(next.x - this.x, next.z - this.z);
        this.x = next.x;
        this.z = next.z;
        // pressed against a wall: don't keep a stored speed that would burst out when the stick turns away
        const moved = Math.hypot(this.x - bx, this.z - bz);
        if (moved < step * 0.25) this.vel *= 0.5;
        if (wants || moved > 1e-4) {
          // the sprite turns toward the travel direction, quickly on foot, a little slower on the scooter
          let d = this.travelYaw - this.yaw;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          const k = 1 - Math.exp(-dt * (scooter ? 12 : 22));
          this.yaw += d * k;
        }
      }
      this.movingNow = this.vel > 0.3;
    }
    // standing still: sprite / shadow are already where they belong (the canoe keeps bobbing)
    this.sync(false);
    spr.updateBillboard(camera, dt, true);
  }
}
