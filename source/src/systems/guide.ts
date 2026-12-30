import type { Game } from '../core/game';
import type { QuestStep } from '../quests/types';
import { Recipes } from './recipes';
import { trackedNpcIds, FISH_ITEM } from './interact';
import { guideRoute, pointAlong } from './roadRoute';
import { walkAim } from './walkRoute';
import { getTrailMode, TrailAuto } from './trailMode';

/** beyond this distance (m) the edge arrow follows the road route and is always shown (2.1) */
export const FAR_GUIDE = 24;
/** how far along the route (m) the edge arrow aims */
const ROUTE_LOOKAHEAD = 14;

/**
 * 5.6 waiting flag: set by guidePoint when the tracked quest is closed by its time / season / tide window, so the
 * guide shows nothing instead of pointing at a target that cannot be done now. `why` is the zh-TW reason from
 * windowOk. The HUD (UI agent) can read it with guideWaiting() to show the sun / moon / season icon.
 */
let waiting: { quest: string; why: string } | null = null;
/** the quest the guide arrow is following now (its short name is drawn next to the distance) */
let guideFor: { id: string; name: string; full: string } | null = null;
/** `full`: the whole task name (the travel map writes it out and wraps it; the arrow caption keeps the 9-character short one) */
export function guideQuestName(full = false): string {
  return (full ? guideFor?.full : guideFor?.name) ?? '';
}
/** player-facing task name: the part after 「：」 */
function taskName(zh: string): string {
  return (zh.includes('：') ? zh.slice(zh.indexOf('：') + 1) : zh).trim();
}
/** short player-facing name: the task, at most 9 characters */
function shortName(zh: string): string {
  const t = taskName(zh);
  return t.length > 9 ? `${t.slice(0, 9)}…` : t;
}
export function guideWaiting(): { quest: string; why: string } | null {
  return waiting;
}

/** where the tracked quest goes next: its first open step the controlled member can do (NPC / spot / regroup point) */
export function guidePoint(g: Game): { x: number; z: number } | null {
  const E = g.quests;
  waiting = null;
  guideFor = null;
  const me = g.party.controlled;
  // r6-p1: the arrow follows the one 下一步 quest (the HUD card); a picked side quest does not take it over, but it is
  // what the arrow follows when there is no 下一步 at all
  const side = E.currentSide();
  const q = g.focus().quest ?? (side && E.phase(side) === 'started' ? side : null);
  if (q) guideFor = { id: q.id, name: shortName(q.name.zh), full: taskName(q.name.zh) };
  // party split: the controlled member follows their own errand (their part of a `tasks` step, or the step they can
  // do); the regroup point is only for a member who has nothing left to do apart
  if (E.meet && g.places[E.meet]) {
    const own = splitLeg(g, me, q);
    if (own) return own;
    return { x: g.places[E.meet].x, z: g.places[E.meet].z };
  }
  if (!q) return null;
  // 5.6: a quest gated on time / season / tide (its own window, or its photo spot's) is not pointed at while it is closed
  const win = g.questWindow(q);
  if (!win.ok) {
    waiting = { quest: q.id, why: win.why };
    return null;
  }
  const steps = E.openSteps(q);
  const pick = steps.find(({ st }) => (st.actor ?? q.roles).includes(me)) ?? steps[0];
  if (!pick) return null;
  return stepPoint(g, q, pick.st);
}

/** where a quest's step is (NPC / spot / gather point); used to rank 「現在可以做」 by distance */
export function guideStepPoint(g: Game, q: import('../quests/types').QuestDef, st: QuestStep): { x: number; z: number } | null {
  return stepPoint(g, q, st);
}

function stepPoint(g: Game, q: import('../quests/types').QuestDef, st: QuestStep): { x: number; z: number } | null {
  if (st.kind === 'talk') {
    const a = g.npcs.byId(g.npcFor(st.npc, q));
    return a ? { x: a.x, z: a.z } : null;
  }
  if (st.kind === 'spot' || st.kind === 'photo') return g.spotPos(st);
  if (st.kind === 'auto') return gatherPoint(g, st.until);
  return null;
}

