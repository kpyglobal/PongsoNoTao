// S3 5.4 / 5.7 regression: grouped collections are not quests. Finding an item never sends a quest 'done' / 'unlock'
// event, a photo quest (P01...) never lands in quests.done or the tracker, an old save's finished photo quests become
// found photos, and a complete group unlocks its reward (claimable once).
import fs from 'node:fs';
import { withGame } from './_lib.mjs';

const J = (f) => JSON.parse(fs.readFileSync(new URL(`../../content/${f}`, import.meta.url), 'utf8'));
const ids = {
  spots: [...J('photoSpots/legacy.json').photoSpots, ...J('photoSpots/new.json').photoSpots].map((p) => p.id),
  recipes: J('recipes/recipes.json').recipes.map((r) => r.id),
  words: J('glossary.json').entries.map((e) => e.id),
};

await withGame('collections', 8893, async (_page, ev) => {
  return ev((ids) => {
    const g = window.__TAO_RPG__;
    const C = g.collections;
    const E = g.questEngine;
    const out = {};
    const snap0 = C.snapshot();
    out.groups = snap0.groups.map((x) => `${x.id}:${x.found}/${x.total}`);
    out.totals = snap0.totals;
    out.rewardKinds = [...new Set(snap0.groups.map((x) => x.reward?.kind))].sort();
    // every item id exists in its source content
    const spots = new Set(ids.spots);
    const rec = new Set(ids.recipes);
    const words = new Set(ids.words);
    out.badPhotoItems = snap0.groups.filter((x) => x.kind === 'photos').flatMap((x) => x.items.map((i) => i.id)).filter((i) => !spots.has(i));
    out.badRecipeItems = snap0.groups.filter((x) => x.kind === 'recipes').flatMap((x) => x.items.map((i) => i.id)).filter((i) => !rec.has(i));

    out.badWordItems = snap0.groups.filter((x) => x.kind === 'words').flatMap((x) => x.items.map((i) => i.id)).filter((i) => !words.has(i));

    // a photo quest finished through the engine: an album item, not a quest completion
    const events = g.completeQuest('P01');
    out.p01Events = events.filter((e) => /^(done|unlock):P01$/.test(e));
    out.p01InDone = E.done.has('P01');
    out.p01Found = C.has('photos', 'ps_p01');
    out.p01Status = E.status(E.get('P01'));
    out.p01NotCurrent = E.current()?.id !== 'P01';
    E.track('P01');
    out.p01NotTracked = E.tracked !== 'P01' && E.trackedSide !== 'P01';
    out.photoCounter = E.counter('photos');
    // a req naming a collection quest reads the collection (P01 done → a quest that needs P01 passes)
    out.reqReadsCollection = E.evalReq('P01') === true && E.evalReq('P02') === false;

    // old save: P quests in `done` become found photos on load, and are not re-opened by refresh
    C.reset();
    E.load({ done: ['Q04', 'P02', 'P03'], active: {} });
    out.legacy = [...E.legacyCollected];
    out.legacyOutOfDone = !E.done.has('P02') && E.done.has('Q04');
    C.migrateQuests(E.legacyCollected);
    out.legacyFound = [C.has('photos', 'ps_p02'), C.has('photos', 'ps_p03'), C.has('photos', 'ps_p01')];
    E.refresh();
    out.legacyNotReopened = !E.active.has('P02') && !E.active.has('P03');
    // a save without the collections field loads empty
    C.load(undefined);
    // an old save: groups already complete are not announced as new
    for (const p of ['ps_p26', 'ps_p27']) C.record('photos', p);
    out.oldSaveQuiet = C.newlyComplete().length;
    C.load(undefined);
    out.noFieldOk = C.snapshot().groups.every((x) => x.found === 0 || x.kind !== 'photos');

    // a group completes: reward unlocked, announced once, claimable once
    C.reset();
    const fired = [];
    C.onGroupComplete = (x) => fired.push(x.id);
    out.pollEmpty = C.newlyComplete().length;
    C.record('photos', 'ps_p26');
    out.pollMid = C.newlyComplete().length;
    const mid = C.snapshot().groups.find((x) => x.id === 'photos-villages');
    out.midReward = { unlocked: mid.reward.unlocked, claimed: mid.reward.claimed, found: mid.found };
    out.claimEarly = C.claim('photos-villages');
    C.record('photos', 'ps_p27');
    C.record('photos', 'ps_p27');
    const done = C.snapshot();
    const gv = done.groups.find((x) => x.id === 'photos-villages');
    out.pollDone = C.newlyComplete().map((x) => x.id);
    out.pollAgain = C.newlyComplete().length;
    out.fired = fired;
    out.doneReward = { complete: gv.complete, unlocked: gv.reward.unlocked, claimed: gv.reward.claimed, kind: gv.reward.kind };
    out.pending = done.pending;
    out.claim1 = C.claim('photos-villages')?.id ?? null;
    out.claim2 = C.claim('photos-villages');
    out.claimFlag = g.questEngine.flags.has('reward:story:photos-villages');
    out.pendingAfter = C.snapshot().pending;
    // save round trip keeps found + claimed
    const j = JSON.parse(JSON.stringify(C.toJSON()));
    C.reset();
    C.load(j);
    out.announcedKept = C.newlyComplete().length === 0;
    out.roundTrip = { found: C.has('photos', 'ps_p27'), claimed: C.snapshot().groups.find((x) => x.id === 'photos-villages').reward.claimed };

    // journal sets are read through: a word learned the old way counts without any record() call
    const w = snap0.groups.find((x) => x.id === 'words-places').items[0].id;
    g.state.glossary.add(w);
    out.wordReadThrough = C.has('words', w);
    g.state.glossary.delete(w);
    // marine reads the engine's collect keys
    E.collect.add('uw:A');
    out.marineReadThrough = C.has('marine', 'uw:A');
    E.collect.delete('uw:A');
    return out;
  }, ids);
});
