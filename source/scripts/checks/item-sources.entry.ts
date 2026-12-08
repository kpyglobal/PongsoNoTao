/**
 * r6-p0 C1 + C5 (node only): every item a playable quest step waits for (`until` item reqs) or a quest gate (`needsItem`) can
 * be had while that quest is active at that step, in a season / time the quest itself allows.
 *  1. engine: Recipes.needed() lists the item for the active quest (recipe or not), so the shop talk / gather node go live
 *  2. data: at least one source of the item is open in a season × period where the quest is open (shop NPC exists and sells
 *     it, gather node exists with an overlapping window and a satisfiable `requires`, minigame, or a quest that gives it)
 *  3. every source named on the item (the card text, Recipes.how) resolves to a real NPC / node
 *  4. no player-visible item-source text carries a quest code (S1, S3 …): needsItem.from is a quest that exists and has a
 *     name; the source text built from it has no code; no `可以取得` code template is left in game.ts
 *  5. the item gate of a quest (needsItem) is checked from its first step
 */
import fs from 'node:fs';
import { loadContentNode } from '../dev/content-node';
import { Recipes, type RecipeCtx } from '../../src/systems/recipes';
import { windowOk } from '../../src/systems/timeWindow';
import type { Windowed } from '../../src/content/types';
import type { QuestDef, QuestStep } from '../../src/quests/types';
import type { Period, Season } from '../../src/core/timeSeason';

const db = loadContentNode('content');
const fails: string[] = [];
const SEASONS: Season[] = ['rayon', 'off', 'meyvanwa', 'teyteyka', 'manoyotoyon'];
const PERIODS: Period[] = ['day', 'dawn', 'dusk', 'night'];
const CODE = /\b[A-Z]{1,2}-?[A-Z]?\d+\b/;

const both = (a: Windowed | undefined, b: Windowed | undefined): boolean => SEASONS.some((season) => PERIODS.some((period) => windowOk(a, { season, period }).ok && windowOk(b, { season, period }).ok));

const npcName = (id: string): string => db.npcs.find((n) => n.id === id)?.name.zh ?? id;
const nodeById = new Map(db.gatherNodes.map((n) => [n.id, n]));
const placeName = (id: string): string => db.places[id]?.zh ?? id;
const recipes = new Recipes(db.recipes, db.items, npcName, placeName, (node) => {
  const n = nodeById.get(node);
  return n ? { label: n.label, place: n.place, hint: n.requiresHint } : null;
});

// flags and items some quest step hands out
const givenFlags = new Set<string>();
const giverOf = new Map<string, string[]>();
const stepsOf = (q: QuestDef): QuestStep[] => [...q.steps, ...(q.twoHomes?.steps ?? [])];
for (const q of db.quests) {
  for (const st of stepsOf(q)) {
    for (const f of st.gives?.flags ?? []) givenFlags.add(f);
    for (const i of st.gives?.items ?? []) giverOf.set(i, [...(giverOf.get(i) ?? []), q.id]);
  }
}

const sourceOpen = (item: string, q: QuestDef): string | null => {
  const d = db.items.get(item);
  for (const s of d?.sources ?? []) {
    if (s.kind === 'shop') {
      if (s.npc && db.npcs.some((n) => n.id === s.npc)) return `shop ${s.npc}`;
    } else if (s.kind === 'gather' || s.kind === 'observe') {
      const n = s.node ? nodeById.get(s.node) : undefined;
      if (!n || !db.places[n.place]) continue;
      if (!both(q, n)) continue;
      const r = n.requires;
      if (r && 'flag' in r && !givenFlags.has(r.flag)) continue;
      return `node ${n.id}`;
    } else if (s.kind === 'minigame') {
      if (both(q, { seasons: s.seasons })) return `minigame ${s.id}`;
    }
  }
  const g = (giverOf.get(item) ?? []).find((id) => id !== q.id);
  return g ? `quest ${g}` : null;
};

