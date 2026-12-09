/**
 * r6-p1 onboarding-tiers (node only): content/quests/tiers.json against the real content, plus the engine rules it drives.
 *  1. the real table passes validateTiers (ids exist, triggers are finishable milestones, one tier per quest, no cycles)
 *  2. validateTiers really catches each broken case (unknown id, hidden trigger, flag-only trigger, two tiers, cycle, self)
 *  3. engine: a held quest does not unlock while its trigger is open, unlocks when the trigger is done, is not listed as
 *     released / counted wrongly, a save that already has it keeps it, and a side quest a waiting main quest needs is
 *     released at once (the safety valve)
 */
import { loadContentNode } from '../dev/content-node';
import { QuestEngine } from '../../src/quests/engine';
import { validateTiers } from '../../src/quests/tiers';

const db = loadContentNode('content');
const fails: string[] = [];
const ok = (cond: boolean, msg: string): void => { if (!cond) fails.push(msg); };
const tiers = db.questFile.tiers ?? {};

// 1. the real table
const real = validateTiers(tiers, db.quests);
ok(real.length === 0, `tiers.json: ${real.join('; ')}`);
ok(Object.keys(tiers).length > 0, 'tiers.json is empty or not loaded');

// 2. the validator catches broken tables (against the real quest list)
const bad = (name: string, t: Record<string, string[]>, want: RegExp): void => {
  const p = validateTiers(t, db.quests);
  ok(p.some((x) => want.test(x)), `validateTiers missed: ${name} (got ${p.join('; ') || 'nothing'})`);
};
bad('unknown quest', { Q05: ['NOPE'] }, /not found/);
bad('unknown trigger', { NOPE: ['X01'] }, /trigger quest not found/);
bad('hidden trigger', { H1: ['X01'] }, /hidden/);
bad('side trigger no main needs', { S1: ['I1'] }, /neither a main quest/);
{
  // a trigger that only a flag / word count opens is not a milestone every player reaches
  const mk = (id: string, line: string, req: unknown): never => ({ id, line, playable: true, req }) as never;
  const p = validateTiers({ F: ['S'] }, [mk('F', 'main', { flag: 'x' }), mk('S', 'side', 'F')]);
  ok(p.some((x) => /flag \/ word/.test(x)), `validateTiers missed: flag-only trigger (got ${p.join('; ') || 'nothing'})`);
  const p2 = validateTiers({ P: ['S'] }, [mk('P', 'main', { all: ['Q', { pending: true }] }), mk('Q', 'main', { flag: 'x' }), mk('S', 'side', 'P')]);
  ok(p2.some((x) => /pending/.test(x)), `validateTiers missed: pending trigger (got ${p2.join('; ') || 'nothing'})`);
}
bad('two tiers', { Q05: ['X01'], M1: ['X01'] }, /at most one tier/);
bad('cycle', { Q05: ['M1'], M1: ['Q05'] }, /cycle/);
bad('self', { Q05: ['Q05'] }, /wait for itself/);
bad('hidden member', { Q05: ['H1'] }, /hidden \/ silent/);

// 3. engine rules
const make = (): QuestEngine => {
  const E = new QuestEngine(db.questFile);
  E.flags.add('party_created');
  E.refresh();
  E.forceDone('Q01');
  return E;
};
const E = make();
ok(E.after.get('X01') === 'Q05', 'engine did not read the tier table (X01 should wait for Q05)');
ok(!E.released('X01') && !E.active.has('X01'), 'X01 is released at the start');
E.forceDone('Q02');
ok(E.active.has('Q05') && !E.active.has('X01'), 'X01 must still wait after Q02 (req met, Q05 not done)');
ok(!E.released('X01'), 'released(X01) is true before Q05 is done');
const held = E.unreleasedCount();
ok(held > 0, 'unreleasedCount() is 0 while tiers hold quests back');
E.forceDone('Q05');
ok(E.released('X01') && E.active.has('X01'), 'X01 must unlock once Q05 is done');
ok(E.unreleasedCount() < held, 'unreleasedCount() did not shrink after Q05');

// a save that already has a held quest keeps it (after only blocks NEW unlocks)
const old = make();
old.active.set('X01', 0);
const json = JSON.parse(JSON.stringify(old.toJSON()));
const back = new QuestEngine(db.questFile);
back.load(json);
back.refresh();
ok(back.active.has('X01') && back.released('X01'), 'a save that already has X01 lost it');

// old save without `seen`: everything active or done counts as seen
const j2 = JSON.parse(JSON.stringify(old.toJSON()));
delete j2.seen;
const b2 = new QuestEngine(db.questFile);
b2.load(j2);
ok([...b2.active.keys(), ...b2.done].every((id) => b2.seen.has(id)) && b2.active.size > 0, 'old save: active / done quests are not all seen');
b2.refresh();
ok(![...b2.active.keys()].some((id) => b2.isNew(id) && j2.active[id] !== undefined), 'old save: a quest it already had shows 新');

// safety valve: a tiered side quest that a main quest waits for is released at once
// (a tiny synthetic quest file: T is the trigger, S the held side quest, M a main quest that needs S)
{
  const mk = (id: string, line: string, req: unknown): unknown => ({ id, line, group: 'x', playable: true, name: { zh: id, en: id }, roles: ['t'], n: 1, req, steps: [{ kind: 'talk', npc: 'nobody', text: id }] });
  const file = { ...db.questFile, tiers: { T: ['S'] }, quests: [mk('T', 'main', { flag: 'go' }), mk('S', 'side', { flag: 'go' }), mk('M', 'main', 'S')] } as unknown as typeof db.questFile;
  const V = new QuestEngine(file);
  V.flags.add('go');
  V.refresh();
  ok(V.active.has('T') && V.active.has('S'), 'valve: S (needed by the main quest M) was not released at once');
  const noValve = new QuestEngine({ ...file, quests: file.quests.filter((q) => q.id !== 'M') });
  noValve.flags.add('go');
  noValve.refresh();
  ok(noValve.active.has('T') && !noValve.active.has('S'), 'tier: S must wait for T when no main quest needs it');
  noValve.forceDone('T');
  ok(noValve.active.has('S'), 'tier: S must unlock once T is done');
}

console.log(`onboarding-tiers: ${Object.keys(tiers).length} tiers, ${Object.values(tiers).flat().length} held quests`);
if (fails.length) {
  console.log('FAIL onboarding-tiers');
  for (const f of fails) console.log(`  - ${f}`);
  process.exit(1);
}
console.log('OK onboarding-tiers');
