// r6-p1 E3/E4: the single 下一步 (src/quests/focus.ts) through the real game, via __TAO_RPG__.focus().
//  1. start: the focus is the Q02 chain; after Q02-Q05 it is M1 and M1 is the tracked quest (Larry Q1)
//  2. a main quest that is open but cannot be done now (X01 at night) is never the focus (the X01-stuck bug)
//  3. a main quest that waits for its season: it stays the focus with wait != null and an alt (「現在可以做」)
//  4. a gated main quest: the focus is the side quest it waits for (kind 'gate')
//  5. picking a side quest leaves focus.quest alone and fills focus.side (Larry Q3)
// Exit 1 on any broken rule; the snapshot is also compared with the baseline like the other checks.
import { withGame } from './_lib.mjs';

await withGame('tracker-spine', 8931, async (_page, ev) => {
  const res = await ev(() => {
    const g = window.__TAO_RPG__;
    const E = g.questEngine;
    const fails = [];
    const snap = {};
    const ok = (c, m) => { if (!c) fails.push(m); };
    const sync = () => { g.refreshQuestUi(); return g.focus(); };

    // ---- 1. the opening chain, then M1
    g.setTime('day');
    g.setSeason('spring');
    g.completeQuest('Q01'); // the arrival log entry; Q02-Q04 appear with it
    let f = sync();
    snap.activeAtStart = [...E.active.keys()];
    snap.start = f;
    ok(f.quest === 'Q02' && f.kind === 'main' && f.wait === null && f.side === null, `start: focus is ${JSON.stringify(f)}, want Q02 (main)`);
    ok(g.trackedQuest() === 'Q02', `start: trackedQuest() is ${g.trackedQuest()}, want Q02`);
    const chain = [];
    for (const id of ['Q02', 'Q03', 'Q04']) {
      g.completeQuest(id);
      f = sync();
      chain.push(`${id}->${f.quest}`);
    }
    snap.chain = chain;
    ok(!E.tracked, `before Q05 is done nothing is pinned (tracked ${E.tracked})`);
    g.completeQuest('Q05');
    f = sync();
    snap.afterQ05 = { focus: f, tracked: E.tracked, m1: E.active.has('M1') };
    ok(E.active.has('M1'), 'Q05 done: M1 is not unlocked');
    ok(E.tracked === 'M1', `Q05 done: tracked is ${E.tracked}, want M1 (auto-track)`);
    ok(f.quest === 'M1' && f.kind === 'pinned', `Q05 done: focus is ${JSON.stringify(f)}, want M1 (pinned)`);

    // ---- 2. X01 is open but cannot be done at night: it must not be the next step
    ok(E.active.has('X01'), 'Q05 done: X01 is not unlocked');
    snap.oldCurrentMainWhenNotTracked = (() => { const t = E.tracked; E.tracked = null; const id = E.currentMain()?.id ?? null; E.tracked = t; return id; })();
    E.tracked = null;
    for (const p of ['night', 'day']) {
      g.setTime(p);
      f = sync();
      snap[`unpinned_${p}`] = f;
      ok(f.quest !== 'X01', `${p}: X01 is the focus (${JSON.stringify(f)})`);
      ok(f.quest !== null, `${p}: nothing to follow although quests are open`);
      if (f.quest && f.kind === 'main') ok(f.wait === null, `${p}: the focus quest ${f.quest} waits (${f.wait}) although another main quest can be done`);
    }
    g.setTime('day');

    // ---- 3. a main quest that only waits for its season, with something else to do meanwhile
    const reset = () => { E.active.clear(); E.done.clear(); E.tracked = null; E.trackedSide = null; E.sideStarted = null; };
    const seasonal = E.defs.find((q) => q.line === 'main' && q.playable && !q.silent && q.seasons?.length === 1 && q.seasons[0] === 'spring' && !q.needsItem && !q.requiresOutfit);
    const filler = E.defs.find((q) => q.line === 'side' && q.playable && !q.silent && !q.hidden && !q.seasons?.length && !q.periods?.length && q.time !== 'night' && !q.needsItem && !q.requiresOutfit && !E.isCollectionItem(q));
    ok(!!seasonal && !!filler, 'no seasonal main quest / filler side quest found');
    if (seasonal && filler) {
      reset();
      g.setSeason('winter');
      g.setTime('day');
      E.active.set(seasonal.id, 0);
      E.active.set(filler.id, 0);
      f = sync();
      snap.waiting = { seasonal: seasonal.id, filler: filler.id, focus: f };
      ok(f.quest === seasonal.id && f.kind === 'main', `season wait: focus is ${JSON.stringify(f)}, want ${seasonal.id}`);
      ok(typeof f.wait === 'string' && f.wait.length > 0, `season wait: wait is ${f.wait}`);
      ok(f.alt === filler.id, `season wait: alt is ${f.alt}, want ${filler.id}`);
      // same state in the right season: no wait, no alt
      g.setSeason('spring');
      f = sync();
      ok(f.quest === seasonal.id && f.wait === null && f.alt === null, `in season: focus is ${JSON.stringify(f)}`);
      g.setSeason('spring');
    }

    // ---- 4. a main quest that waits for a side quest: the focus is that side quest
    const gated = E.defs.find((q) => q.line === 'main' && q.playable && !q.silent && typeof q.req === 'object' && 'all' in q.req && q.req.all.every((r) => typeof r === 'string') && q.req.all.some((r) => E.get(r)?.line === 'side' && E.get(r).playable && !E.get(r).silent));
    ok(!!gated, 'no main quest that waits for a side quest found');
    if (gated) {
      reset();
      const sides = gated.req.all.filter((r) => E.get(r).line === 'side');
      for (const r of gated.req.all) if (!sides.includes(r)) E.done.add(r);
      E.active.set(sides[0], 0);
      g.setSeason('spring');
      g.setTime('day');
      f = sync();
      snap.gate = { main: gated.id, side: sides[0], focus: f };
      ok(f.kind === 'gate' && f.quest === sides[0], `gate: focus is ${JSON.stringify(f)}, want side ${sides[0]} (gate)`);
    }

    // ---- 5. a picked side quest never replaces the focus quest
    reset();
    g.setSeason('spring');
    g.setTime('day');
    E.active.set('Q02', 0);
    const side = E.defs.find((q) => E.isSideQuest(q) && !q.hidden && !q.needsItem && !E.isCollectionItem(q));
    E.active.set(side.id, 0);
    const before = sync();
    E.startSide(side.id);
    f = sync();
    snap.side = { before, after: f };
    ok(f.quest === before.quest && f.quest === 'Q02', `side pick: focus.quest changed from ${before.quest} to ${f.quest}`);
    ok(f.side === side.id, `side pick: focus.side is ${f.side}, want ${side.id}`);
    ok(f.kind === before.kind, `side pick: kind changed from ${before.kind} to ${f.kind}`);
    E.stopSide();
    f = sync();
    ok(f.side === null, `side put down: focus.side is ${f.side}`);

    // ---- nothing open: no focus at all
    reset();
    for (const q of E.defs) E.done.add(q.id);
    f = sync();
    ok(f.quest === null && f.kind === 'none', `all done: focus is ${JSON.stringify(f)}`);
    return { fails, snap };
  });
  if (res.fails.length) {
    console.error(`FAIL tracker-spine: ${res.fails.length} problem(s)`);
    for (const m of res.fails) console.error(`  - ${m}`);
    process.exitCode = 1;
  }
  return { fails: res.fails, ...res.snap };
});