const need = (q: QuestDef, item: string, min: number, k: number, where: string): void => {
  const L = `${q.id} step ${k} ${where} ${item}`;
  if (!db.items.has(item)) { fails.push(`${L}: unknown item`); return; }
  // 1. engine: active at this step, none in the bag → the item is listed as needed (shop / node go live)
  const ctx: RecipeCtx = { active: new Map([[q.id, k]]), get: () => q, step: () => q.steps[k] ?? null, count: () => 0 };
  if (where === 'until' && !((recipes.needed(ctx)[item] ?? 0) >= min)) fails.push(`${L}: engine does not list it as needed while the quest is active (shop / gather node stay closed)`);
  // 2. a source is open in a season × period where the quest is open
  if (!sourceOpen(item, q)) fails.push(`${L}: no source open while ${q.id} is open (seasons ${JSON.stringify(q.seasons ?? [])}, time ${q.time ?? 'any'})`);
};

for (const q of db.quests) {
  if (!q.playable) continue;
  q.steps.forEach((st, k) => { for (const r of Recipes.itemReqs(st.until)) need(q, r.item, r.min, k, 'until'); });
  if (q.needsItem) {
    const g = q.needsItem;
    need(q, g.item, 1, 0, 'needsItem');
    // the gate holds on every step, so the quest must not hand out its own gate item mid-way
    if (stepsOf(q).some((s) => s.gives?.items?.includes(g.item))) fails.push(`${q.id}: gives its own gate item ${g.item} (the every-step gate would block it)`);
    const from = db.quests.find((x) => x.id === g.from);
    if (!from) fails.push(`${q.id}: needsItem.from ${g.from} is not a quest`);
    else {
      if (!from.name?.zh || !from.name?.en) fails.push(`${q.id}: giver quest ${g.from} has no zh/en name`);
      if (CODE.test(from.name.zh) || CODE.test(from.name.en)) fails.push(`${q.id}: giver quest name carries a quest code: ${from.name.zh} / ${from.name.en}`);
      if (!from.steps.some((s) => s.gives?.items?.includes(g.item))) fails.push(`${q.id}: giver quest ${g.from} never gives ${g.item}`);
    }
  }
}

// 3 + 4. the source text on each item (card / codex) names real NPCs / nodes and carries no quest code
for (const d of db.items.values()) {
  for (const s of d.sources ?? []) {
    if (s.kind === 'shop' && !(s.npc && db.npcs.some((n) => n.id === s.npc))) fails.push(`item ${d.id}: shop source npc ${s.npc} does not exist`);
    if ((s.kind === 'gather' || s.kind === 'observe') && !(s.node && nodeById.has(s.node))) fails.push(`item ${d.id}: node source ${s.node} does not exist`);
  }
  const how = recipes.how(d.id);
  if (CODE.test(how)) fails.push(`item ${d.id}: source text carries a quest code: ${how}`);
  for (const k of ['description', 'codex', 'descriptionEn', 'codexEn'] as const) {
    const v = (d as unknown as Record<string, unknown>)[k];
    if (typeof v === 'string' && CODE.test(v)) fails.push(`item ${d.id}.${k}: carries a quest code: ${v.slice(0, 60)}`);
  }
}

// 4/5. source code: no code-based template, the gate is on the first step
const game = fs.readFileSync('src/core/game.ts', 'utf8');
if (/\$\{mi\.from\} 可以取得/.test(game)) fails.push('game.ts: item gate text still prints the giver quest code ("… 可以取得")');
if (!/const mi = this\.quests\.missingItem\(q\);\s*\n\s*if \(mi\) return/.test(game)) fails.push('game.ts: stepBlock does not check the item gate on every step (first step on)');
const eng = fs.readFileSync('src/quests/engine.ts', 'utf8');
if (/from: g\.from\b/.test(eng)) fails.push('engine.ts: missingItem still returns the raw quest code');

if (fails.length) {
  console.log(`FAIL item-sources (${fails.length})`);
  for (const f of fails.slice(0, 60)) console.log('  ' + f);
  process.exit(1);
}
console.log('OK item-sources: every quest item has an open source in the quest window, no quest code in item-source text, item gates on the first step');
