import type { Game } from '../core/game';
import type { QuestDef, QuestStep } from '../quests/types';
import type { NpcActor } from '../entities/npcs';
import type { LiveNode } from './gathering';
import type { WorldDecor } from '../world/populate';
import { Recipes } from './recipes';

/**
 * Interact priority rank (lower wins): 0 the tracked quest's target, 1 anyone / any spot with an open quest step,
 * 2 other named people, 3 passers-by. Distance only breaks ties inside a rank.
 */
/**
 * How the HUD trackers follow a quest: 0 the player's own pick (the picked side quest, or the tracked main quest),
 * 0.5 the main quest the HUD falls back to while a side quest is picked (the side pick wins a tie with it), null: not followed.
 */
export function followRank(g: Game, q: QuestDef): number | null {
  const side = g.quests.currentSide();
  if (q === side) return 0;
  if (q !== g.quests.current()) return null;
  return side && !g.quests.tracked ? 0.5 : 0;
}

function npcRanks(g: Game): Map<string, number> {
  const out = new Map<string, number>();
  const me = g.party.controlled;
  for (const [qid] of g.quests.active) {
    const q = g.quests.get(qid);
    if (!q) continue;
    for (const { st } of g.quests.openSteps(q)) {
      if (st.kind !== 'talk' || !(st.actor ?? q.roles).includes(me)) continue;
      const id = g.npcFor(st.npc, q);
      const r = followRank(g, q) ?? 1;
      out.set(id, Math.min(out.get(id) ?? 9, r));
    }
  }
  // the giver of an available side quest the player has not picked yet (its step is not "open" while the one-side rule
  // is on) still outranks scenery and photo spots: that is the person to talk to
  for (const [qid, idx] of g.quests.active) {
    const q = g.quests.get(qid);
    if (!q || idx !== 0 || !q.playable || q.silent || g.quests.sideWorkable(q) || !g.quests.isSideQuest(q)) continue;
    const st = q.steps[0];
    if (st?.kind !== 'talk' || !(st.actor ?? q.roles).includes(me)) continue;
    const id = g.npcFor(st.npc, q);
    out.set(id, Math.min(out.get(id) ?? 9, 1));
  }
  return out;
}

/** how far a quest-relevant person can be and still win the prompt (others: 2.4 m); sprites stand a little off their point */
const QUEST_NPC_REACH = 3.2;
/** the person the tracked quest names is reachable from a bit farther (crowds push the sprite off its point) */
const TRACKED_NPC_REACH = 4.4;
/** a photo spot is scenery next to a quest: any quest spot in reach is picked first (spot radii are 12 m at most) */
const PHOTO_SPOT_PENALTY = 40;
/** photo spots outrank unrelated people (rank 2) but never a quest person (rank 0 / 1) */
const PHOTO_RANK = 1.5;

/** the item the harbour fishing spot (decor kind 'fish') hands out */
export const FISH_ITEM = 'alibangbang';
/** r6 I1: a quest spot of a quest the player does not follow always loses to one they do (spot radii are 12 m at most) */
const UNTRACKED_SPOT_PENALTY = 26;
/** the main quest the HUD falls back to (not picked by the player) while a side quest is picked: the side pick beats it */
const FALLBACK_SPOT_PENALTY = 13;

/**
 * Items an open `auto` step still waits for (recipe ingredients, flying fish), with the best rank of the quests that
 * wait: 0 the tracked quest, 1 any other active quest. Quests closed by their season / time window do not count.
 */
export function awaitedItems(g: Game): Map<string, number> {
  const out = new Map<string, number>();
  for (const [qid] of g.quests.active) {
    const q = g.quests.get(qid);
    if (!q || !q.playable || q.silent || !g.questWindow(q).ok) continue;
    for (const { st } of g.quests.openSteps(q)) {
      if (st.kind !== 'auto') continue;
      for (const r of Recipes.itemReqs(st.until)) {
        if (g.inv.count(r.item) >= r.min) continue;
        out.set(r.item, Math.min(out.get(r.item) ?? 9, followRank(g, q) ?? 1));
      }
    }
  }
  return out;
}

