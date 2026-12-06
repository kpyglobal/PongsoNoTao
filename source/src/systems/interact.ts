import type { Game } from '../core/game';
import type { QuestDef, QuestStep } from '../quests/types';
import type { NpcActor } from '../entities/npcs';
import type { LiveNode } from './gathering';
import type { WorldDecor } from '../world/populate';

/** closest NPC (preferred) or decor interactable in reach, shared by the prompt and the interact action */
export function nearestTarget(g: Game): { npc: NpcActor } | { spot: { q: QuestDef; st: QuestStep; sub: number } } | { gather: LiveNode } | { it: WorldDecor['interactables'][number] } | null {
  const px = g.player.x;
  const pz = g.player.z;
  const npc = g.npcs.nearest(px, pz, 2.4);
  // nearest gather spot in range (貝類 / 海菜 share the 東清 shore)
  const gn = g.gatherSpots().filter((s) => Math.hypot(s.x - px, s.z - pz) <= s.r).sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked) || Math.hypot(a.x - px, a.z - pz) - Math.hypot(b.x - px, b.z - pz))[0];
  // a passer-by wandering over a gather node must not block it (they only have small talk)
  if (npc && !(gn && npc.def.role === 'passerby')) return { npc };
  const spot = g.nearestQuestSpot(px, pz);
  // quest spots have wide radii (8–12 m) and would swallow the small gather nodes inside them:
  // a gather node wins when the quest step can't run now, or when the player stands closer to the node
  if (spot && gn && (!spot.ready || Math.hypot(gn.x - px, gn.z - pz) < spot.d)) return { gather: gn };
  if (spot) return { spot };
  if (gn) return { gather: gn };
  let best: WorldDecor['interactables'][number] | null = null;
  let bestD = Infinity;
  for (const it of g.decor.interactables) {
    const d = Math.hypot(it.x - px, it.z - pz);
    if (d <= it.r && d < bestD) {
      bestD = d;
      best = it;
    }
  }
  return best ? { it: best } : null;
}

export function tryInteract(g: Game): void {
  if (!g.state.started || g.isModalOpen()) return;
  const near = g.nearestTarget();
  if (near && 'npc' in near) {
    g.talkToNpc(near.npc);
    return;
  }
  if (near && 'spot' in near) {
    g.useQuestSpot(near.spot.q, near.spot.st, near.spot.sub);
    return;
  }
  if (near && 'gather' in near) {
    g.useGatherNode(near.gather);
    return;
  }
  if (near) {
    const T = g.content.text;
    if (near.it.kind === 'clinic') g.runInteract('clinic_nutrition', T.clinicWho, 'nurse');
    else if (near.it.kind === 'taro') g.startMinigame('taro');
    else if (near.it.kind === 'fish') g.handleFish();
    else if (near.it.kind === 'look') g.runInteract('jimagaod_look', T.lookWho, g.protagonistPortrait());
    else g.ui.toast(near.it.label, T.placeHint);
  }
}

export function nearestQuestSpot(g: Game, px: number, pz: number): { q: QuestDef; st: QuestStep; sub: number; d: number; ready: boolean } | null {
  let best: { q: QuestDef; st: QuestStep; sub: number; d: number; ready: boolean } | null = null;
  let bd = Infinity;
  for (const [qid] of g.quests.active) {
    const q = g.quests.get(qid)!;
    for (const { st, sub } of g.quests.openSteps(q)) {
      if (st.kind !== 'spot' && st.kind !== 'photo') continue;
      const p = g.spotPos(st);
      if (!p) continue;
      // several quests can share a spot (e.g. the host taro field): steps the controlled member can do win
      const d = Math.hypot(p.x - px, p.z - pz);
      if (d > (st.r ?? 6)) continue;
      // photo steps belong to the traveller; a step that would only show a "not now" toast loses to one that can run
      const me = g.party.controlled;
      const can = st.kind === 'photo' ? g.travellerHere() : g.quests.canAct(st, q, me);
      const score = d + (can ? 0 : 1000) + (can && g.stepBlock(q, st, st.kind === 'photo' ? 't' : undefined) ? 500 : 0);
      if (score < bd) {
        bd = score;
        best = { q, st, sub, d, ready: score < 500 };
      }
    }
  }
  return best;
}
