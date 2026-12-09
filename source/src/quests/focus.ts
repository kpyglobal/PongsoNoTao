/**
 * r6-p1: the one 「下一步」 quest the HUD card, compass arrow, world markers and map pin all follow.
 * Pure logic (no DOM): the engine plus two small host callbacks (time / season / tide window, distance).
 *
 * Order: the quest the player pinned (tracked) → the first main-line quest on the spine that can progress now → the
 * side quest a gated main quest waits for → the first main quest that is only waiting (season / time / tide).
 * A picked side quest never becomes the focus quest; it is reported next to it (`side`).
 */
import type { QuestEngine } from './engine';
import type { QuestDef } from './types';

export interface Focus {
  /** the 下一步 quest */
  quest: QuestDef | null;
  kind: 'main' | 'gate' | 'pinned' | 'none';
  /** why the focus quest cannot progress now (season / time / tide, the questWindow() text); null if it can */
  wait: string | null;
  /** 「現在可以做」: the quest the player CAN do now, only when `wait` is set */
  alt: QuestDef | null;
  /** the picked side quest, for the 「進行中支線」 row; never replaces `quest` */
  side: QuestDef | null;
}

export interface FocusHost {
  /** the quest's own window plus its photo spot's window */
  window(q: QuestDef): { ok: boolean; why: string };
  /** distance from the player to the quest's current step (Infinity when unknown); used only to pick `alt` */
  dist?(q: QuestDef): number;
}

/** content arcs in the order the main line is meant to be played (the group rank of the spine) */
const ARC_ORDER = ['open', 'main', 'visitor', 'tide', 'member', 'outfit', 'taro', 'tatala', 'village', 'recipe', 'night', 'modern', 'kids', 'split', 'lang', 'later'];

function arcRank(q: QuestDef): number {
  const i = ARC_ORDER.indexOf(q.group);
  return i < 0 ? ARC_ORDER.length : i;
}

/** a quest that can be followed at all: unlocked, playable, visible, not a collection item */
function followable(E: QuestEngine, q: QuestDef): boolean {
  return E.active.has(q.id) && q.playable && !q.silent && !E.isCollectionItem(q);
}

/** main-line quests in spine order: group rank, then content order (stable) */
export function spine(E: QuestEngine): QuestDef[] {
  return E.defs.filter((q) => q.line === 'main').map((q, i) => ({ q, i })).sort((a, b) => arcRank(a.q) - arcRank(b.q) || a.i - b.i).map((x) => x.q);
}

/**
 * The step cannot be done even in the right season / time and with the right person: it waits for something the player
 * cannot do directly (a Tao hint that was never heard, a word count). Such a quest is skipped, not pointed at.
 */
function stuck(E: QuestEngine, q: QuestDef): boolean {
  const st = E.step(q);
  if (!st) return true;
  if (st.translate && ![...E.heard].some((id) => !E.translated.has(id))) return true;
  if (st.kind === 'auto' && st.until && !E.evalReq(st.until) && typeof st.until === 'object' && 'count' in st.until) return true;
  return false;
}

export function computeFocus(E: QuestEngine, host: FocusHost): Focus {
  const win = (q: QuestDef): { ok: boolean; why: string } => host.window(q);
  const canDo = (q: QuestDef): boolean => followable(E, q) && win(q).ok && !stuck(E, q);
  const side = E.sideCurrent();
  const sp = spine(E);
  const withAlt = (quest: QuestDef, kind: Focus['kind']): Focus => {
    const w = win(quest);
    if (w.ok) return { quest, kind, wait: null, alt: null, side };
    return { quest, kind, wait: w.why, alt: pickAlt(E, host, quest, sp, canDo), side };
  };

  // 1. the quest the player pinned
  const pin = E.tracked ? E.byId.get(E.tracked) : undefined;
  if (pin && followable(E, pin)) return withAlt(pin, 'pinned');
  // 2. the first spine quest that can progress now
  const main = sp.find(canDo);
  if (main) return { quest: main, kind: 'main', wait: null, alt: null, side };
  // 3. a main quest waits for a side quest: that side quest
  const gate = E.gatingSides().find(canDo);
  if (gate) return { quest: gate, kind: 'gate', wait: null, alt: null, side };
  // 4. a main quest that is only waiting for its season / time / tide
  const waiting = sp.find((q) => followable(E, q) && !stuck(E, q));
  if (waiting) return withAlt(waiting, 'main');
  return { quest: null, kind: 'none', wait: null, alt: null, side };
}

/** 「現在可以做」: spine / gating quests first, then the picked side quest, then the nearest other thing the player can do */
function pickAlt(E: QuestEngine, host: FocusHost, not: QuestDef, sp: QuestDef[], canDo: (q: QuestDef) => boolean): QuestDef | null {
  const ok = (q: QuestDef | undefined): q is QuestDef => !!q && q.id !== not.id && canDo(q);
  const first = sp.find(ok) ?? E.gatingSides().find(ok);
  if (first) return first;
  const picked = E.sideCurrent();
  if (ok(picked ?? undefined)) return picked;
  const rest = E.defs.filter(ok);
  if (!rest.length) return null;
  if (!host.dist) return rest[0];
  const d = rest.map((q, i) => ({ q, i, d: host.dist!(q) }));
  d.sort((a, b) => a.d - b.d || a.i - b.i);
  return d[0].q;
}