/** the harbour fishing spot while a quest step waits for flying fish (null: nothing waits for it) */
export function fishSpot(g: Game): WorldDecor['interactables'][number] | null {
  if (!awaitedItems(g).has(FISH_ITEM)) return null;
  return g.decor.interactables.find((it) => it.kind === 'fish') ?? null;
}

/** NPCs the tracked quest wants the controlled member to talk to now (rank 0): guide focus, 4.3 hold, 2.3 near marker */
export function trackedNpcIds(g: Game): string[] {
  const out: string[] = [];
  for (const [id, r] of npcRanks(g)) if (r === 0) out.push(id);
  return out;
}

function pickNpc(g: Game, px: number, pz: number): { npc: NpcActor; rank: number } | null {
  const near = g.npcs.within(px, pz, TRACKED_NPC_REACH);
  if (!near.length) return null;
  const ranks = npcRanks(g);
  let best: { npc: NpcActor; rank: number; d: number } | null = null;
  for (const npc of near) {
    const rank = ranks.get(npc.def.id) ?? (npc.def.role === 'passerby' ? 3 : 2);
    const d = Math.hypot(npc.x - px, npc.z - pz);
    if (rank > 1 && d > 2.4) continue;
    if (rank === 1 && d > QUEST_NPC_REACH) continue;
    if (!best || rank < best.rank || (rank === best.rank && d < best.d)) best = { npc, rank, d };
  }
  return best;
}

/** best NPC (by priority, then distance), quest spot or decor interactable in reach, shared by the prompt and the interact action */
export function nearestTarget(g: Game): { npc: NpcActor } | { spot: { q: QuestDef; st: QuestStep; sub: number } } | { gather: LiveNode } | { it: WorldDecor['interactables'][number] } | null {
  const px = g.player.x;
  const pz = g.player.z;
  const pick = pickNpc(g, px, pz);
  let npc = pick?.npc ?? null;
  // nearest gather spot in range (貝類 / 海菜 share the 東清 shore)
  const gn = g.gatherSpots().filter((s) => Math.hypot(s.x - px, s.z - pz) <= s.r).sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked) || Math.hypot(a.x - px, a.z - pz) - Math.hypot(b.x - px, b.z - pz))[0];
  // a passer-by wandering over a gather node must not block it (they only have small talk)
  const spot = g.nearestQuestSpot(px, pz);
  // a spot whose step can run now (rank 0 tracked, 1 other) beats a person who has nothing to do with any quest
  const spotRank = spot?.ready ? (spot.st.kind === 'photo' ? PHOTO_RANK : followRank(g, spot.q) ?? 1) : 9;
  // r6 I1 / I2: what the followed quest waits for (a gather node, the fishing spot) outranks scenery, passers-by and
  // people with nothing open; never the tracked person or spot itself
  const want = awaitedItems(g);
  const outranks = (r: number): boolean => r < (pick?.rank ?? 9) && r < spotRank;
  if (want.size) {
    const fish = g.decor.interactables.find((it) => it.kind === 'fish' && Math.hypot(it.x - px, it.z - pz) <= it.r);
    if (fish && outranks(want.get(FISH_ITEM) ?? 9)) return { it: fish };
    if (gn && !gn.blocked && outranks(want.get(gn.item) ?? 9)) return { gather: gn };
  }
  if (npc && pick && spotRank < pick.rank) npc = null;
  if (npc && !(gn && npc.def.role === 'passerby')) return { npc };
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
  const near = g.shownTarget();
  if (near && ('npc' in near || 'spot' in near)) g.dismountForInteract();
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
      // r6 I1: a spot shared by several quests (開元港: T2, M3, M4, A2 …) serves the one the player follows
      const follow = followRank(g, q);
      const score = d + (st.kind === 'photo' ? PHOTO_SPOT_PENALTY : follow === null ? UNTRACKED_SPOT_PENALTY : follow > 0 ? FALLBACK_SPOT_PENALTY : 0) + (can ? 0 : 1000) + (can && g.stepBlock(q, st, st.kind === 'photo' ? 't' : undefined) ? 500 : 0);
      if (score < bd) {
        bd = score;
        best = { q, st, sub, d, ready: score < 500 };
      }
    }
  }
  return best;
}