/** where the controlled member's own open errand is while the party is split (null: nothing left for them) */
export function splitLeg(g: Game, me: import('../quests/types').Role, first: import('../quests/types').QuestDef | null): { x: number; z: number } | null {
  const E = g.quests;
  const order = [first, ...E.defs.filter((x) => x !== first && E.active.has(x.id) && x.playable && !x.silent)].filter((x): x is import('../quests/types').QuestDef => !!x);
  for (const q of order) {
    if (!E.active.has(q.id) || !g.questWindow(q).ok) continue;
    const mine = E.openSteps(q).find(({ st }) => (st.actor ?? q.roles).includes(me) && st.kind !== 'auto');
    if (!mine) continue;
    const p = stepPoint(g, q, mine.st);
    if (p) return p;
  }
  return null;
}

/** auto step waiting on items (recipe ingredients): the nearest live gather / observe node that supplies one of them */
function gatherPoint(g: Game, until: QuestStep['until']): { x: number; z: number } | null {
  const want = new Set(Recipes.itemReqs(until).filter((r) => g.inv.count(r.item) < r.min).map((r) => r.item));
  if (!want.size) return null;
  const pl = g.player;
  let best: { x: number; z: number; d: number } | null = null;
  for (const n of g.gatherSpots()) {
    if (!want.has(n.item)) continue;
    const d = Math.hypot(n.x - pl.x, n.z - pl.z) + (n.blocked ? 1000 : 0);
    if (!best || d < best.d) best = { x: n.x, z: n.z, d };
  }
  // r6 I2: flying fish come from the harbour fishing spot, which is a world interactable, not a gather node
  const fish = want.has(FISH_ITEM) ? g.decor.interactables.find((it) => it.kind === 'fish') : null;
  if (fish) {
    const d = Math.hypot(fish.x - pl.x, fish.z - pl.z);
    if (!best || d < best.d) best = { x: fish.x, z: fish.z, d };
  }
  return best ? { x: best.x, z: best.z } : null;
}

/** HUD blocks the guide arrow / pin must not sit under: tracker, chip bar + party, minimap, 選單 / 互動, stick, journal buttons */
const AVOID_SEL = ['#quest-tracker', '#clock-wrap', '.party-bar', '#minimap', '#cam-btns', '#vpad', '.hud-right'];
let avoidRects: DOMRect[] = [];

