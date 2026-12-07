import type { Game, DlgLine } from '../core/game';
import type { QuestDef, QuestStep } from '../quests/types';
import type { PhotoSpotDef } from '../content/types';
import { LANDMARKS } from '../world/layout';
import { photoCard } from '../ui/cardData';
import { photoEl } from '../ui/cards';
import { sfxShutter } from './audio/sfx';
import { openViewfinderFor, prefetchViewfinder, viewfinderWanted } from './viewfinder';
import type { VfShot } from '../ui/viewfinder/data';

/** U1 / U2 / U3 (dive kinds A / B / POV) map onto these painted viewfinder spots */
export type DiveKind = 'A' | 'B' | 'POV';
export function diveSpotId(kind: DiveKind): 'ps_u1' | 'ps_u2' | 'ps_u3' {
  return kind === 'A' ? 'ps_u1' : kind === 'B' ? 'ps_u2' : 'ps_u3';
}

/** 0.1.5: small camera icon for a scenic spot already in the album (drawn, no emoji font needed) */
export const CAMERA_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="3" y="9" width="26" height="18" rx="4" fill="#fffaf0" stroke="#2c2118" stroke-width="2"/><path d="M11 9l2-4h6l2 4" fill="#fffaf0" stroke="#2c2118" stroke-width="2" stroke-linejoin="round"/><circle cx="16" cy="18" r="5.5" fill="#1f6f70" stroke="#2c2118" stroke-width="2"/><circle cx="24.5" cy="13" r="1.4" fill="#b33a32"/></svg>')}`;

/** S1.F: walking into a scenic spot no longer takes the photo by itself (the real viewfinder comes in S5); flip to restore */
export const AUTO_PHOTO = false;

/** flash (no flash for the owl) + shutter, the printed photo flies into the album, then the traveller's 📸 line */
export function snapEffects(g: Game, spot: string | null, lines: DlgLine[]): void {
  const def = spot ? g.db.photoSpots.find((p) => p.id === spot) : undefined;
  if (def?.noFlash) sfxShutter();
  else g.ui.flash();
  g.ui.toast('拍好了', '照片收進手札的「相簿」');
  if (!g.cardsAuto || !spot) {
    g.ui.popLoot('相簿＋1', g.player.x, g.player.z);
    return;
  }
  const d = photoCard(g.cardCtx(), spot);
  if (d && g.state.shots[spot]) d.shot = g.state.shots[spot]; // S5: the card shows the crop that was framed
  const say = g.snapLine(spot);
  const after = (): void => {
    const all = [...(say ? [say] : []), ...lines];
    if (all.length) g.openQueue(all);
  };
  if (!d) {
    after();
    return;
  }
  g.cards.push({ el: photoEl(d), kind: 'photo', key: d.key, front: true, after, hint: '收進相簿' });
}

/** a photo step (scenic spot): the traveller has to be in the party */
export function takePhoto(g: Game, q: QuestDef, st: QuestStep, sub = -1): void {
  if (!g.travellerHere()) {
    g.photoNoTraveller();
    return;
  }
  const why = g.stepBlock(q, st, 't');
  if (why) {
    g.ui.toast(q.name.zh, why);
    return;
  }
  const spot = g.photos.forQuest(q.id)?.id ?? null;
  // S5: the painted viewfinder is the default; no art for the spot, or the player picked the one-tap snap → straight shot
  if (viewfinderWanted(spot)) {
    void openViewfinderFor(g, spot, (shot) => {
      if (shot) finishPhoto(g, q, st, sub, spot, shot);
    }).then((r) => {
      if (r === 'failed') finishPhoto(g, q, st, sub, spot, null); // the overlay chunk would not load: never lose the photo
    });
    return;
  }
  finishPhoto(g, q, st, sub, spot, null);
}

/** the photo is taken: album + crop parameters (viewfinder only), the step completes, the card shows */
function finishPhoto(g: Game, q: QuestDef, st: QuestStep, sub: number, spot: string | null, shot: VfShot | null): void {
  if (spot) {
    g.state.album.add(spot);
    if (shot) g.state.shots[spot] = shot;
  }
  const lines = g.cardsAuto ? g.toDlg(st.lines ?? [], null) : [];
  g.completeStep(q, sub);
  g.snapEffects(spot, lines);
  for (const p of g.db.photoSpots) if (p.id === spot) g.scenicIn.add(p.id);
}

/** scenic spots within reach (photo spot defs with a world position) */
export function scenicHere(g: Game, x: number, z: number): { def: PhotoSpotDef; q: QuestDef | undefined }[] {
  const out: { def: PhotoSpotDef; q: QuestDef | undefined }[] = [];
  for (const def of g.db.photoSpots) {
    if (def.id.startsWith('ps_u')) continue; // underwater shots come from the dives
    const at = def.place ?? def.landmark;
    const p = at ? g.photos.resolve({ places: g.places, landmarks: LANDMARKS }, at) : null;
    if (!p) continue;
    if (Math.hypot(p.x - x, p.z - z) > (def.r ?? 8)) continue;
    out.push({ def, q: def.quest ? g.quests.get(def.quest) : undefined });
  }
  return out;
}

/**
 * walking into a scenic spot: first visit with the traveller → photo; without → the leader's remark;
 * already in the album → just a small camera icon. A teleport (fast travel) does not count as a visit.
 */
export function scenicTick(g: Game, force: boolean): void {
  if (!g.state.started || !g.cardsAuto || g.arrival) return;
  const x = g.player.x;
  const z = g.player.z;
  const last = g.scenicLast;
  g.scenicLast = { x, z };
  const jumped = !force && (!last || Math.hypot(last.x - x, last.z - z) > 12);
  const here = g.scenicHere(x, z);
  const ids = new Set(here.map((h) => h.def.id));
  const entered = here.filter((h) => !g.scenicIn.has(h.def.id));
  if (g.isModalOpen() && !force) return; // check again once the dialogue / card is gone
  g.scenicIn = ids;
  if (jumped) return;
  for (const { def, q } of entered) {
    prefetchViewfinder(g, def.id); // S5: warm the painted layers as the player walks up
    if (g.state.album.has(def.id)) {
      g.ui.popLoot('', x, z, CAMERA_ICON);
      continue;
    }
    if (!q) continue;
    const step = g.quests.active.has(q.id) ? g.quests.openSteps(q).find((o) => o.st.kind === 'photo') : undefined;
    if (step) {
      if (!g.questWindow(q).ok) continue;
      if (AUTO_PHOTO) {
        g.takePhoto(q, step.st, step.sub);
        return;
      }
      // S1.F: no auto-shot; show the camera icon, the player presses interact (one-tap quick snap → takePhoto)
      g.ui.popLoot('', x, z, CAMERA_ICON);
      continue;
    }
    // a photo quest finished before 0.1.5 (album empty): the first visit with the traveller prints it now
    if (AUTO_PHOTO && g.quests.done.has(q.id) && g.quests.windowOk(def).ok) {
      if (!g.travellerHere()) {
        g.photoNoTraveller();
        return;
      }
      g.state.album.add(def.id);
      g.snapEffects(def.id, []);
      g.saveNow();
      return;
    }
  }
}
