/**
 * r6-p1 onboarding-reach (node only): plays the real quest engine + the real content from the first quest to the last in
 * many orders (the focus quest, the main-line spine, side quests first, 20 random seeds) and checks the unlock pacing:
 *  1. the journal starts with 3 visible quests
 *  2. finishing one quest never opens more than 6 new journal entries (K1–K6 count as ONE: they are one folded group)
 *  3. the quests that can never be reached (they need flags / Tao words the sim does not give) are the committed baseline,
 *     and the tiers add nothing to that set (it equals the same run without tiers)
 * Season / time windows are not simulated (forceDone): tiers only look at finished quests, never at season or time.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadContentNode } from '../dev/content-node';
import { QuestEngine } from '../../src/quests/engine';
import { computeFocus, spine } from '../../src/quests/focus';
import type { QuestDef } from '../../src/quests/types';

const db = loadContentNode('content');
const fails: string[] = [];
const MAX_NEW = 6;
const START_VISIBLE = 3;
const isEntry = (q: QuestDef): boolean => q.line !== 'photo' && q.playable && !q.silent;
const group = (id: string): string => (/^K[1-6]$/.test(id) ? 'K1-K6' : id);
const SPINE = ['Q02', 'Q03', 'Q04', 'Q05', 'Q07', 'M1', 'OF1', 'M3', 'M4', 'M5', 'M8', 'M6', 'M7', 'M9', 'M10', 'M11'];
const GROUP = ['open', 'main', 'visitor', 'tide', 'member', 'outfit', 'taro', 'tatala', 'village', 'recipe', 'night', 'modern', 'kids', 'split', 'lang', 'later'];
const rank = (q: QuestDef): number => (q.line === 'main' ? 0 : 100) + Math.max(0, GROUP.indexOf(q.group));

interface Run { mode: string; maxNew: number; maxAt: string; start: number; missing: string[]; steps: number }

function play(mode: string, seed: number, tiers: boolean): Run {
  let s = seed;
  const rnd = (): number => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const E = new QuestEngine(tiers ? db.questFile : { ...db.questFile, tiers: {} });
  E.flags.add('party_created');
  E.refresh();
  E.forceDone('Q01');
  const entries = (): string[] => [...E.active.keys()].filter((id) => isEntry(E.byId.get(id)!));
  const seen = new Set(entries().map(group));
  const start = seen.size;
  let maxNew = 0;
  let maxAt = '(start)';
  let steps = 0;
  for (let i = 0; i < 600; i++) {
    const act = entries().map((id) => E.byId.get(id)!);
    let pick: QuestDef | undefined;
    if (mode === 'focus') pick = computeFocus(E, { window: () => ({ ok: true, why: '' }) }).quest ?? undefined;
    else if (mode === 'spine') pick = act.filter((q) => SPINE.includes(q.id)).sort((a, b) => SPINE.indexOf(a.id) - SPINE.indexOf(b.id))[0] ?? [...act].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))[0];
    else if (mode === 'side') pick = act.filter((q) => !SPINE.includes(q.id)).sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id))[0] ?? act.sort((a, b) => SPINE.indexOf(a.id) - SPINE.indexOf(b.id))[0];
    else pick = act[Math.floor(rnd() * act.length)];
    // something that is not an entry (a silent / photo quest in the way) still has to be able to finish
    pick ??= [...E.active.keys()].map((id) => E.byId.get(id)!).sort((a, b) => a.id.localeCompare(b.id))[0];
    if (!pick) break;
    E.forceDone(pick.id);
    E.refresh();
    steps++;
    const fresh = new Set(entries().map(group).filter((g) => !seen.has(g)));
    fresh.forEach((g) => seen.add(g));
    if (fresh.size > maxNew) { maxNew = fresh.size; maxAt = pick.id; }
  }
  const missing = E.defs.filter((q) => isEntry(q) && !E.done.has(q.id) && !E.active.has(q.id)).map((q) => q.id).sort();
  return { mode: mode === 'random' ? `random-${seed}` : mode, maxNew, maxAt, start, missing, steps };
}

const modes: [string, number][] = [['focus', 1], ['spine', 1], ['side', 1], ...Array.from({ length: 20 }, (_, i): [string, number] => ['random', i + 2])];
const withTiers = modes.map(([m, s]) => play(m, s, true));
const noTiers = modes.map(([m, s]) => play(m, s, false));

for (const r of withTiers) {
  if (r.start !== START_VISIBLE) fails.push(`${r.mode}: ${r.start} quests visible at the start (want ${START_VISIBLE})`);
  if (r.maxNew > MAX_NEW) fails.push(`${r.mode}: finishing ${r.maxAt} opens ${r.maxNew} new entries (max ${MAX_NEW})`);
}
const sets = (rs: Run[]): string[] => [...new Set(rs.map((r) => r.missing.join(',')))];
const baseSet = (r: Run[]): string[] => r[0].missing;
if (sets(withTiers).length !== 1) fails.push(`never-reached set differs between play orders: ${sets(withTiers).join(' | ')}`);
if (sets(noTiers).length !== 1) fails.push(`never-reached set (no tiers) differs between play orders: ${sets(noTiers).join(' | ')}`);
const missing = baseSet(withTiers);
const missingNo = baseSet(noTiers);
const added = missing.filter((id) => !missingNo.includes(id));
if (added.length) fails.push(`tiers make these quests unreachable: ${added.join(' ')}`);

const BASE = path.resolve('scripts/checks/baseline/onboarding-reach.json');
const snapshot = { neverReached: missing, neverReachedWithoutTiers: missingNo, maxNewEntries: Math.max(...withTiers.map((r) => r.maxNew)), startVisible: START_VISIBLE };
if (process.env.UPDATE_BASELINE === '1' || !fs.existsSync(BASE)) {
  fs.writeFileSync(BASE, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(`BASELINE WRITTEN onboarding-reach  (${path.relative('.', BASE)})`);
} else {
  const base = JSON.parse(fs.readFileSync(BASE, 'utf8')) as typeof snapshot;
  if (base.neverReached.join(',') !== missing.join(',')) fails.push(`never-reached set changed: baseline ${base.neverReached.join(' ')} -> now ${missing.join(' ')}`);
}

// the spine must be a real order over every main quest (no quest lost, none twice)
const sp = spine(new QuestEngine(db.questFile));
if (new Set(sp.map((q) => q.id)).size !== sp.length || sp.length !== db.quests.filter((q) => q.line === 'main').length) fails.push('spine() is not an order over the main quests');

console.log(`onboarding-reach: ${withTiers.length} runs, start ${withTiers[0].start} visible, max ${snapshot.maxNewEntries} new at once, never reached: ${missing.join(' ') || '(none)'}`);
for (const r of withTiers.slice(0, 3)) console.log(`  ${r.mode}: ${r.steps} steps, max ${r.maxNew} new after ${r.maxAt}`);
if (fails.length) {
  console.log('FAIL onboarding-reach');
  for (const f of fails) console.log(`  - ${f}`);
  process.exit(1);
}
console.log('OK onboarding-reach');