/** keep the guide arrow (and its distance line) clear of every HUD block: pushed out through the nearest free edge */
export function guideClear(g: Game, x: number, y: number): { x: number; y: number } {
  const now = performance.now();
  if (now - g.guideAvoidAt > 500) {
    g.guideAvoidAt = now;
    avoidRects = [];
    for (const sel of AVOID_SEL) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el || el.hidden || getComputedStyle(el).display === 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) avoidRects.push(r);
    }
  }
  const w = g.renderer.domElement.clientWidth;
  const h = g.renderer.domElement.clientHeight;
  const pad = 30;
  let px = x, py = y;
  // a few passes: moving out of one block can land in the next
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const r of avoidRects) {
      if (px > r.left - pad && px < r.right + pad && py > r.top - pad && py < r.bottom + pad + 12) {
        const opts = [
          { x: px, y: r.bottom + pad + 12, d: Math.abs(py - (r.bottom + pad + 12)) },
          { x: px, y: r.top - pad, d: Math.abs(py - (r.top - pad)) },
          { x: r.right + pad, y: py, d: Math.abs(px - (r.right + pad)) },
          { x: r.left - pad, y: py, d: Math.abs(px - (r.left - pad)) },
        ].filter((o) => o.x > 20 && o.x < w - 20 && o.y > 20 && o.y < h - 20);
        if (opts.length) {
          opts.sort((a, b) => a.d - b.d);
          px = opts[0].x; py = opts[0].y;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  return { x: px, y: py };
}

/** mid guidance band (m): the footprint trail shows from NEAR_GUIDE (2.3 takes over inside it) up to FAR_GUIDE */
export const NEAR_GUIDE = 8;
/** how far ahead of the player the trail reaches (m); the pool caps it at FOOT_POOL prints anyway */
const TRAIL_REACH = 12;
let trailAt = 0;

const trailAuto = new TrailAuto();
let trailKey = '';

/**
 * 2.2 / 2.4: footprint trail toward the tracked target, from NEAR_GUIDE out (closer, the bouncing arrow does it; the
 * distance label is on the arrow already). Setting: 'on' always, 'off' never, 'auto' (default) after the player stood
 * still, took a wrong turn or is blocked. The edge arrow is separate and always on.
 */
function driveTrail(g: Game, t: { x: number; z: number } | null, dist: number, frameDt: number): void {
  const now = performance.now();
  const dt = frameDt > 0 ? Math.min(0.25, frameDt) : Math.min(0.1, Math.max(0, (now - trailAt) / 1000));
  trailAt = now;
  const mode = getTrailMode();
  const pl = g.player;
  // default is off (trailMode.ts): the on-screen arrow is the one direction cue
  const eligible = !!t && dist >= NEAR_GUIDE && mode !== 'off';
  let show = false;
  if (t && eligible) {
    // the cached route may start a few metres behind the player: restart it at the player
    const road = guideRoute(pl, t);
    const rl = road ? road[road.length - 1] : null;
    const route = road && rl && Math.hypot(rl.x - t.x, rl.z - t.z) < 14 ? road : null;
    const walked = route ? null : walkAim(pl, t, 6, performance.now());
    const path = walked?.path ?? [{ x: pl.x, z: pl.z }, ...(route ? route.slice(1) : [t])];
    const key = `${Math.round(t.x / 2)},${Math.round(t.z / 2)}`;
    if (key !== trailKey) { trailKey = key; trailAuto.reset(); }
    const ahead = pointAlong(path, 6);
    const why = trailAuto.update(dt, pl.x, pl.z, !!pl.active.walking, { x: ahead.x - pl.x, z: ahead.z - pl.z });
    show = mode === 'on' || why !== '';
    if (show) g.footprints.plan(path, TRAIL_REACH);
  } else {
    trailAuto.reset();
  }
  g.footprints.update(dt, show);
}

/** closer than this (m) the target is in talking range and the arrow goes away */
const ARRIVED = 2.4;
/** others within this many metres of the tracked person dim while the player is near (2.3) */
const FOCUS_CROWD_R = 7;
const FOCUS_DIM = 0.6;
const NAME_POP_MS = 2500;
let trackedIds: string[] = [];
let focusId: string | null = null;
let namePopUntil = 0;

/**
 * 2.3 near guidance (same target logic as 0.4: rank-0 tracked people): within NEAR_GUIDE of the tracked person the
 * other NPCs around them fade to 60 % and the name pops briefly. Returns the name to show (or '').
 */
function driveFocus(g: Game, t: { x: number; z: number } | null, dist: number): { name: string } {
  let id: string | null = null;
  if (t && dist < NEAR_GUIDE) {
    for (const tid of trackedIds) {
      const a = g.npcs.byId(tid);
      if (a && Math.hypot(a.x - t.x, a.z - t.z) < 1.5) { id = tid; break; }
    }
  }
  if (id !== focusId) {
    focusId = id;
    if (id) namePopUntil = performance.now() + NAME_POP_MS;
    const a = id ? g.npcs.byId(id) : null;
    g.npcs.setFocus(a ? { x: a.x, z: a.z, id: a.def.id } : null, FOCUS_CROWD_R, FOCUS_DIM);
  } else if (id) {
    // the tracked person may walk: keep the crowd around them current
    const a = g.npcs.byId(id);
    if (a) g.npcs.setFocus({ x: a.x, z: a.z, id }, FOCUS_CROWD_R, FOCUS_DIM);
  }
  const a = id ? g.npcs.byId(id) : null;
  return { name: a && performance.now() < namePopUntil ? a.def.name.zh : '' };
}

/** per frame: pick the tracked target (refreshed twice a second) and place the on-screen / edge guide arrow */
/** true when the interaction prompt is for the tracked target itself (not an unrelated passer-by or item) */
function promptIsTarget(g: Game, t: { x: number; z: number }): boolean {
  const near = g.shownTarget();
  if (!near) return false;
  let p: { x: number; z: number } | null = null;
  if ('npc' in near) p = near.npc;
  else if ('spot' in near) p = g.spotPos(near.spot.st);
  else if ('gather' in near) p = near.gather;
  else p = near.it;
  return !!p && Math.hypot(p.x - t.x, p.z - t.z) < 1.5;
}

export function updateGuideArrow(g: Game, w: number, h: number, dt = 0): void {
  const pl = g.player;
  if (g.questTick === 0.5) {
    trackedIds = trackedNpcIds(g);
    g.npcs.setTracked(trackedIds); // 4.3
  }
  if (g.questTick === 0.5 || !g.guideTarget) g.guideTarget = g.guideOn ? guidePoint(g) : null;
  const t = g.guideOn && !g.isModalOpen() && g.mode === 'explore' ? g.guideTarget : null;
  if (!t) { g.ui.setGuideArrow(null); driveTrail(g, null, 0, dt); driveFocus(g, null, 0); return; }
  const dist = Math.hypot(t.x - pl.x, t.z - pl.z);
  driveTrail(g, t, dist, dt);
  const focus = driveFocus(g, t, dist);
  if (dist < ARRIVED) { g.ui.setGuideArrow(null); return; }
  const prompt = document.getElementById('interact-prompt');
  document.getElementById('guide-arrow')?.classList.toggle('at-target', !!prompt?.classList.contains('show') && !prompt.classList.contains('wait') && promptIsTarget(g, t));
  // 2.1: far away the edge arrow is always shown and points along the road / path, not straight at the target
  let far = dist >= FAR_GUIDE;
  let aim = t;
  if (far) {
    const route = guideRoute(pl, t);
    // a road route that stops short of the target (it only reaches the nearest road: the clinic road for 紅頭山) is no route
    const last = route ? route[route.length - 1] : null;
    if (route && last && Math.hypot(last.x - t.x, last.z - t.z) < 14) aim = pointAlong(route, ROUTE_LOOKAHEAD);
  }
  if (aim === t) {
    // no road route, or close by: when the straight line runs into a wall / cliff / house, follow a real walking route
    const w = walkAim(pl, t, ROUTE_LOOKAHEAD * 0.7, performance.now());
    if (w) { aim = w.aim; far = true; }
  }
  const ty = Math.max(0, g.island.heightAt(aim.x, aim.z)) + 2.2;
  const view = g.gv.set(aim.x, ty, aim.z).applyMatrix4(g.camera.matrixWorldInverse);
  const inFront = view.z < -0.5;
  const v = g.gv.set(aim.x, ty, aim.z).project(g.camera);
  const sx = (v.x * 0.5 + 0.5) * w;
  const sy = (-v.y * 0.5 + 0.5) * h;
  const mx = w < 500 ? 62 : 46, myTop = 96, myBot = 120; // narrow screens: room for a 2-line label either side of the arrow
  // 2.3: for a moment after coming near, the name pops next to the distance
  const qn = guideQuestName(true); // the whole name: the label wraps (2 lines) instead of a 9-character cut that the English UI cannot translate
  const label = `${focus.name || qn ? `${focus.name || qn} · ` : ''}${Math.round(dist)} m`;
  if (!far && inFront && sx > mx && sx < w - mx && sy > myTop && sy < h - myBot) {
    // on screen: a small arrow just above the place, pointing down at it (bounces when near)
    g.ui.setGuideArrow({ ...guideClear(g, sx, sy - 34), deg: 180, dist: label, near: dist < NEAR_GUIDE });
    return;
  }
  // off screen: on an ellipse around the middle of the screen, pointing the way.
  // Direction is taken in screen space (sx - cx, sy - cy). A target behind the camera projects
  // mirrored, so flip it first; then "up" on screen really is the way to walk.
  const cx = w / 2, cy = h / 2 + 10;
  const rx = w / 2 - mx, ry = h / 2 - (myTop + myBot) / 2;
  let dx = sx - cx, dy = sy - cy;
  if (!inFront) { dx = -dx; dy = -dy; }
  if (Math.hypot(dx, dy) < 1) { dx = 0; dy = inFront ? -1 : 1; } // dead centre: any edge point will do
  const k = 1 / Math.max(1e-6, Math.hypot(dx / rx, dy / ry));
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  g.ui.setGuideArrow({ ...guideClear(g, cx + dx * k, cy + dy * k), deg, dist: label, near: false });
}
