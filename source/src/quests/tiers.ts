/**
 * r6-p1 onboarding tiers (content/quests/tiers.json): `{ trigger: [quest, ...] }`. A listed quest only unlocks when its
 * `req` is met AND its trigger quest is done, so a finished quest never opens more than a handful of new journal entries.
 * Pure data rules, shared by the load-time check (content/validate.ts) and the onboarding-tiers check.
 */
import type { QuestDef, Req } from './types';

export type Tiers = Record<string, string[]>;

/** quest ids named anywhere in a req */
function reqQuests(r: Req | undefined, out: string[] = []): string[] {
  if (r === undefined) return out;
  if (typeof r === 'string') out.push(r);
  else if ('all' in r) r.all.forEach((x) => reqQuests(x, out));
  else if ('any' in r) r.any.forEach((x) => reqQuests(x, out));
  return out;
}

function hasPending(r: Req | undefined): boolean {
  if (r === undefined || typeof r === 'string') return false;
  if ('all' in r) return r.all.some(hasPending);
  if ('any' in r) return r.any.some(hasPending);
  return 'pending' in r;
}

/** problems with a tier table against the quest list (empty = fine) */
export function validateTiers(tiers: Tiers, quests: Pick<QuestDef, 'id' | 'line' | 'hidden' | 'silent' | 'playable' | 'req'>[]): string[] {
  const bad: string[] = [];
  const by = new Map(quests.map((q) => [q.id, q]));
  const heldBy = new Map<string, string>();
  for (const [trig, ids] of Object.entries(tiers)) {
    const t = by.get(trig);
    const at = `tiers.json "${trig}"`;
    if (!t) bad.push(`${at}: trigger quest not found`);
    else {
      // the trigger must be a milestone every player can finish: a main-line quest (or a side quest a main quest requires), never hidden,
      // never opened only by a flag / word count, never waiting for the community
      const mainNeeds = quests.some((m) => m.line === 'main' && reqQuests(m.req).includes(trig));
      if (t.line !== 'main' && !mainNeeds) bad.push(`${at}: trigger is neither a main quest nor required by one`);
      if (t.hidden) bad.push(`${at}: trigger is a hidden quest`);
      if (!t.playable) bad.push(`${at}: trigger is not playable`);
      if (!reqQuests(t.req).length) bad.push(`${at}: trigger is opened by a flag / word only, no quest leads to it`);
      if (hasPending(t.req)) bad.push(`${at}: trigger waits for the community (pending)`);
    }
    if (!Array.isArray(ids)) { bad.push(`${at}: needs a list of quest ids`); continue; }
    for (const id of ids) {
      if (!by.has(id)) bad.push(`${at}: quest "${id}" not found`);
      else if (heldBy.has(id)) bad.push(`${at}: quest "${id}" is also held by "${heldBy.get(id)}" (a quest is in at most one tier)`);
      else heldBy.set(id, trig);
      if (id === trig) bad.push(`${at}: a quest cannot wait for itself`);
      const q = by.get(id);
      if (q && (q.hidden || q.silent)) bad.push(`${at}: quest "${id}" is hidden / silent; tiers are for visible quests`);
    }
  }
  // no cycles: following trigger -> its own trigger must end
  for (const id of heldBy.keys()) {
    const seen = new Set<string>([id]);
    for (let t = heldBy.get(id); t; t = heldBy.get(t)) {
      if (seen.has(t)) { bad.push(`tiers.json: cycle through "${id}"`); break; }
      seen.add(t);
    }
  }
  return bad;
}
