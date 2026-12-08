/**
 * Ceremonial portraits (DRAFT art, pending Tao community review; see content/ceremonial.json).
 *
 * One resolver answers two questions:
 *   - is a ceremonial event active right now (a season, a quest step, or a debug force)?
 *   - which portrait key should this NPC / this player role show?
 *
 * A ceremonial portrait key is the normal key with a "ceremonial:" prefix (e.g. "ceremonial:elder_yayo",
 * "ceremonial:player/local"). `portraitUrl()` is the one place that turns any portrait key into an image URL.
 * With no event active, every call returns the normal key unchanged. Silhouettes (unmet people) never call this.
 */
import { contentFile } from '../content/loader';
import { assetUrl } from '../core/paths';

export const CER_PREFIX = 'ceremonial:';

export type CeremonialWhen =
  | { season: string }
  | { questStep: { quest: string; from: number; to: number } }
  | { flag: string };

export interface CeremonialEvent {
  id: string;
  name: { zh: string; en: string };
  when: CeremonialWhen;
  npcs: 'all' | { villages: string[] };
  /** optional: only NPCs of this sex (see NpcEntry.sex) switch to ceremonial portraits; unset = no filter */
  npcSex?: 'm' | 'f';
  roles: string[];
  status: string;
  review: string;
}

interface NpcEntry {
  base: string;
  portrait: string;
  village?: string;
  /** m / f when known; an NPC without it is skipped by events that filter by npcSex */
  sex?: 'm' | 'f';
}
interface PlayerEntry {
  base: string;
  portrait: string;
}
interface CeremonialData {
  dir: string;
  npcs: Record<string, NpcEntry>;
  player: Record<string, PlayerEntry>;
  events: CeremonialEvent[];
}
/** content/ceremonial.json in the interface language (event names), read on first use, after boot (see contentFile) */
const D = new Proxy({} as CeremonialData, { get: (_t, k) => (contentFile<CeremonialData>('ceremonial') as unknown as Record<string | symbol, unknown>)[k] });

/** live game state the events read (set once by the game) */
export interface CeremonialCtx {
  season: () => string;
  /** current step index of an active quest, undefined when the quest is not active */
  questStep: (questId: string) => number | undefined;
  flag: (id: string) => boolean;
}
let ctx: CeremonialCtx | null = null;
/** debug / screenshots: undefined = follow the game, null = force "no event", string = force that event */
let forced: string | null | undefined;

export function setCeremonialCtx(c: CeremonialCtx): void {
  ctx = c;
}

export function ceremonialEvents(): CeremonialEvent[] {
  return D.events;
}

function eventOn(e: CeremonialEvent): boolean {
  if (!ctx) return false;
  const w = e.when;
  if ('season' in w) return ctx.season() === w.season;
  if ('questStep' in w) {
    const s = ctx.questStep(w.questStep.quest);
    return s !== undefined && s >= w.questStep.from && s <= w.questStep.to;
  }
  return ctx.flag(w.flag);
}

/** the active ceremonial event, or null (a forced event wins over the game state) */
export function activeEvent(): CeremonialEvent | null {
  if (forced === null) return null;
  if (typeof forced === 'string') return D.events.find((e) => e.id === forced) ?? null;
  return D.events.find(eventOn) ?? null;
}

/** debug hook: force an event id, force "none" with null, or follow the game again with undefined */
export function setForce(id: string | null | undefined): void {
  forced = id;
}

/** the portrait key for an NPC: its normal key, or the ceremonial one while an event covers it */
export function npcPortraitKey(npcId: string, normalKey: string): string {
  const e = activeEvent();
  if (!e) return normalKey;
  const c = D.npcs[npcId];
  if (!c || c.base !== normalKey) return normalKey;
  if (e.npcs !== 'all' && !(c.village && e.npcs.villages.includes(c.village))) return normalKey;
  if (e.npcSex && c.sex !== e.npcSex) return normalKey;
  return CER_PREFIX + c.portrait;
}

/** the portrait key for a player role (m / f); `normalKey` is what the outfit code chose (an equipped outfit keeps its own) */
export function playerPortraitKey(role: string, normalKey: string): string {
  const e = activeEvent();
  if (!e || !e.roles.includes(role)) return normalKey;
  const c = D.player[role];
  if (!c || c.base !== normalKey) return normalKey;
  return CER_PREFIX + c.portrait;
}

/** a portrait key → image URL. Ceremonial keys map to assets/portraits-ceremonial/, anything else to assets/portraits/ */
export function portraitUrl(key: string): string {
  if (key.startsWith(CER_PREFIX)) return assetUrl(`${D.dir}/${key.slice(CER_PREFIX.length)}.webp`);
  return assetUrl(`assets/portraits/${key}.webp`);
}

/** every ceremonial image path (for the check and the validator) */
export function allCeremonialKeys(): string[] {
  return [...Object.values(D.npcs).map((n) => n.portrait), ...Object.values(D.player).map((p) => p.portrait)];
}

/** window.__TAO_RPG__.ceremonial */
export function ceremonialDebug(): {
  active: () => string | null;
  setForce: (id: string | null | undefined) => void;
  npc: (npcId: string, normalKey: string) => string;
  player: (role: string, normalKey: string) => string;
  url: (key: string) => string;
  events: () => string[];
  keys: () => string[];
} {
  return {
    active: () => activeEvent()?.id ?? null,
    setForce,
    npc: npcPortraitKey,
    player: playerPortraitKey,
    url: portraitUrl,
    events: () => D.events.map((e) => e.id),
    keys: allCeremonialKeys,
  };
}
